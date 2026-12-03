/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import type { RulesClient } from '@kbn/alerting-plugin/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import { SECURITY_RULE_SEARCH_INDEX_WORKFLOW_ID } from '@kbn/workflows/managed';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import type { AggregationsAggregationContainer } from '@elastic/elasticsearch/lib/api/types';
import { APP_ID } from '../../../../../../../common/constants';
import type { ExperimentalFeatures } from '../../../../../../../common/experimental_features';
import {
  RULE_AI_SEARCH_MAX_EVENT_RULE_IDS,
  RULE_AI_SEARCH_MAX_FILTERED_RULES,
} from '../../../../../../../common/detection_engine/rule_management/ai_search';
import type {
  RuleAiSearchGate,
  RuleAiSearchReason,
  RuleAiSearchStatusResponse,
} from '../../../../../../../common/detection_engine/rule_management/ai_search';
import { RulesChangedTriggerId } from '../../../../../../../common/workflows/triggers/rules/rules_changed';
import type { ProductFeaturesService } from '../../../../../product_features_service';
import type { RuleAlertType } from '../../../../rule_schema';
import { findRules } from '../find_rules';
import { checkRuleAiSearchGate } from './rule_ai_search_gate';
import {
  countRuleSearchDocuments,
  deleteRuleSearchSpace,
  ensureRuleSearchIndex,
  getRuleSearchModels,
  readRuleSearchMarker,
  writeRuleSearchMarker,
} from './rule_search_index';
import type { RuleSearchModels } from './rule_search_index';
import { cutByScore, rankRules, rerankRules } from './rule_search_query';
import type { RankedRule } from './rule_search_query';
import { syncRuleSearchIndex } from './rule_search_sync';
import type { SyncRuleSearchIndexResult } from './rule_search_sync';
import { RuleAiSearchServiceUnavailableError } from './errors';
import { DETECTION_RULE_AI_SEARCH_EVENT } from './telemetry';
import type { RuleAiSearchTelemetryEvent } from './telemetry';

interface RuleAiSearchSetupDeps {
  logger: Logger;
  experimentalFeatures: ExperimentalFeatures;
  productFeaturesService: ProductFeaturesService;
  /** Kibana runs in dev mode: the local fallback models are allowed. */
  isDevMode: boolean;
}

interface RuleAiSearchStartDeps {
  core: CoreStart;
  licensing: LicensingPluginStart;
  workflowsExtensions: WorkflowsExtensionsServerPluginStart | undefined;
}

export interface InstalledRulesAiSearchParams {
  request: KibanaRequest;
  spaceId: string;
  /** The rules client of the user: it decides which rules exist, the filters and permissions. */
  rulesClient: RulesClient;
  term: string;
  /** KQL filter of the request. */
  filter?: string;
  /** Rule ids that another filter already selected, such as the gap filter of the rules table. */
  filterRuleIds?: string[];
  /** Fields to load for each rule. */
  fields?: string[];
  aggregations?: Record<string, AggregationsAggregationContainer>;
}

export type InstalledRulesAiSearchResult =
  | {
      mode: 'ai';
      /** The relevant rules, best first, 50 at most. */
      rules: RuleAlertType[];
      aggregations?: Awaited<ReturnType<typeof findRules>>['aggregations'];
      /** Set when the reranker failed: the rules are the ranked rules with no score cut. */
      reason?: 'rerank_failed';
    }
  | { mode: 'legacy'; reason: RuleAiSearchReason };

/** Everything about AI search for installed rules that needs Kibana services. */
export class RuleAiSearchService {
  private startDeps?: RuleAiSearchStartDeps;
  private managedClient?: ReturnType<
    WorkflowsExtensionsServerPluginStart['initManagedWorkflowsClient']
  >;

  constructor(private readonly setupDeps: RuleAiSearchSetupDeps) {}

  public get isFeatureFlagEnabled(): boolean {
    return this.setupDeps.experimentalFeatures.installedRulesAiSearchEnabled;
  }

  public start(deps: RuleAiSearchStartDeps): void {
    this.startDeps = deps;
  }

  private get deps(): RuleAiSearchStartDeps {
    if (!this.startDeps) {
      throw new RuleAiSearchServiceUnavailableError('AI search for rules has not started yet');
    }
    return this.startDeps;
  }

  private get esClient() {
    return this.deps.core.elasticsearch.client.asInternalUser;
  }

  public getWorkflowId(spaceId: string): string {
    return `${SECURITY_RULE_SEARCH_INDEX_WORKFLOW_ID}-${spaceId}`;
  }

