/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { CoreStart, IUiSettingsClient, KibanaRequest, Logger } from '@kbn/core/server';
import type { AlertingServerStart } from '@kbn/alerting-plugin/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin/server';
import { ExecutionStatus } from '@kbn/workflows';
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
  GetRuleAiSearchStatusResponse,
  RuleAiSearchGateReason,
} from '../../../../../../../common/api/detection_engine/rule_management';
import type { ProductFeaturesService } from '../../../../../product_features_service';
import type { RuleAlertType } from '../../../../rule_schema';
import { RuleAiSearchError } from './errors';
import {
  RULE_SEARCH_EMBEDDING_MODEL,
  RULE_SEARCH_RERANK_MODEL,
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
  productFeaturesService: ProductFeaturesService;
}

interface RuleAiSearchStartDeps {
  core: CoreStart;
  licensing: LicensingPluginStart;
  alerting: AlertingServerStart;
  security: SecurityPluginStart;
  workflowsExtensions: WorkflowsExtensionsServerPluginStart | undefined;
  workflowsManagement: WorkflowsServerPluginSetup['management'] | undefined;
}

type RuleAiSearchParams = Omit<SearchRulesWithAiParams, 'esClient' | 'logger'> & {
  request: KibanaRequest;
};

export class RuleAiSearchService {
  private startDeps?: RuleAiSearchStartDeps;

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

  private async getUnavailableReason(
    request: KibanaRequest,
    { checkModels }: { checkModels: boolean }
  ): Promise<RuleAiSearchGateReason | undefined> {
    const { core, licensing } = this.deps;
    // Enterprise on stateful. On Serverless the license is always Enterprise, and the product
    // feature is on only in the Security Complete tier.
    const license = await licensing.getLicense();
    if (
      !license?.hasAtLeast('enterprise') ||
      !this.setupDeps.productFeaturesService.isEnabled(ProductFeatureSecurityKey.rulesAiSearch)
    ) {
      return 'license';
    }
    const uiSettings = core.uiSettings.asScopedToClient(core.savedObjects.getScopedClient(request));
    if (!(await areAiFeaturesOn(uiSettings))) {
      return 'ai_features_off';
    }
    if (!core.security.serviceAccounts.isEnabled()) {
      return 'service_accounts_off';
    }
    if (checkModels && !(await this.areModelsAvailable())) {
      return 'models_missing';
    }
    return undefined;
  }

  private async assertAvailable(
    request: KibanaRequest,
    options: { checkModels: boolean }
  ): Promise<void> {
    const reason = await this.getUnavailableReason(request, options);
    if (reason) {
      throw new RuleAiSearchError('unavailable', `AI search is not available: ${reason}`);
    }
  }

  private async areModelsAvailable(): Promise<boolean> {
    const [embedding, rerank] = await Promise.all([
      this.endpointExists(RULE_SEARCH_EMBEDDING_MODEL),
      this.endpointExists(RULE_SEARCH_RERANK_MODEL),
    ]);
    return embedding && rerank;
  }

  private async endpointExists(inferenceId: string): Promise<boolean> {
    try {
      await this.esClient.inference.get({ inference_id: inferenceId });
      return true;
    } catch (error) {
      if (error?.meta?.statusCode === 404) {
        return false;
      }
      const message = `AI search could not read the inference endpoint [${inferenceId}]: ${error.message}`;
      this.setupDeps.logger.warn(message);
      throw new RuleAiSearchError('unavailable', message);
    }
  }

  // The same check as the service account binding of Workflows, so the 403 comes before any write.
  private async canManageServiceAccounts(request: KibanaRequest): Promise<boolean> {
    const { hasAllRequested } = await this.deps.security.authz
      .checkPrivilegesWithRequest(request)
      .globally({ elasticsearch: { cluster: ['manage_security'], index: {} } });
    return hasAllRequested;
  }

