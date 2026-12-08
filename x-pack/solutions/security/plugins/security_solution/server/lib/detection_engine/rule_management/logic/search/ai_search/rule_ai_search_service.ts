/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import type { AlertingServerStart, RulesClient } from '@kbn/alerting-plugin/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import { SECURITY_INSTALLED_RULE_SEARCH_WORKFLOW_ID } from '@kbn/workflows/managed';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import type { AggregationsAggregationContainer } from '@elastic/elasticsearch/lib/api/types';
import { APP_ID } from '../../../../../../../common/constants';
import { RULE_AI_SEARCH_MAX_FILTERED_RULES } from '../../../../../../../common/detection_engine/rule_management/ai_search';
import type {
  GetRuleAiSearchStatusResponse,
  RuleAiSearchGate,
} from '../../../../../../../common/api/detection_engine/rule_management';
import type { ProductFeaturesService } from '../../../../../product_features_service';
import type { RuleAlertType } from '../../../../rule_schema';
import { findRules } from '../find_rules';
import { RuleAiSearchError } from './errors';
import { checkRuleAiSearchGate } from './rule_ai_search_gate';
import {
  areRuleSearchModelsAvailable,
  countRuleSearchDocuments,
  ensureRuleSearchIndex,
  readRuleSearchMarker,
  writeRuleSearchMarker,
} from './rule_search_index';
import { cutByScore, rankRules, rerankRules } from './rule_search_query';
import type { RankedRule, ScoredRule } from './rule_search_query';
import { syncRuleSearch } from './rule_search_sync';
import type { SyncRuleSearchResult } from './rule_search_sync';

/** The one service account that the workflow of every space runs as. */
const SERVICE_ACCOUNT_NAME = 'security_rule_search';
/** No built-in role gives only "read detection rules". `viewer` is read-only and exists everywhere. */
const SERVICE_ACCOUNT_ROLE = 'viewer';

interface RuleAiSearchSetupDeps {
  logger: Logger;
  isFeatureFlagEnabled: boolean;
  productFeaturesService: ProductFeaturesService;
}

export interface RuleAiSearchStartDeps {
  core: CoreStart;
  licensing: LicensingPluginStart;
  alerting: AlertingServerStart;
  workflowsExtensions: WorkflowsExtensionsServerPluginStart | undefined;
  /** Reads a workflow and turns it on with the request of the admin. */
  workflowsManagement: WorkflowsServerPluginSetup['management'] | undefined;
}

export interface RuleAiSearchParams {
  request: KibanaRequest;
  spaceId: string;
  /** The rules client of the user: it decides which rules exist, the filters and permissions. */
  rulesClient: RulesClient;
  term: string;
  /** The KQL filter of the request. */
  filter?: string;
  /** Rule ids that another filter selected, such as the gap filter of the Rules table. */
  filterRuleIds?: string[];
  /** The fields to load for each rule. */
  fields?: string[];
  aggregations?: Record<string, AggregationsAggregationContainer>;
}

export interface RuleAiSearchResult {
  /** The relevant rules, best first, 50 at most. */
  rules: RuleAlertType[];
  /** The reranker score of each returned rule, in the same order. */
  scores: number[];
  aggregations?: Awaited<ReturnType<typeof findRules>>['aggregations'];
}

/** AI search for installed rules: everything that needs Kibana services. */
export class RuleAiSearchService {
  private startDeps?: RuleAiSearchStartDeps;
  private managedClient?: Promise<
    Awaited<ReturnType<WorkflowsExtensionsServerPluginStart['initManagedWorkflowsClient']>>
  >;

  constructor(private readonly setupDeps: RuleAiSearchSetupDeps) {}

  public start(deps: RuleAiSearchStartDeps): void {
    this.startDeps = deps;
  }

  private get deps(): RuleAiSearchStartDeps {
    if (!this.startDeps) {
      throw new Error('AI search for installed rules has not started yet');
    }
    return this.startDeps;
  }

  /** Index writes and reads and the model calls run as `kibana_system`. */
  private get esClient() {
    return this.deps.core.elasticsearch.client.asInternalUser;
  }