  public getModels(): Promise<RuleSearchModels | undefined> {
    return getRuleSearchModels(this.esClient, {
      allowLocalDevFallback: this.setupDeps.isDevMode,
    });
  }

  private async getRequiredModels(): Promise<RuleSearchModels> {
    const models = await this.getModels();
    if (!models) {
      throw new RuleAiSearchServiceUnavailableError('The AI search models are not available');
    }
    return models;
  }

  /** The gate for the space and the user of the request. */
  public async checkGate(request: KibanaRequest): Promise<RuleAiSearchGate> {
    if (!this.isFeatureFlagEnabled) {
      return { open: false, reason: 'feature_flag_off' };
    }
    const { core, licensing } = this.deps;
    return checkRuleAiSearchGate({
      isFeatureFlagEnabled: this.isFeatureFlagEnabled,
      license: await licensing.getLicense(),
      isProductFeatureEnabled: (key) => this.setupDeps.productFeaturesService.isEnabled(key),
      uiSettings: core.uiSettings.asScopedToClient(core.savedObjects.getScopedClient(request)),
      areServiceAccountsEnabled: () => core.security.serviceAccounts.isEnabled(),
      getModels: () => this.getModels(),
    });
  }

  private getManagedClient() {
    const { workflowsExtensions } = this.deps;
    if (!workflowsExtensions) {
      throw new RuleAiSearchServiceUnavailableError('Workflows is not available');
    }
    this.managedClient ??= workflowsExtensions.initManagedWorkflowsClient(APP_ID);
    return this.managedClient;
  }

  /** "AI search is on" in a space: its workflow is installed and enabled. */
  public async isEnabledInSpace(spaceId: string): Promise<boolean> {
    if (!this.deps.workflowsExtensions) {
      return false;
    }
    const managed = await this.getManagedClient();
    const report = await managed.getWorkflowStatus(SECURITY_RULE_SEARCH_INDEX_WORKFLOW_ID, {
      spaceId,
      workflowIdSuffix: spaceId,
    });
    return report.installed && report.enabled === true;
  }

  public async getStatus({
    request,
    spaceId,
    rulesClient,
  }: {
    request: KibanaRequest;
    spaceId: string;
    rulesClient: RulesClient;
  }): Promise<RuleAiSearchStatusResponse> {
    const workflowId = this.getWorkflowId(spaceId);
    const gate = await this.checkGate(request);
    if (!gate.open && gate.reason === 'feature_flag_off') {
      return { gate, enabled: false, workflowId, firstCopyComplete: false };
    }
    const [enabled, serviceAccountId, marker] = await Promise.all([
      this.isEnabledInSpace(spaceId),
      this.getBoundServiceAccountId(spaceId),
      readRuleSearchMarker(this.esClient, spaceId),
    ]);
    const firstCopyComplete = marker?.first_copy_complete === true;
    const progress =
      enabled && !firstCopyComplete
        ? await this.getFirstCopyProgress(spaceId, rulesClient)
        : undefined;
    return {
      gate,
      enabled,
      workflowId,
      serviceAccountId,
      firstCopyComplete,
      lastCompareAt: marker?.last_compare_at,
      progress,
    };
  }

  private async getBoundServiceAccountId(spaceId: string): Promise<string | undefined> {
    if (!this.deps.workflowsExtensions) {
      return undefined;
    }
    const managed = await this.getManagedClient();
    const state = await managed.getInstalledWorkflowState(this.getWorkflowId(spaceId), spaceId);
    const id = state?.templateValues?.serviceAccountId;
    return typeof id === 'string' ? id : undefined;
  }

  private async getFirstCopyProgress(spaceId: string, rulesClient: RulesClient) {
    const [indexed, { total }] = await Promise.all([
      countRuleSearchDocuments(this.esClient, spaceId),
      findRules({
        rulesClient,
        filter: undefined,
        fields: ['updatedAt'],
        page: 1,
        perPage: 1,
        sortField: undefined,
        sortOrder: undefined,
      }),
    ]);
    return { indexed, total };
  }

