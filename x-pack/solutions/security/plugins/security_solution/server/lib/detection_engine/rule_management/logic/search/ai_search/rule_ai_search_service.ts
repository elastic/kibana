/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { CoreStart, IUiSettingsClient, KibanaRequest, Logger } from '@kbn/core/server';
import type { AlertingServerStart, RulesClient } from '@kbn/alerting-plugin/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin/server';
import {
  getSecurityRuleSearchWorkflowId,
  SECURITY_RULE_SEARCH_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import type { WorkflowsServerPluginSetup } from '@kbn/workflows-management-plugin/server';
import {
  GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR,
  GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY,
} from '@kbn/management-settings-ids';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import { APP_ID } from '../../../../../../../common/constants';
import type {
  EnableRuleAiSearchResponse,
  GetRuleAiSearchStatusResponse,
  RuleAiSearchGate,
  RunRuleAiSearchResponse,
} from '../../../../../../../common/api/detection_engine/rule_management';
import type { ProductFeaturesService } from '../../../../../product_features_service';
import type { RuleAlertType } from '../../../../rule_schema';
import { findRules } from '../find_rules';
import { RuleAiSearchError } from './errors';
import {
  RULE_SEARCH_EMBEDDING_MODEL,
  RULE_SEARCH_RERANK_MODEL,
  countRuleSearchDocuments,
  ensureRuleSearchIndex,
  readRuleSearchMarker,
  writeRuleSearchMarker,
} from './rule_search_index';
import { syncRuleSearch } from './rule_search_sync';
import type { SyncRuleSearchResult } from './rule_search_sync';
import { searchRulesWithAi } from './search_rules_with_ai';
import type { SearchRulesWithAiParams } from './search_rules_with_ai';

const SERVICE_ACCOUNT_NAME = 'security_rule_search';
/** No built-in role gives only "read detection rules". `viewer` is read-only and exists everywhere. */
const SERVICE_ACCOUNT_ROLE = 'viewer';
const MODELS_CACHE_TTL_MS = 60_000;
// "Use AI features: off" writes a different value on each settings page.
const AI_OFF_CONNECTORS = new Set(['NO_DEFAULT_MODEL', 'NO_DEFAULT_CONNECTOR']);

const areAiFeaturesOn = async (uiSettings: IUiSettingsClient): Promise<boolean> => {
  const [connector, defaultOnly] = await Promise.all([
    uiSettings.get<string>(GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR),
    uiSettings.get<boolean>(GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY),
  ]);
  return !(defaultOnly === true && AI_OFF_CONNECTORS.has(connector));
};

interface RuleAiSearchSetupDeps {
  logger: Logger;
  isFeatureFlagEnabled: boolean;
  productFeaturesService: ProductFeaturesService;
}

export interface RuleAiSearchStartDeps {
  core: CoreStart;
  licensing: LicensingPluginStart;
  alerting: AlertingServerStart;
  security: SecurityPluginStart;
  workflowsExtensions: WorkflowsExtensionsServerPluginStart | undefined;
  workflowsManagement: WorkflowsServerPluginSetup['management'] | undefined;
}

export type RuleAiSearchParams = Omit<SearchRulesWithAiParams, 'esClient' | 'logger'> & {
  request: KibanaRequest;
};

export class RuleAiSearchService {
  private startDeps?: RuleAiSearchStartDeps;
  private managedClient?: Promise<
    Awaited<ReturnType<WorkflowsExtensionsServerPluginStart['initManagedWorkflowsClient']>>
  >;
  private modelsCache?: { at: number; available: boolean };

  constructor(private readonly setupDeps: RuleAiSearchSetupDeps) {}

  public start(deps: RuleAiSearchStartDeps): void {
    this.startDeps = deps;
  }

  private get deps(): RuleAiSearchStartDeps {
    if (!this.startDeps) {
      throw new Error('AI search has not started yet');
    }
    return this.startDeps;
  }

  private get esClient() {
    return this.deps.core.elasticsearch.client.asInternalUser;
  }

  private getWorkflowScope(spaceId: string) {
    return { spaceId, workflowIdSuffix: spaceId };
  }

  private async checkGate(request: KibanaRequest): Promise<RuleAiSearchGate> {
    const { core, licensing } = this.deps;
    if (!this.setupDeps.isFeatureFlagEnabled) {
      return { open: false, reason: 'feature_flag_off' };
    }
    // Enterprise on stateful. On Serverless the license is always Enterprise, and the product
    // feature is on only in the Security Complete tier.
    const license = await licensing.getLicense();
    if (
      !license?.hasAtLeast('enterprise') ||
      !this.setupDeps.productFeaturesService.isEnabled(ProductFeatureSecurityKey.rulesAiSearch)
    ) {
      return { open: false, reason: 'license' };
    }
    const uiSettings = core.uiSettings.asScopedToClient(core.savedObjects.getScopedClient(request));
    if (!(await areAiFeaturesOn(uiSettings))) {
      return { open: false, reason: 'ai_features_off' };
    }
    if (!core.security.serviceAccounts.isEnabled()) {
      return { open: false, reason: 'service_accounts_off' };
    }
    if (!(await this.areModelsAvailable())) {
      return { open: false, reason: 'models_missing' };
    }
    return { open: true };
  }

  private async assertGateOpen(request: KibanaRequest): Promise<void> {
    const { reason } = await this.checkGate(request);
    if (reason) {
      throw new RuleAiSearchError(reason);
    }
  }

  private async areModelsAvailable(): Promise<boolean> {
    if (this.modelsCache && Date.now() - this.modelsCache.at < MODELS_CACHE_TTL_MS) {
      return this.modelsCache.available;
    }
    const [embedding, rerank] = await Promise.all([
      this.endpointExists(RULE_SEARCH_EMBEDDING_MODEL),
      this.endpointExists(RULE_SEARCH_RERANK_MODEL),
    ]);
    const available = embedding && rerank;
    this.modelsCache = { at: Date.now(), available };
    return available;
  }

  private async endpointExists(inferenceId: string): Promise<boolean> {
    try {
      await this.esClient.inference.get({ inference_id: inferenceId });
      return true;
    } catch (error) {
      if (error?.meta?.statusCode === 404) {
        return false;
      }
      this.setupDeps.logger.warn(
        `AI search could not read the inference endpoint [${inferenceId}]: ${error.message}`
      );
      throw new RuleAiSearchError('index_failed');
    }
  }

  // The same check as the service account binding of Workflows, so the 403 comes before any write.
  private async assertCanManageServiceAccounts(request: KibanaRequest): Promise<void> {
    const { hasAllRequested } = await this.deps.security.authz
      .checkPrivilegesWithRequest(request)
      .globally({ elasticsearch: { cluster: ['manage_security'], index: {} } });
    if (!hasAllRequested) {
      throw Boom.forbidden(
        'Turning AI search on or off requires the manage_security cluster privilege and a Kibana privilege in all spaces.'
      );
    }
  }

  private getManagedClient() {
    const { workflowsExtensions } = this.deps;
    if (!workflowsExtensions) {
      throw new Error('Workflows is not available');
    }
    this.managedClient ??= workflowsExtensions.initManagedWorkflowsClient(APP_ID).catch((error) => {
      this.managedClient = undefined;
      throw error;
    });
    return this.managedClient;
  }

  public async isEnabledInSpace(spaceId: string): Promise<boolean> {
    if (!this.deps.workflowsExtensions) {
      return false;
    }
    const managed = await this.getManagedClient();
    const report = await managed.getWorkflowStatus(
      SECURITY_RULE_SEARCH_WORKFLOW_ID,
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
    const workflowId = getSecurityRuleSearchWorkflowId(spaceId);
    const gate = await this.checkGate(request);
    // Without the license, the Workflows API rejects every call, and no sync can run.
    if (!gate.open && (gate.reason === 'feature_flag_off' || gate.reason === 'license')) {
      return { gate, enabled: false, workflow_id: workflowId, first_sync_complete: false };
    }
    const [enabled, { marker }] = await Promise.all([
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
      workflow_id: workflowId,
      first_sync_complete: firstSyncComplete,
      ...(marker?.last_sync_at ? { last_sync_at: marker.last_sync_at } : {}),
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

  private async ensureServiceAccount(request: KibanaRequest): Promise<string> {
    const managed = await this.getManagedClient();
    const states = await managed.listInstalledWorkflowStates();
    const known = states.find(
      ({ definitionId, templateValues }) =>
        definitionId === SECURITY_RULE_SEARCH_WORKFLOW_ID &&
        typeof templateValues?.serviceAccountId === 'string'
    );
    if (known) {
      return known.templateValues?.serviceAccountId as string;
    }
    try {
      const account = await this.deps.core.security.serviceAccounts.create(request, {
        name: SERVICE_ACCOUNT_NAME,
        roles: [SERVICE_ACCOUNT_ROLE],
        description: 'Reads the detection rules for AI search. Created by Security.',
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

  public async enable({
    request,
    spaceId,
  }: {
    request: KibanaRequest;
    spaceId: string;
  }): Promise<EnableRuleAiSearchResponse> {
    await this.assertGateOpen(request);
    await this.assertCanManageServiceAccounts(request);
    const { workflowsExtensions, workflowsManagement } = this.deps;
    if (!workflowsExtensions || !workflowsManagement) {
      throw new Error('Workflows is not available');
    }
    const workflowId = getSecurityRuleSearchWorkflowId(spaceId);
    if (await this.isEnabledInSpace(spaceId)) {
      return { workflow_id: workflowId };
    }

    const serviceAccountId = await this.ensureServiceAccount(request);
    const client = await workflowsExtensions.getClient(request);
    await client.managedWorkflows.install(APP_ID, SECURITY_RULE_SEARCH_WORKFLOW_ID, {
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
    const { marker } = await readRuleSearchMarker(this.esClient, spaceId);
    await writeRuleSearchMarker(this.esClient, {
      type: 'marker',
      space_id: spaceId,
      first_sync_complete: false,
      ...(marker?.last_sync_at ? { last_sync_at: marker.last_sync_at } : {}),
    });
    await workflowsManagement.updateWorkflow(workflowId, { enabled: true }, spaceId, request);

    const managed = await this.getManagedClient();
    const executionId = await managed.execute(request, SECURITY_RULE_SEARCH_WORKFLOW_ID, {
      ...this.getWorkflowScope(spaceId),
      triggeredBy: 'manual',
      inputs: { rebuild: false },
    });
    return { workflow_id: workflowId, execution_id: executionId };
  }

  public async disable({
    request,
    spaceId,
  }: {
    request: KibanaRequest;
    spaceId: string;
  }): Promise<void> {
    await this.assertCanManageServiceAccounts(request);
    const managed = await this.getManagedClient();
    await managed.disable(SECURITY_RULE_SEARCH_WORKFLOW_ID, this.getWorkflowScope(spaceId));
  }

  public async run({
    request,
    spaceId,
    rebuild,
  }: {
    request: KibanaRequest;
    spaceId: string;
    rebuild: boolean;
  }): Promise<RunRuleAiSearchResponse> {
    await this.assertGateOpen(request);
    if (!(await this.isEnabledInSpace(spaceId))) {
      throw new RuleAiSearchError('not_enabled');
    }
    const marker = rebuild
      ? (await readRuleSearchMarker(this.esClient, spaceId)).marker
      : undefined;
    if (marker) {
      await writeRuleSearchMarker(this.esClient, { ...marker, first_sync_complete: false });
    }
    try {
      const managed = await this.getManagedClient();
      const executionId = await managed.execute(request, SECURITY_RULE_SEARCH_WORKFLOW_ID, {
        ...this.getWorkflowScope(spaceId),
        triggeredBy: 'manual',
        inputs: { rebuild },
      });
      return { execution_id: executionId };
    } catch (error) {
      if (marker) {
        await writeRuleSearchMarker(this.esClient, marker);
      }
      throw error;
    }
  }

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
    await this.assertGateOpen(request);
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

  public async search({ request, ...params }: RuleAiSearchParams): Promise<RuleAlertType[]> {
    await this.assertGateOpen(request);
    if (!(await this.isEnabledInSpace(params.spaceId))) {
      throw new RuleAiSearchError('not_enabled');
    }
    return searchRulesWithAi({ ...params, esClient: this.esClient, logger: this.setupDeps.logger });
  }
}