  public getWorkflowId(spaceId: string): string {
    return `${SECURITY_INSTALLED_RULE_SEARCH_WORKFLOW_ID}-${spaceId}`;
  }

  private getWorkflowScope(spaceId: string) {
    return { spaceId, workflowIdSuffix: spaceId };
  }

  /** Whether AI search can run, for the space and the user of the request. */
  public async checkGate(request: KibanaRequest): Promise<RuleAiSearchGate> {
    if (!this.setupDeps.isFeatureFlagEnabled) {
      return { open: false, reason: 'feature_flag_off' };
    }
    const { core, licensing } = this.deps;
    return checkRuleAiSearchGate({
      isFeatureFlagEnabled: true,
      license: await licensing.getLicense(),
      isProductFeatureEnabled: (key) => this.setupDeps.productFeaturesService.isEnabled(key),
      uiSettings: core.uiSettings.asScopedToClient(core.savedObjects.getScopedClient(request)),
      areServiceAccountsEnabled: () => core.security.serviceAccounts.isEnabled(),
      areModelsAvailable: () => areRuleSearchModelsAvailable(this.esClient),
    });
  }

  private async assertGateOpen(request: KibanaRequest): Promise<void> {
    const gate = await this.checkGate(request);
    if (!gate.open) {
      throw new RuleAiSearchError(gate.reason);
    }
  }

  private getManagedClient() {
    const { workflowsExtensions } = this.deps;
    if (!workflowsExtensions) {
      throw new Error('Workflows is not available');
    }
    this.managedClient ??= workflowsExtensions.initManagedWorkflowsClient(APP_ID);
    return this.managedClient;
  }