  /**
   * Installs the workflow of the space bound to the service account, with the request of the
   * user: binding needs the user's `manage_security`. The workflow stays as it was (a first
   * install is off). When AI search was off, the first copy starts again.
   */
  public async enable({
    request,
    spaceId,
    serviceAccountId,
  }: {
    request: KibanaRequest;
    spaceId: string;
    serviceAccountId: string;
  }): Promise<{ workflowId: string }> {
    const { workflowsExtensions } = this.deps;
    if (!workflowsExtensions) {
      throw new RuleAiSearchServiceUnavailableError('Workflows is not available');
    }
    const models = await this.getRequiredModels();
    const workflowId = this.getWorkflowId(spaceId);
    const wasEnabled = await this.isEnabledInSpace(spaceId);

    const client = await workflowsExtensions.getClient(request);
    if (!client.isWorkflowsAvailable) {
      throw new RuleAiSearchServiceUnavailableError('Workflows is not available');
    }
    await client.managedWorkflows.install(APP_ID, SECURITY_RULE_SEARCH_INDEX_WORKFLOW_ID, {
      spaceId,
      workflowIdSuffix: spaceId,
      values: { serviceAccountId },
    });
    // Install is best-effort, so check that the workflow exists and runs as the account.
    if ((await this.getBoundServiceAccountId(spaceId)) !== serviceAccountId) {
      throw new RuleAiSearchServiceUnavailableError(
        `The AI search workflow of space [${spaceId}] is not bound to the service account. Try again.`,
        500
      );
    }

    if (!wasEnabled) {
      await ensureRuleSearchIndex(this.esClient, models);
      const marker = await readRuleSearchMarker(this.esClient, spaceId);
      await writeRuleSearchMarker(this.esClient, {
        type: 'marker',
        space_id: spaceId,
        first_copy_complete: false,
        ...(marker?.last_compare_at ? { last_compare_at: marker.last_compare_at } : {}),
      });
    }
    return { workflowId };
  }

  /** Turns the workflow of the space off. The documents of the space stay. */
  public async disable(spaceId: string): Promise<void> {
    const managed = await this.getManagedClient();
    await managed.disable(SECURITY_RULE_SEARCH_INDEX_WORKFLOW_ID, {
      spaceId,
      workflowIdSuffix: spaceId,
    });
  }

  /**
   * Starts a full compare now. With `rebuild`, it first deletes the documents of the space, so
   * the run is a new first copy that embeds every rule again.
   */
  public async run({
    request,
    spaceId,
    rebuild,
  }: {
    request: KibanaRequest;
    spaceId: string;
    rebuild: boolean;
  }): Promise<{ executionId: string }> {
    if (!(await this.isEnabledInSpace(spaceId))) {
      throw new RuleAiSearchServiceUnavailableError('AI search is off in this space', 400);
    }
    if (rebuild) {
      const models = await this.getRequiredModels();
      await deleteRuleSearchSpace(this.esClient, spaceId);
      await ensureRuleSearchIndex(this.esClient, models);
      await writeRuleSearchMarker(this.esClient, {
        type: 'marker',
        space_id: spaceId,
        first_copy_complete: false,
      });
    }
    const managed = await this.getManagedClient();
    const executionId = await managed.execute(request, SECURITY_RULE_SEARCH_INDEX_WORKFLOW_ID, {
      spaceId,
      workflowIdSuffix: spaceId,
      triggeredBy: 'manual',
    });
    return { executionId };
  }

  /** The job: syncs the index of the space. The caller has checked the gate and the identity. */
  public async sync({
    rulesClient,
    spaceId,
    ruleIds,
  }: {
    rulesClient: RulesClient;
    spaceId: string;
    ruleIds?: readonly string[];
  }): Promise<SyncRuleSearchIndexResult> {
    return syncRuleSearchIndex({
      spaceId,
      ruleIds,
      rulesClient,
      esClient: this.esClient,
      models: await this.getRequiredModels(),
    });
  }

