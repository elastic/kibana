/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type {
  ConcreteTaskInstance,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { TaskAlreadyRunningError } from '@kbn/task-manager-plugin/server';
import {
  GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR,
  GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY,
} from '@kbn/management-settings-ids';
import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import type {
  GetRuleAiSearchStatusResponse,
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
import { searchPrebuiltRuleAssetsWithAi, searchRulesWithAi } from './search_rules_with_ai';
import type { SearchRulesWithAiParams } from './search_rules_with_ai';

// "Use AI features: off" writes a different value on each settings page.
const AI_OFF_CONNECTORS = new Set(['NO_DEFAULT_MODEL', 'NO_DEFAULT_CONNECTOR']);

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
  private readonly pendingWakes = new Map<string, { changedAt: number }>();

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

  private get taskManager(): TaskManagerStartContract {
    const { taskManager } = this.deps;
    if (!taskManager) {
      throw new RuleAiSearchError('unavailable', 'Task Manager is not available');
    }
    return taskManager;
  }

  private async getUnavailableReason(
    request: KibanaRequest,
    checkModels = true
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
    const [connector, defaultOnly] = await Promise.all([
      uiSettings.get<string>(GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR),
      uiSettings.get<boolean>(GEN_AI_SETTINGS_DEFAULT_AI_CONNECTOR_DEFAULT_ONLY),
    ]);
    if (defaultOnly === true && AI_OFF_CONNECTORS.has(connector)) {
      return 'ai_features_off';
    }
    if (!checkModels) {
      return undefined;
    }
    const [embedding, rerank] = await Promise.all([
      this.endpointExists(RULE_SEARCH_EMBEDDING_MODEL),
      this.endpointExists(RULE_SEARCH_RERANK_MODEL),
    ]);
    return embedding && rerank ? undefined : 'models_missing';
  }

  private async assertAvailable(
    request: KibanaRequest,
    { checkModels }: { checkModels: boolean }
  ): Promise<void> {
    const reason = await this.getUnavailableReason(request, checkModels);
    if (reason) {
      throw new RuleAiSearchError('unavailable', `AI search is not available: ${reason}`);
    }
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

  public async getStatus(request: KibanaRequest): Promise<GetRuleAiSearchStatusResponse> {
    const reason = await this.getUnavailableReason(request);
    const task = await this.getTask(request.spaceId);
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
    const { lastRun, full, firstSyncComplete, failed, catalogSyncComplete } =
      task.state as RuleSearchSyncState;
    const progress = firstSyncComplete ? 'ready' : 'first_sync';
    const isRunning = isRuleSearchSyncTaskRunning(task);
    return {
      unavailable_reason: reason,
      enabled: true,
      enabled_by: task.userScope?.userName,
      state: lastRun?.error ? 'error' : progress,
      first_sync_complete: firstSyncComplete,
      catalog_sync_complete: catalogSyncComplete,
      first_sync_failed: !firstSyncComplete && lastRun?.error !== undefined,
      sync_in_progress: isRunning,
      last_run: lastRun && {
        started_at: lastRun.startedAt,
        duration_ms: lastRun.durationMs,
        rules_written: lastRun.written,
        rules_time_updated: lastRun.timeUpdated,
        model_calls: lastRun.modelCalls,
        error: lastRun.error,
      },
      full_sync: full && { rules_read: full.rulesRead },
      failed_rules: failed.filter(({ attempts }) => attempts >= 3),
      // While a run is in progress, `runAt` is the time that run was due.
      next_run_at: isRunning ? undefined : task.runAt.toISOString(),
    };
  }

  public async enable(request: KibanaRequest): Promise<void> {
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
    this.scheduleWake(spaceId, Date.now(), 200);
  }

  private scheduleWake(spaceId: string, changedAt: number, delayMs: number): void {
    const pending = this.pendingWakes.get(spaceId);
    if (pending) {
      // A retry can arrive after a newer change. Only the latest change needs a run.
      pending.changedAt = Math.max(pending.changedAt, changedAt);
      return;
    }

    const change = { changedAt };
    this.pendingWakes.set(spaceId, change);
    setTimeout(() => {
      this.pendingWakes.delete(spaceId);
      void this.wakeSync(spaceId, change.changedAt);
    }, delayMs);
  }

  private async wakeSync(spaceId: string, changedAt: number): Promise<void> {
    const taskManager = this.startDeps?.taskManager;
    if (!taskManager) {
      return;
    }
    const id = ruleSearchSyncTaskId(spaceId);
    try {
      const task = await taskManager.get(id);
      if (isRuleSearchSyncTaskRunning(task)) {
        // A change can arrive after the running task's final count.
        if (task.startedAt && task.startedAt.getTime() > changedAt) {
          return;
        }
      } else {
        // A new runSoon would put a due task behind the other overdue tasks.
        if (task.runAt.getTime() <= Date.now()) {
          return;
        }
        const { conflict } = await taskManager.runSoon(id, { requestImmediateClaim: true });
        if (!conflict) {
          return;
        }
      }
    } catch (error) {
      if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
        return;
      }
      if (!(error instanceof TaskAlreadyRunningError)) {
        this.setupDeps.logger.debug(
          `AI search could not wake the sync of space [${spaceId}]: ${error.message}`
        );
        return;
      }
    }
    this.scheduleWake(spaceId, changedAt, 700);
  }

  public async disable(spaceId: string): Promise<void> {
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