  /** AI search is on in a space when its workflow is installed and on. */
  public async isEnabledInSpace(spaceId: string): Promise<boolean> {
    if (!this.deps.workflowsExtensions) {
      return false;
    }
    const managed = await this.getManagedClient();
    const report = await managed.getWorkflowStatus(
      SECURITY_INSTALLED_RULE_SEARCH_WORKFLOW_ID,
      this.getWorkflowScope(spaceId)
    );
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
  }): Promise<GetRuleAiSearchStatusResponse> {
    const workflowId = this.getWorkflowId(spaceId);
    const gate = await this.checkGate(request);
    // Without the license, the Workflows API rejects every call, and no sync can run.
    if (!gate.open && (gate.reason === 'feature_flag_off' || gate.reason === 'license')) {
      return { gate, enabled: false, workflowId, firstSyncComplete: false };
    }
    const [enabled, marker] = await Promise.all([
      this.isEnabledInSpace(spaceId),
      readRuleSearchMarker(this.esClient, spaceId),
    ]);
    const firstSyncComplete = marker?.first_sync_complete === true;
    const progress =
      enabled && !firstSyncComplete
        ? await this.getFirstSyncProgress(spaceId, rulesClient)
        : undefined;
    return {
      gate,
      enabled,
      workflowId,
      firstSyncComplete,
      ...(marker?.last_sync_at ? { lastSyncAt: marker.last_sync_at } : {}),
      ...(progress ? { progress } : {}),
    };
  }

  private async getFirstSyncProgress(spaceId: string, rulesClient: RulesClient) {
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
    return { indexed: Math.min(indexed, total), total };
  }

  /**
   * The one service account of AI search. A workflow of another space already runs as it, or this
   * call creates it with the admin's request, which needs `manage_security`.
   */
  private async ensureServiceAccount(request: KibanaRequest): Promise<string> {
    const managed = await this.getManagedClient();
    const states = await managed.listInstalledWorkflowStates();
    const known = states.find(
      ({ definitionId, templateValues }) =>
        definitionId === SECURITY_INSTALLED_RULE_SEARCH_WORKFLOW_ID &&
        typeof templateValues?.serviceAccountId === 'string'
    );
    if (known) {
      return known.templateValues?.serviceAccountId as string;
    }
    try {
      const account = await this.deps.core.security.serviceAccounts.create(request, {
        name: SERVICE_ACCOUNT_NAME,
        roles: [SERVICE_ACCOUNT_ROLE],
        description:
          'Reads the detection rules for AI search for installed rules. Created by Security.',
      });
      return account.id;
    } catch (error) {
      // Only the Elasticsearch backend rejects a second account with the same name, and its
      // account ids are `kibana/<name>`.
      if (error?.output?.statusCode === 409 || error?.statusCode === 409) {
        return `kibana/${SERVICE_ACCOUNT_NAME}`;
      }
      throw error;
    }
  }

  /**
   * Turns AI search on in the space:
   * 1. Finds or creates the service account.
   * 2. Installs the workflow of the space, bound to the account, and checks the binding.
   * 3. Sets the marker of the space to "first sync not done", and turns the workflow on.
   * 4. Starts the first sync.
   * When AI search is already on, it changes nothing.
   */
  public async enable({
    request,
    spaceId,
  }: {
    request: KibanaRequest;
    spaceId: string;
  }): Promise<{ workflowId: string; executionId?: string }> {
    await this.assertGateOpen(request);
    const { workflowsExtensions, workflowsManagement } = this.deps;
    if (!workflowsExtensions || !workflowsManagement) {
      throw new Error('Workflows is not available');
    }
    const workflowId = this.getWorkflowId(spaceId);
    if (await this.isEnabledInSpace(spaceId)) {
      return { workflowId };
    }

    const serviceAccountId = await this.ensureServiceAccount(request);
    const client = await workflowsExtensions.getClient(request);
    await client.managedWorkflows.install(APP_ID, SECURITY_INSTALLED_RULE_SEARCH_WORKFLOW_ID, {
      ...this.getWorkflowScope(spaceId),
      values: { serviceAccountId },
    });
    // Install is best effort, so check that the workflow exists and runs as the account.
    const workflow = await workflowsManagement.getWorkflow(workflowId, spaceId, request);
    if (workflow?.definition?.settings?.run_as !== serviceAccountId) {
      throw new Error(
        `The AI search workflow of space [${spaceId}] is not installed or does not run as the service account. Try again.`
      );
    }

    await ensureRuleSearchIndex(this.esClient);
    const marker = await readRuleSearchMarker(this.esClient, spaceId);
    await writeRuleSearchMarker(this.esClient, {
      type: 'marker',
      space_id: spaceId,
      first_sync_complete: false,
      ...(marker?.last_sync_at ? { last_sync_at: marker.last_sync_at } : {}),
    });
    await workflowsManagement.updateWorkflow(workflowId, { enabled: true }, spaceId, request);

    const managed = await this.getManagedClient();
    const executionId = await managed.execute(request, SECURITY_INSTALLED_RULE_SEARCH_WORKFLOW_ID, {
      ...this.getWorkflowScope(spaceId),
      triggeredBy: 'manual',
      inputs: { rebuild: false },
    });
    return { workflowId, executionId };
  }

  /** Turns the workflow of the space off. The documents of the space stay. */
  public async disable(spaceId: string): Promise<void> {
    const managed = await this.getManagedClient();
    await managed.disable(
      SECURITY_INSTALLED_RULE_SEARCH_WORKFLOW_ID,
      this.getWorkflowScope(spaceId)
    );
  }

  /**
   * Starts a sync now. With `rebuild`, the run first deletes the documents of the space, so it
   * embeds every rule again. The run waits in the queue of the space like every sync.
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
    await this.assertGateOpen(request);
    if (!(await this.isEnabledInSpace(spaceId))) {
      throw new RuleAiSearchError('not_enabled');
    }
    const managed = await this.getManagedClient();
    const executionId = await managed.execute(request, SECURITY_INSTALLED_RULE_SEARCH_WORKFLOW_ID, {
      ...this.getWorkflowScope(spaceId),
      triggeredBy: 'manual',
      inputs: { rebuild },
    });
    return { executionId };
  }

  /**
   * The sync step: one full sync of the space. `request` is the request of the workflow run,
   * which must be the service account.
   */
  public async sync({
    request,
    spaceId,
    rebuild,
    abortSignal,
    deadline,
  }: {
    request: KibanaRequest;
    spaceId: string;
    rebuild: boolean;
    abortSignal?: AbortSignal;
    deadline?: Date;
  }): Promise<SyncRuleSearchResult> {
    const gate = await this.checkGate(request);
    if (!gate.open) {
      throw new RuleAiSearchError(gate.reason);
    }
    const principal = this.deps.core.security.authc.getPrincipal(request);
    if (principal?.type !== 'service_account') {
      throw new Error(
        'The AI search sync must run as the service account. Turn AI search off and on again in Rule settings.'
      );
    }
    const rulesClient = await this.deps.alerting.getRulesClientWithRequest(request);
    return syncRuleSearch({
      spaceId,
      rulesClient,
      esClient: this.esClient,
      rebuild,
      abortSignal,
      deadline,
      logger: this.setupDeps.logger,
    });
  }

  /**
   * One AI search:
   * 1. With a filter, the rules client returns the ids of the matching rules (10,000 at most).
   * 2. One request on the index: full-text and vector search, merged by rank. Best 50.
   * 3. The rules client loads these rules as the user. A rule that the user cannot read drops out.
   * 4. The reranker scores the loaded rules, and the score cut keeps the relevant ones.
   * Throws a `RuleAiSearchError` when AI search cannot run.
   */
  public async search(params: RuleAiSearchParams): Promise<RuleAiSearchResult> {
    const { request, spaceId, rulesClient, term, filter, filterRuleIds, fields, aggregations } =
      params;
    const { logger } = this.setupDeps;

    await this.assertGateOpen(request);
    if (!(await this.isEnabledInSpace(spaceId))) {
      throw new RuleAiSearchError('not_enabled');
    }
    let marker;
    try {
      marker = await readRuleSearchMarker(this.esClient, spaceId);
    } catch (error) {
      logger.warn(`AI search could not read the marker of space [${spaceId}]: ${error.message}`);
      throw new RuleAiSearchError('index_failed');
    }
    if (marker?.first_sync_complete !== true) {
      throw new RuleAiSearchError('first_sync_running');
    }

    let filteredRuleIds: string[] | undefined;
    if (filter || filterRuleIds) {
      const filtered = await findRules({
        rulesClient,
        filter,
        ruleIds: filterRuleIds,
        fields: ['updatedAt'],
        page: 1,
        perPage: RULE_AI_SEARCH_MAX_FILTERED_RULES,
        sortField: undefined,
        sortOrder: undefined,
      });
      if (filtered.total > RULE_AI_SEARCH_MAX_FILTERED_RULES) {
        throw new RuleAiSearchError('too_many_filtered_rules');
      }
      filteredRuleIds = filtered.data.map(({ id }) => id);
      if (filteredRuleIds.length === 0) {
        return { rules: [], scores: [] };
      }
    }

    let ranked: RankedRule[];
    try {
      ranked = await rankRules({ esClient: this.esClient, spaceId, term, filteredRuleIds });
    } catch (error) {
      logger.warn(`AI search request of space [${spaceId}] failed: ${error.message}`);
      throw new RuleAiSearchError('index_failed');
    }
    if (ranked.length === 0) {
      return { rules: [], scores: [] };
    }

    // The load comes before the rerank: a document of a deleted rule must not raise the score cut
    // and push a live rule out.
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
    const existing = ranked.filter(({ ruleId }) => rulesById.has(ruleId));
    if (existing.length === 0) {
      return { rules: [], scores: [] };
    }

    let kept: ScoredRule[];
    try {
      kept = cutByScore(await rerankRules({ esClient: this.esClient, term, ranked: existing }));
    } catch (error) {
      logger.warn(`AI search reranker of space [${spaceId}] failed: ${error.message}`);
      throw new RuleAiSearchError('rerank_failed');
    }
    if (kept.length === 0) {
      return { rules: [], scores: [] };
    }

    const keptAggregations = aggregations
      ? (
          await findRules({
            rulesClient,
            filter,
            ruleIds: kept.map(({ ruleId }) => ruleId),
            aggregations,
            page: 1,
            perPage: 0,
            sortField: undefined,
            sortOrder: undefined,
          })
        ).aggregations
      : undefined;
    return {
      rules: kept.flatMap(({ ruleId }) => rulesById.get(ruleId) ?? []),
      scores: kept.map(({ score }) => score),
      ...(keptAggregations ? { aggregations: keptAggregations } : {}),
    };
  }
}