  /**
   * Search by words and meaning:
   * 1. Filter: with a filter, the ids of the matching rules from the rules client (10,000 at most).
   * 2. Rank: one request on the index, limited to the space and to these ids. Best 50.
   * 3. Load: the ranked rules come from the rules client, as the user. Missing rules are dropped.
   * 4. Score: the reranker scores the loaded rules, and a score cut keeps the relevant ones.
   * Returns `legacy` with the reason when the keyword search must run instead.
   */
  public async search(params: InstalledRulesAiSearchParams): Promise<InstalledRulesAiSearchResult> {
    const { request, spaceId, rulesClient, term, filter, filterRuleIds, fields, aggregations } =
      params;
    const { logger } = this.setupDeps;

    const gate = await this.checkGate(request);
    if (!gate.open) {
      return { mode: 'legacy', reason: gate.reason };
    }
    if (!(await this.isEnabledInSpace(spaceId))) {
      return { mode: 'legacy', reason: 'not_enabled' };
    }
    const marker = await readRuleSearchMarker(this.esClient, spaceId).catch(() => undefined);
    if (marker?.first_copy_complete !== true) {
      return { mode: 'legacy', reason: 'first_copy_incomplete' };
    }
    const models = await this.getRequiredModels();

    let candidateIds: string[] | undefined;
    if (filter || filterRuleIds) {
      const candidates = await findRules({
        rulesClient,
        filter,
        ruleIds: filterRuleIds,
        fields: ['updatedAt'],
        page: 1,
        perPage: RULE_AI_SEARCH_MAX_FILTERED_RULES,
        sortField: undefined,
        sortOrder: undefined,
      });
      if (candidates.total > RULE_AI_SEARCH_MAX_FILTERED_RULES) {
        return { mode: 'legacy', reason: 'too_many_filtered_rules' };
      }
      candidateIds = candidates.data.map(({ id }) => id);
      if (candidateIds.length === 0) {
        return { mode: 'ai', rules: [] };
      }
    }

    let ranked: RankedRule[];
    try {
      ranked = await rankRules({ esClient: this.esClient, spaceId, term, candidateIds });
    } catch (error) {
      logger.warn(`AI search of rules failed, using the keyword search: ${error.message}`);
      return { mode: 'legacy', reason: 'index_failed' };
    }

    if (ranked.length === 0) {
      return { mode: 'ai', rules: [] };
    }
    // The load comes before the score cut: a stale document of a deleted rule must not raise
    // the cut and remove a live rule.
    const found = await findRules({
      rulesClient,
      filter,
      ruleIds: ranked.map(({ ruleId }) => ruleId),
      fields,
      page: 1,
      perPage: ranked.length,
      sortField: undefined,
      sortOrder: undefined,
    });
    const rulesById = new Map(found.data.map((rule) => [rule.id, rule]));
    // A rule that no longer exists, or that the user cannot read, is dropped.
    const existing = ranked.filter(({ ruleId }) => rulesById.has(ruleId));
    if (existing.length === 0) {
      return { mode: 'ai', rules: [] };
    }

    let keptIds: string[];
    let reason: 'rerank_failed' | undefined;
    try {
      const scored = await rerankRules({
        esClient: this.esClient,
        rerankId: models.rerank,
        term,
        ranked: existing,
      });
      keptIds = cutByScore(scored, models.scoreCut).map(({ ruleId }) => ruleId);
    } catch (error) {
      logger.warn(`The rule search reranker failed, no score cut: ${error.message}`);
      keptIds = existing.map(({ ruleId }) => ruleId);
      reason = 'rerank_failed';
    }

    if (keptIds.length === 0) {
      return { mode: 'ai', rules: [], ...(reason ? { reason } : {}) };
    }
    const kept = aggregations
      ? await findRules({
          rulesClient,
          filter,
          ruleIds: keptIds,
          aggregations,
          page: 1,
          perPage: 0,
          sortField: undefined,
          sortOrder: undefined,
        })
      : undefined;
    return {
      mode: 'ai',
      rules: keptIds.flatMap((id) => rulesById.get(id) ?? []),
      aggregations: kept?.aggregations,
      ...(reason ? { reason } : {}),
    };
  }

  /**
   * Sends the rules changed event for one action. It never waits and never throws, so a rule save
   * is never slowed or failed by it. More than 100 rules, or `'all'`, send the event with no ids.
   */
  public notifyRulesChanged(request: KibanaRequest, ruleIds: readonly string[] | 'all'): void {
    const { workflowsExtensions } = this.startDeps ?? {};
    if (!this.isFeatureFlagEnabled || !workflowsExtensions) {
      return;
    }
    if (ruleIds !== 'all' && ruleIds.length === 0) {
      return;
    }
    const uniqueIds = ruleIds === 'all' ? [] : [...new Set(ruleIds)];
    const payload =
      uniqueIds.length > 0 && uniqueIds.length <= RULE_AI_SEARCH_MAX_EVENT_RULE_IDS
        ? { ruleIds: uniqueIds }
        : {};
    const { logger } = this.setupDeps;
    workflowsExtensions
      .getClient(request)
      .then((client) => client.emitEvent(RulesChangedTriggerId, payload))
      .catch((error) => {
        logger.warn(`Could not send the rules changed event: ${error.message}`);
      });
  }

  public reportSearch(event: RuleAiSearchTelemetryEvent): void {
    try {
      this.deps.core.analytics.reportEvent(DETECTION_RULE_AI_SEARCH_EVENT.eventType, event);
    } catch (error) {
      this.setupDeps.logger.debug(`Could not report the AI search event: ${error.message}`);
    }
  }
}
