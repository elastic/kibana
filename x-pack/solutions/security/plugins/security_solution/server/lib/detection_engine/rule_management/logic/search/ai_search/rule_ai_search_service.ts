/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, IUiSettingsClient, KibanaRequest, Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type {
  ConcreteTaskInstance,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import {
  GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR,
  GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY,
} from '@kbn/management-settings-ids';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import type {
  GetRuleAiSearchStatusResponse,
  RuleAiSearchSyncState,
  RuleAiSearchUnavailableReason,
} from '../../../../../../../common/api/detection_engine/rule_management';
import type { ProductFeaturesService } from '../../../../../product_features_service';
import type { RuleAlertType } from '../../../../rule_schema';
import { RuleAiSearchError } from './errors';
import {
  RULE_SEARCH_EMBEDDING_MODEL,
  RULE_SEARCH_RERANK_MODEL,
  deleteRuleSearchDocumentsNotIn,
} from './rule_search_index';
import type { RuleSearchSyncState } from './rule_search_sync_task';
import {
  isRuleSearchSyncTaskRunning,
  requestRuleSearchFullSync,
  ruleSearchSyncTaskId,
  scheduleRuleSearchSyncTask,
} from './rule_search_sync_task';
import { RuleSearchWaker } from './rule_search_wake';
import { searchPrebuiltRuleAssetsWithAi, searchRulesWithAi } from './search_rules_with_ai';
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

const syncStateOf = (state: RuleSearchSyncState): RuleAiSearchSyncState => {
  if (state.lastRun?.error) {
    return 'error';
  }
  return state.firstSyncComplete ? 'ready' : 'first_sync';
};

const buildStatus = (
  task: ConcreteTaskInstance,
  unavailableReason: RuleAiSearchUnavailableReason | undefined
): GetRuleAiSearchStatusResponse => {
  const state = task.state as RuleSearchSyncState;
  const { lastRun, full, firstSyncComplete, failed } = state;
  const isRunning = isRuleSearchSyncTaskRunning(task);
  return {
    unavailable_reason: unavailableReason,
    enabled: true,
    enabled_by: task.userScope?.userName,
    state: syncStateOf(state),
    first_sync_complete: firstSyncComplete,
    catalog_sync_complete: state.catalogSyncComplete,
    first_sync_failed: !firstSyncComplete && lastRun?.error !== undefined,
    sync_in_progress: isRunning,
    last_run: lastRun && {
      started_at: lastRun.startedAt,
      duration_ms: lastRun.durationMs,
      rules_read: lastRun.read,
      rules_written: lastRun.written,
      rules_time_updated: lastRun.timeUpdated,
      model_calls: lastRun.modelCalls,
      rules_deleted: lastRun.deleted,
      error: lastRun.error,
    },
    full_sync: full && { started_at: full.startedAt, rules_read: full.rulesRead },
    failed_rules: failed.filter(({ attempts }) => attempts >= 3),
    // While a run is in progress, `runAt` is the time that run was due.
    next_run_at: isRunning ? undefined : task.runAt.toISOString(),
  };
};

interface RuleAiSearchSetupDeps {
  logger: Logger;
  productFeaturesService: ProductFeaturesService;
}

interface RuleAiSearchStartDeps {
  core: CoreStart;
  licensing: LicensingPluginStart;
  taskManager: TaskManagerStartContract | undefined;
}

type RuleAiSearchParams = Omit<SearchRulesWithAiParams, 'esClient' | 'logger'> & {
  request: KibanaRequest;
};

export class RuleAiSearchService {
  private startDeps?: RuleAiSearchStartDeps;
  private readonly waker: RuleSearchWaker;

  constructor(private readonly setupDeps: RuleAiSearchSetupDeps) {
    this.waker = new RuleSearchWaker(() => this.startDeps?.taskManager, setupDeps.logger);
  }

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

  private get taskManager(): TaskManagerStartContract {
    const { taskManager } = this.deps;
    if (!taskManager) {
      throw new RuleAiSearchError('unavailable', 'Task Manager is not available');
    }
    return taskManager;
  }

  private async getUnavailableReason(
    request: KibanaRequest,
    { checkModels }: { checkModels: boolean }
  ): Promise<RuleAiSearchUnavailableReason | undefined> {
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

  private async getTask(spaceId: string): Promise<ConcreteTaskInstance | undefined> {
    try {
      return await this.taskManager.get(ruleSearchSyncTaskId(spaceId));
    } catch (error) {
      if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  }

  public async getStatus({
    request,
    spaceId,
  }: {
    request: KibanaRequest;
    spaceId: string;
  }): Promise<GetRuleAiSearchStatusResponse> {
    const reason = await this.getUnavailableReason(request, { checkModels: true });
    const task = await this.getTask(spaceId);
    if (!task) {
      return {
        unavailable_reason: reason,
        enabled: false,
        first_sync_complete: false,
        first_sync_failed: false,
        sync_in_progress: false,
        failed_rules: [],
      };
    }
    return buildStatus(task, reason);
  }

  public async enable({ request }: { request: KibanaRequest }): Promise<void> {
    await this.assertAvailable(request, { checkModels: true });
    const task = await this.getTask(request.spaceId);
    if (!task) {
      await scheduleRuleSearchSyncTask(this.taskManager, request);
      return;
    }
    if (isRuleSearchSyncTaskRunning(task)) {
      throw new RuleAiSearchError(
        'sync_in_progress',
        'A sync of AI search is in progress in this space. Try again when it ends.'
      );
    }
    await requestRuleSearchFullSync(this.taskManager, request);
  }

  public notifyRulesChanged(spaceId: string): void {
    this.waker.notify(spaceId);
  }

  public async disable({ spaceId }: { spaceId: string }): Promise<void> {
    await this.taskManager.removeIfExists(ruleSearchSyncTaskId(spaceId));
    await deleteRuleSearchDocumentsNotIn(this.esClient, spaceId, []);
  }

  private async assertSearchable(
    request: KibanaRequest,
    spaceId: string,
    syncField: 'firstSyncComplete' | 'catalogSyncComplete'
  ): Promise<void> {
    await this.assertAvailable(request, { checkModels: false });
    const task = await this.getTask(spaceId);
    if (!(task?.state as RuleSearchSyncState | undefined)?.[syncField]) {
      throw new RuleAiSearchError(
        'unavailable',
        syncField === 'catalogSyncComplete'
          ? 'The first sync of AI search for the Elastic rules has not finished yet.'
          : 'AI search is off in this space or its first sync has not finished yet.'
      );
    }
  }

  public async search({ request, ...params }: RuleAiSearchParams): Promise<RuleAlertType[]> {
    await this.assertSearchable(request, params.spaceId, 'firstSyncComplete');
    return searchRulesWithAi({ ...params, esClient: this.esClient, logger: this.setupDeps.logger });
  }

  public async searchPrebuiltRuleAssets({
    request,
    spaceId,
    term,
    ruleIds,
  }: {
    request: KibanaRequest;
    spaceId: string;
    term: string;
    ruleIds: string[];
  }): Promise<string[]> {
    await this.assertSearchable(request, spaceId, 'catalogSyncComplete');
    return searchPrebuiltRuleAssetsWithAi({
      esClient: this.esClient,
      term,
      ruleIds,
      logger: this.setupDeps.logger,
    });
  }
}
