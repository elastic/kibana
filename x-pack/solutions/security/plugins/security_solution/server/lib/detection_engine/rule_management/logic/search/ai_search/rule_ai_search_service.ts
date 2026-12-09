/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, IUiSettingsClient, KibanaRequest, Logger } from '@kbn/core/server';
import type { AlertingServerStart } from '@kbn/alerting-plugin/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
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
    const reason = await this.getUnavailableReason(request, { checkModels: true });
    const gate = reason ? { open: false, reason } : { open: true };
    // Without the license, the Workflows API rejects every call, and no sync can run.
    if (reason === 'license') {
      return {
        gate,
        enabled: false,
        first_sync_complete: false,
        first_sync_failed: false,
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
    };
  }

  public async enable({
    request,
    spaceId,
  }: {
    request: KibanaRequest;
    spaceId: string;
  }): Promise<void> {
    await this.assertAvailable(request, { checkModels: true });
    const { workflowsManagement } = this.deps;
    if (!workflowsManagement) {
      throw new Error('Workflows is not available');
    }
    if (await this.isEnabledInSpace(spaceId)) {
      return;
    }

    const managed = await this.getManagedClient();
    const scope = this.getWorkflowScope(spaceId);
    await managed.install(SECURITY_RULE_SEARCH_WORKFLOW_ID, scope);
    await ensureRuleSearchIndex(this.esClient);
    await writeRuleSearchMarker(this.esClient, spaceId, false);
    // Task Manager creates the API key that the scheduled runs use from this request.
    await workflowsManagement.updateWorkflow(
      getSecurityRuleSearchWorkflowId(spaceId),
      { enabled: true },
      spaceId,
      request
    );
    await managed.execute(request, SECURITY_RULE_SEARCH_WORKFLOW_ID, {
      ...scope,
      triggeredBy: 'manual',
    });
  }

  public async disable({ spaceId }: { spaceId: string }): Promise<void> {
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