  private async assertCanManageServiceAccounts(request: KibanaRequest): Promise<void> {
    if (!(await this.canManageServiceAccounts(request))) {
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
    return workflowsExtensions.initManagedWorkflowsClient(APP_ID);
  }

  private async isEnabledInSpace(spaceId: string): Promise<boolean> {
    if (!this.deps.workflowsExtensions) {
      return false;
    }
    const managed = await this.getManagedClient();
    const report = await managed.getWorkflowStatus(
      SECURITY_RULE_SEARCH_WORKFLOW_ID,
      this.getWorkflowScope(spaceId)
    );
    return report.enabled === true;
  }

  private async didLastRunFail(request: KibanaRequest, spaceId: string): Promise<boolean> {
    const { workflowsManagement } = this.deps;
    if (!workflowsManagement) {
      return false;
    }
    const {
      results: [lastRun],
    } = await workflowsManagement.getWorkflowExecutions(
      {
        request,
        workflowId: getSecurityRuleSearchWorkflowId(spaceId),
        sortField: 'createdAt',
        sortOrder: 'desc',
        size: 1,
        omitStepRuns: true,
      },
      spaceId
    );
    return lastRun?.status === ExecutionStatus.FAILED;
  }

  public async getStatus({
    request,
    spaceId,
  }: {
    request: KibanaRequest;
    spaceId: string;
  }): Promise<GetRuleAiSearchStatusResponse> {
    const [reason, canManage] = await Promise.all([
      this.getUnavailableReason(request, { checkModels: true }),
      this.canManageServiceAccounts(request),
    ]);
    const gate = reason ? { open: false, reason } : { open: true };
    // Without the license, the Workflows API rejects every call, and no sync can run.
    if (reason === 'license') {
      return {
        gate,
        enabled: false,
        first_sync_complete: false,
        first_sync_failed: false,
        can_manage: canManage,
      };
    }
    const [enabled, marker] = await Promise.all([
      this.isEnabledInSpace(spaceId),
      readRuleSearchMarker(this.esClient, spaceId),
    ]);
    const firstSyncComplete = marker?.first_sync_complete === true;
    return {
      gate,
      enabled,
      first_sync_complete: firstSyncComplete,
      first_sync_failed:
        enabled && !firstSyncComplete && (await this.didLastRunFail(request, spaceId)),
      can_manage: canManage,
    };
  }

  private async ensureServiceAccount(request: KibanaRequest): Promise<string> {
    const managed = await this.getManagedClient();
    const states = await managed.listInstalledWorkflowStates();
    const knownId = states
      .filter(({ definitionId }) => definitionId === SECURITY_RULE_SEARCH_WORKFLOW_ID)
      .map(({ templateValues }) => templateValues?.serviceAccountId)
      .find((id): id is string => typeof id === 'string');
    if (knownId) {
      return knownId;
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
  }): Promise<void> {
    await this.assertAvailable(request, { checkModels: true });
    await this.assertCanManageServiceAccounts(request);
    const { workflowsExtensions, workflowsManagement } = this.deps;
    if (!workflowsExtensions || !workflowsManagement) {
      throw new Error('Workflows is not available');
    }
    if (await this.isEnabledInSpace(spaceId)) {
      return;
    }

    const serviceAccountId = await this.ensureServiceAccount(request);
    const client = await workflowsExtensions.getClient(request);
    await client.managedWorkflows.install(APP_ID, SECURITY_RULE_SEARCH_WORKFLOW_ID, {
      ...this.getWorkflowScope(spaceId),
      values: { serviceAccountId },
    });

    await ensureRuleSearchIndex(this.esClient);
    await writeRuleSearchMarker(this.esClient, spaceId, false);
    await workflowsManagement.updateWorkflow(
      getSecurityRuleSearchWorkflowId(spaceId),
      { enabled: true },
      spaceId,
      request
    );
    await client.managedWorkflows.execute(APP_ID, SECURITY_RULE_SEARCH_WORKFLOW_ID, {
      ...this.getWorkflowScope(spaceId),
      triggeredBy: 'manual',
    });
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

  public async sync({
    request,
    spaceId,
    abortSignal,
  }: {
    request: KibanaRequest;
    spaceId: string;
    abortSignal?: AbortSignal;
  }): Promise<SyncRuleSearchResult> {
    await this.assertAvailable(request, { checkModels: false });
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
      abortSignal,
      logger: this.setupDeps.logger,
    });
  }

  public async search({ request, ...params }: RuleAiSearchParams): Promise<RuleAlertType[]> {
    await this.assertAvailable(request, { checkModels: false });
    if (!(await this.isEnabledInSpace(params.spaceId))) {
      throw new RuleAiSearchError('unavailable', 'AI search is off in this space.');
    }
    return searchRulesWithAi({ ...params, esClient: this.esClient, logger: this.setupDeps.logger });
  }
}
