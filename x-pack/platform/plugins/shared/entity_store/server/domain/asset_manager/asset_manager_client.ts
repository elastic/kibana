/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type {
  ElasticsearchClient,
  KibanaRequest,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin/server';
import type { CheckPrivilegesResponse } from '@kbn/security-plugin-types-server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  ENTITY_STORE_CLUSTER_PRIVILEGES,
  ENTITY_STORE_SOURCE_INDICES_PRIVILEGES,
  ENTITY_STORE_TARGET_INDICES_PRIVILEGES,
} from '../../../common';
import { scheduleExtractEntityTask, stopExtractEntityTask } from '../../tasks/extract_entity_task';
import {
  scheduleHistorySnapshotTasks,
  stopHistorySnapshotTask,
} from '../../tasks/history_snapshot_task';
import { scheduleStatusReportTask, stopStatusReportTask } from '../../tasks/status_report_task';
import { scheduleResilienceTask, stopResilienceTask } from '../../tasks/resilience_task';
import { removeEntityMaintainer } from '../../tasks/entity_maintainers';
import {
  regenerateEntityStoreTaskApiKeys,
  type RegenerateTaskApiKeysResult,
} from '../../tasks/regenerate_task_api_keys';
import { entityMaintainersRegistry } from '../../tasks/entity_maintainers/entity_maintainers_registry';
import {
  installFeatureFlaggedTypeAssets,
  installSharedElasticsearchAssets,
  uninstallElasticsearchAssets,
  uninstallFeatureFlaggedTypeAssets,
} from './install_assets';
import {
  LIFECYCLE_ACTION,
  installSystemEventsStreams,
  uninstallSystemEventsStreams,
  type LifecycleEventInput,
  type SystemEventsDashboardClient,
  type SystemEventsWriter,
} from '../system_events';
import { resolveLatestEntitiesIndexName } from './resolve_entity_store_indices';
import { deleteLegacyRemoteStateSavedObjects } from '../saved_objects/remote_log_extraction_state/types';
import type { LogExtractionConfig } from '../saved_objects';
import {
  EngineDescriptorTypeName,
  type EngineDescriptor,
  type EngineDescriptorClient,
  type EntityStoreGlobalStateClient,
  HistorySnapshotState,
} from '../saved_objects';
import type { HistorySnapshotBodyParams, LogExtractionInstallParams } from '../../routes/constants';
import { getMergedConfig } from '../config';
import { ENGINE_STATUS, ENTITY_STORE_STATUS } from '../constants';
import type {
  EntityStoreStatus,
  EngineComponentStatus,
  EngineComponentResource,
  GetStatusResult,
} from '../types';
import { getExtractEntityTaskId } from '../../tasks/extract_entity_task';
import {
  getEntitiesAlias,
  ENTITY_LATEST,
  ENTITY_METADATA,
  ENTITY_SCHEMA_VERSION_V2,
  ENTITY_UPDATES,
  getLatestEntitiesIndexName,
  getLatestEntityIndexPattern,
  getLegacySecurityEntityIndexPattern,
  getLegacySecurityLatestEntitiesIndexName,
  getLegacySecurityLatestEntityIndexPattern,
} from '../../../common/domain/entity_index';
import { getLatestIndexTemplateId } from './latest_index_template';
import { getComponentTemplateName } from './component_templates';
import { getUpdatesEntitiesDataStreamName } from './updates_data_stream';
import {
  getMetadataEntitiesDataStreamName,
  getLegacySecurityMetadataEntitiesDataStreamName,
} from './metadata_data_stream';
import type { LogsExtractionClient } from '../logs_extraction';
import type {
  ExtractionMode,
  ManagedEntityDefinition,
} from '../../../common/domain/definitions/entity_schema';
import {
  EXTRACTION_MODE,
  type EntityType,
  isFeatureFlaggedEntityType,
} from '../../../common/domain/definitions/entity_schema';
import { EntityTypeNotEnabledError } from '../errors';
import {
  onlyGenerallyAvailableTypesEnabled,
  type IsEntityTypeEnabled,
} from '../../infra/feature_flags/feature_flagged_entity_types';
import {
  getEntityDefinition,
  hasPriorityExtractionGate,
} from '../../../common/domain/definitions/registry';
import {
  type TelemetryReporter,
  ENTITY_STORE_DELETION_EVENT,
  ENTITY_STORE_INITIALIZATION_EVENT,
  ENTITY_STORE_INITIALIZATION_FAILURE_EVENT,
} from '../../telemetry/events';
import { getErrorMessage } from '../../../common';
import { stopAndRemoveV1, stopAndRemoveV1SharedTasks } from '../../infra/remove_v1';

interface AssetManagerDependencies {
  logger: Logger;
  esClient: ElasticsearchClient;
  internalEsClient: ElasticsearchClient;
  taskManager: TaskManagerStartContract;
  engineDescriptorClient: EngineDescriptorClient;
  globalStateClient: EntityStoreGlobalStateClient;
  namespace: string;
  isServerless: boolean;
  logsExtractionClient: LogsExtractionClient;
  security: SecurityPluginStart;
  analytics: TelemetryReporter;
  savedObjectsClient: SavedObjectsClientContract;
  isLegacySecurityAssetsMigrationEnabled?: () => Promise<boolean>;
  isDualProcessEnabled?: () => Promise<boolean>;
  /** Feature-flag check per entity type. Without it, only generally available types are enabled. */
  isEntityTypeEnabled?: IsEntityTypeEnabled;
  systemEventsDashboard?: SystemEventsDashboardClient;
  systemEventsWriter?: SystemEventsWriter;
}

export class AssetManagerClient {
  private readonly logger: Logger;
  private readonly esClient: ElasticsearchClient;
  private readonly internalEsClient: ElasticsearchClient;
  private readonly taskManager: TaskManagerStartContract;
  private readonly engineDescriptorClient: EngineDescriptorClient;
  private readonly globalStateClient: EntityStoreGlobalStateClient;
  private readonly namespace: string;
  private readonly isServerless: boolean;
  private readonly logsExtractionClient: LogsExtractionClient;
  private readonly security: SecurityPluginStart;
  private readonly analytics: TelemetryReporter;
  private readonly savedObjectsClient: SavedObjectsClientContract;
  private readonly isLegacySecurityAssetsMigrationEnabled: () => Promise<boolean>;
  private readonly isDualProcessEnabled: () => Promise<boolean>;
  private readonly isEntityTypeEnabled: IsEntityTypeEnabled;
  private readonly systemEventsDashboard?: SystemEventsDashboardClient;
  private readonly systemEventsWriter?: SystemEventsWriter;

  constructor(deps: AssetManagerDependencies) {
    this.logger = deps.logger;
    this.esClient = deps.esClient;
    this.internalEsClient = deps.internalEsClient;
    this.taskManager = deps.taskManager;
    this.engineDescriptorClient = deps.engineDescriptorClient;
    this.globalStateClient = deps.globalStateClient;
    this.namespace = deps.namespace;
    this.isServerless = deps.isServerless;
    this.logsExtractionClient = deps.logsExtractionClient;
    this.security = deps.security;
    this.analytics = deps.analytics;
    this.savedObjectsClient = deps.savedObjectsClient;
    this.isLegacySecurityAssetsMigrationEnabled =
      deps.isLegacySecurityAssetsMigrationEnabled ?? (async () => false);
    this.isDualProcessEnabled = deps.isDualProcessEnabled ?? (async () => false);
    this.isEntityTypeEnabled = deps.isEntityTypeEnabled ?? onlyGenerallyAvailableTypesEnabled;
    this.systemEventsDashboard = deps.systemEventsDashboard;
    this.systemEventsWriter = deps.systemEventsWriter;
  }

  /** Runs a lifecycle action and records one system event with its outcome. Rethrows errors. */
  private async withLifecycleEvent<T>(
    event: Omit<LifecycleEventInput, 'outcome' | 'error'>,
    action: () => Promise<T>
  ): Promise<T> {
    try {
      const result = await action();
      await this.systemEventsWriter?.writeLifecycle({ ...event, outcome: 'success' });
      return result;
    } catch (error) {
      await this.systemEventsWriter?.writeLifecycle({ ...event, outcome: 'failure', error });
      throw error;
    }
  }

  /** Rejects feature-flagged entity types whose flag is off in this deployment. */
  private async assertEntityTypesEnabled(entityTypes: EntityType[]): Promise<void> {
    const flagged = entityTypes.filter(isFeatureFlaggedEntityType);
    const enabled = await Promise.all(flagged.map((type) => this.isEntityTypeEnabled(type)));
    const disabled = flagged.filter((_, i) => !enabled[i]);
    if (!disabled.length) return;

    throw new EntityTypeNotEnabledError(disabled);
  }

  public async init(
    request: KibanaRequest,
    entityTypes: EntityType[],
    logsExtractionParams?: LogExtractionInstallParams,
    historySnapshotParams?: HistorySnapshotBodyParams,
    excludedUserNames?: string[]
  ) {
    // Checked before any asset is touched, so a rejected install leaves nothing behind.
    await this.assertEntityTypesEnabled(entityTypes);

    // Set once Phase 2 has run, so a partial failure records each engine's own result.
    let engineErrors: Map<EntityType, unknown> | undefined;
    try {
      const historySnapshot = HistorySnapshotState.parse(historySnapshotParams ?? {});

      // Phase 1: Install shared ES assets/storage and run independent setup tasks.
      await Promise.all([
        this.globalStateClient.init({
          historySnapshot,
          logsExtraction: logsExtractionParams,
          excludedUserNames,
        }),

        // V1 cleanup is legacy migration work — run it as the internal user so enabling the
        // entity store does not require the user to hold transform/enrich/index admin on v1 assets.
        ...entityTypes.map((type) =>
          stopAndRemoveV1({
            type,
            namespace: this.namespace,
            logger: this.logger,
            esClient: this.internalEsClient,
            taskManager: this.taskManager,
            savedObjectsClient: this.savedObjectsClient,
          })
        ),
        stopAndRemoveV1SharedTasks({
          namespace: this.namespace,
          logger: this.logger,
          taskManager: this.taskManager,
        }),

        // Legacy index rename + compatibility aliases are system work — run as the
        // internal user (same as v1 cleanup) so enable/install is not blocked when the
        // caller only has read/write on entity indices. Template/index creation still
        // uses the requesting user and is gated by getPrivileges.
        (async () => {
          await installSharedElasticsearchAssets({
            esClient: this.esClient,
            migrationEsClient: this.internalEsClient,
            logger: this.logger,
            namespace: this.namespace,
            allowLegacyMigration: await this.isLegacySecurityAssetsMigrationEnabled(),
          });
          // Needs the latest index the shared assets create, so it runs after them.
          await installFeatureFlaggedTypeAssets({
            esClient: this.esClient,
            logger: this.logger,
            namespace: this.namespace,
            entityTypes: entityTypes.filter(isFeatureFlaggedEntityType),
          });
        })(),
      ]);

      // Phase 2: Initialize engines. Descriptors must exist before namespace-scoped TM
      // schedules are created — those tasks self-delete when they find zero engines,
      // so scheduling them in parallel with initEntity can tear down a freshly
      // scheduled status task mid-install.
      const engineResults = await Promise.allSettled(
        entityTypes.map((type) => this.initEntity(request, type))
      );
      engineErrors = new Map(
        entityTypes.flatMap((type, i) => {
          const result = engineResults[i];
          return result.status === 'rejected' ? [[type, result.reason] as const] : [];
        })
      );
      const [firstEngineError] = engineErrors.values();
      if (engineErrors.size > 0) {
        throw firstEngineError;
      }

      // Phase 3: Schedule namespace-scoped background tasks after descriptors exist.
      await Promise.all([
        scheduleHistorySnapshotTasks({
          logger: this.logger,
          taskManager: this.taskManager,
          namespace: this.namespace,
          request,
          frequency: historySnapshot.frequency,
        }),

        scheduleStatusReportTask({
          logger: this.logger,
          taskManager: this.taskManager,
          namespace: this.namespace,
          request,
        }),

        scheduleResilienceTask({
          logger: this.logger,
          taskManager: this.taskManager,
          namespace: this.namespace,
          request,
        }),

        this.installSystemEvents(),
      ]);
      await Promise.all(
        entityTypes.map((entityType) =>
          this.systemEventsWriter?.writeLifecycle({
            action: LIFECYCLE_ACTION.install,
            outcome: 'success',
            trigger: 'user',
            entityType,
          })
        )
      );
    } catch (error) {
      this.analytics.reportEvent(ENTITY_STORE_INITIALIZATION_FAILURE_EVENT, {
        namespace: this.namespace,
        error: getErrorMessage(error),
      });
      this.logger.error(`Error during entity store init: ${getErrorMessage(error)}`);
      const failedEngines = engineErrors?.size ? engineErrors : undefined;
      await Promise.all(
        entityTypes.map((entityType) => {
          // After a partial Phase 2 failure, an engine that installed records its success.
          const engineFailed = !failedEngines || failedEngines.has(entityType);
          return this.systemEventsWriter?.writeLifecycle(
            {
              action: LIFECYCLE_ACTION.install,
              outcome: engineFailed ? 'failure' : 'success',
              trigger: 'user',
              entityType,
              ...(engineFailed ? { error: failedEngines?.get(entityType) ?? error } : {}),
            },
            { duringInstall: true }
          );
        })
      );
      throw error;
    }
  }

  /**
   * Creates the system events streams and dashboard as the internal user. Best-effort: run
   * history is not needed for the store to work. The first write retries the streams, and the
   * Settings tab retries the dashboard through the system events setup route. Returns true
   * when both the streams and the dashboard are in place.
   */
  public async installSystemEvents(): Promise<boolean> {
    try {
      await installSystemEventsStreams(this.internalEsClient, this.namespace);
      const latestIndex = await resolveLatestEntitiesIndexName(
        this.internalEsClient,
        this.namespace
      );
      return (await this.systemEventsDashboard?.install(latestIndex)) ?? false;
    } catch (error) {
      this.logger.warn(`Failed to install system events assets: ${getErrorMessage(error)}`);
      return false;
    }
  }

  private async uninstallSystemEvents(): Promise<void> {
    try {
      await Promise.all([
        uninstallSystemEventsStreams(this.internalEsClient, this.namespace),
        this.systemEventsDashboard?.uninstall(),
      ]);
    } catch (error) {
      this.logger.warn(`Failed to delete system events assets: ${getErrorMessage(error)}`);
    }
  }

  /** True when this type runs two processes: the flag is on and it has a priority variant. */
  private async isDualProcessType(type: EntityType): Promise<boolean> {
    return hasPriorityExtractionGate(type) && (await this.isDualProcessEnabled());
  }

  public async start(request: KibanaRequest, type: EntityType) {
    await this.withLifecycleEvent(
      { action: LIFECYCLE_ACTION.start, trigger: 'user', entityType: type },
      () => this.startEngine(request, type)
    );
  }

  private async startEngine(request: KibanaRequest, type: EntityType) {
    const dualProcess = await this.isDualProcessType(type);
    try {
      this.logger.get(type).debug(`Scheduling extract entity task for type: ${type}`);

      await this.engineDescriptorClient.update(type, { status: ENGINE_STATUS.STARTED });

      const { frequency } = await this.getLogExtractionConfig(type);

      await scheduleExtractEntityTask({
        logger: this.logger,
        taskManager: this.taskManager,
        type,
        frequency,
        namespace: this.namespace,
        request,
      });

      if (hasPriorityExtractionGate(type)) {
        const { frequency: nonPriorityFrequency } = await this.getLogExtractionConfig(
          type,
          EXTRACTION_MODE.nonPriority
        );
        await scheduleExtractEntityTask({
          logger: this.logger,
          taskManager: this.taskManager,
          type,
          frequency: nonPriorityFrequency,
          namespace: this.namespace,
          request,
          extractionMode: EXTRACTION_MODE.nonPriority,
        });
        await this.engineDescriptorClient.update(type, {
          nonPriorityStatus: dualProcess ? ENGINE_STATUS.STARTED : ENGINE_STATUS.STOPPED,
          nonPriorityError: null,
        });
      }
    } catch (error) {
      this.logger
        .get(type)
        .error(`Error starting extract entity task for type ${type}: ${getErrorMessage(error)}`);
      if (hasPriorityExtractionGate(type)) {
        // Starting is all or nothing: leaving one process scheduled without the other would
        // silently extract half the logs. Removal is idempotent, so this is safe whichever step
        // failed.
        await this.removeExtractionTasks(type);
      }
      await this.engineDescriptorClient.update(type, {
        status: ENGINE_STATUS.ERROR,
        ...(hasPriorityExtractionGate(type) ? { nonPriorityStatus: ENGINE_STATUS.ERROR } : {}),
      });
      throw error;
    }
  }

  /** Re-grants the API key of every Entity Store task in this namespace as the requesting user. */
  public async regenerateTaskApiKeys(request: KibanaRequest): Promise<RegenerateTaskApiKeysResult> {
    return regenerateEntityStoreTaskApiKeys({
      taskManager: this.taskManager,
      logger: this.logger,
      namespace: this.namespace,
      request,
    });
  }

  /**
   * Removes both extraction tasks. Runs regardless of the flag: a task scheduled while it was on
   * must not survive a stop issued after it was turned off. `priority` and `single` resolve to the
   * same task id, so covering `priority` also covers the single process. Returns the removal
   * errors; callers that roll back ignore them.
   */
  private async removeExtractionTasks(type: EntityType): Promise<unknown[]> {
    // Use allSettled so a failure removing one task does not skip the other and does not swallow
    // the original error that triggered rollback in start() or stop().
    const results = await Promise.allSettled(
      ([EXTRACTION_MODE.priority, EXTRACTION_MODE.nonPriority] as const).map((extractionMode) =>
        stopExtractEntityTask({
          taskManager: this.taskManager,
          logger: this.logger,
          type,
          namespace: this.namespace,
          extractionMode,
        })
      )
    );
    for (const result of results) {
      if (result.status === 'rejected') {
        this.logger.error(
          `Failed to remove an extraction task for ${type}: ${(result.reason as Error).message}`
        );
      }
    }
    return results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : []));
  }

  public async stop(type: EntityType) {
    const event = { action: LIFECYCLE_ACTION.stop, trigger: 'user', entityType: type } as const;
    let removalErrors: unknown[];
    try {
      removalErrors = await this.stopEngine(type);
    } catch (error) {
      await this.systemEventsWriter?.writeLifecycle({ ...event, outcome: 'failure', error });
      throw error;
    }
    // Stop still resolves, but a task that could not be removed may keep running, so the event
    // records a failure.
    const [removalError] = removalErrors;
    await this.systemEventsWriter?.writeLifecycle(
      removalError === undefined
        ? { ...event, outcome: 'success' }
        : { ...event, outcome: 'failure', error: removalError }
    );
  }

  /** Stops the engine. Returns the errors of extraction tasks it could not remove. */
  private async stopEngine(type: EntityType): Promise<unknown[]> {
    try {
      const removalErrors = await this.removeExtractionTasks(type);
      await this.engineDescriptorClient.update(type, {
        status: ENGINE_STATUS.STOPPED,
        ...(hasPriorityExtractionGate(type) ? { nonPriorityStatus: ENGINE_STATUS.STOPPED } : {}),
      });
      return removalErrors;
    } catch (error) {
      this.logger
        .get(type)
        .error(`Error stopping extract entity task for type ${type}: ${getErrorMessage(error)}`);
      // Mirror the nonPriorityStatus into ERROR so it does not stay as STARTED while the engine
      // itself is in ERROR state.
      await this.engineDescriptorClient.update(type, {
        status: ENGINE_STATUS.ERROR,
        ...(hasPriorityExtractionGate(type) ? { nonPriorityStatus: ENGINE_STATUS.ERROR } : {}),
      });
      throw error;
    }
  }

  /**
   * Starts one extraction process without touching the other. `start()` is deliberately paired -
   * it schedules both tasks and rolls both back on failure - so per-process control cannot reuse it.
   *
   * `priority` and `single` resolve to the same task id and the same status field, so starting
   * `priority` also covers the single process.
   */
  public async startProcess(
    request: KibanaRequest,
    type: EntityType,
    process: Exclude<ExtractionMode, 'single'>
  ) {
    await this.withLifecycleEvent(
      { action: LIFECYCLE_ACTION.startProcess, trigger: 'user', entityType: type, mode: process },
      () => this.startOneProcess(request, type, process)
    );
  }

  private async startOneProcess(
    request: KibanaRequest,
    type: EntityType,
    process: Exclude<ExtractionMode, 'single'>
  ) {
    const isNonPriority = process === EXTRACTION_MODE.nonPriority;
    try {
      const { frequency } = await this.getLogExtractionConfig(type, process);

      await scheduleExtractEntityTask({
        logger: this.logger,
        taskManager: this.taskManager,
        type,
        frequency,
        namespace: this.namespace,
        request,
        ...(isNonPriority ? { extractionMode: EXTRACTION_MODE.nonPriority } : {}),
      });

      await this.engineDescriptorClient.update(
        type,
        isNonPriority
          ? { nonPriorityStatus: ENGINE_STATUS.STARTED, nonPriorityError: null }
          : { status: ENGINE_STATUS.STARTED, error: null }
      );
    } catch (error) {
      this.logger
        .get(type)
        .error(`Error starting ${process} extraction for type ${type}: ${getErrorMessage(error)}`);
      await this.engineDescriptorClient.update(
        type,
        isNonPriority ? { nonPriorityStatus: ENGINE_STATUS.ERROR } : { status: ENGINE_STATUS.ERROR }
      );
      throw error;
    }
  }

  /** Stops one extraction process without touching the other. Counterpart of `startProcess`. */
  public async stopProcess(type: EntityType, process: Exclude<ExtractionMode, 'single'>) {
    await this.withLifecycleEvent(
      { action: LIFECYCLE_ACTION.stopProcess, trigger: 'user', entityType: type, mode: process },
      () => this.stopOneProcess(type, process)
    );
  }

  private async stopOneProcess(type: EntityType, process: Exclude<ExtractionMode, 'single'>) {
    const isNonPriority = process === EXTRACTION_MODE.nonPriority;
    try {
      await stopExtractEntityTask({
        taskManager: this.taskManager,
        logger: this.logger,
        type,
        namespace: this.namespace,
        extractionMode: process,
      });

      await this.engineDescriptorClient.update(
        type,
        isNonPriority
          ? { nonPriorityStatus: ENGINE_STATUS.STOPPED }
          : { status: ENGINE_STATUS.STOPPED }
      );
    } catch (error) {
      this.logger
        .get(type)
        .error(`Error stopping ${process} extraction for type ${type}: ${getErrorMessage(error)}`);
      await this.engineDescriptorClient.update(
        type,
        isNonPriority ? { nonPriorityStatus: ENGINE_STATUS.ERROR } : { status: ENGINE_STATUS.ERROR }
      );
      throw error;
    }
  }

  /**
   * Uninstalls one engine. The event is dropped when it was the last engine: the system event
   * streams are deleted with the namespace.
   */
  public async uninstall(type: EntityType) {
    return this.withLifecycleEvent(
      { action: LIFECYCLE_ACTION.uninstallType, trigger: 'user', entityType: type },
      () => this.uninstallEngine(type)
    );
  }

  private async uninstallEngine(type: EntityType) {
    try {
      const { engines } = await this.getStatus();
      if (!engines.some((e) => e.type === type)) {
        return false;
      }
      await this.stopEngine(type);

      // Per-type saved objects — always safe to remove for this type alone.
      await this.engineDescriptorClient.delete(type);

      if (isFeatureFlaggedEntityType(type)) {
        await uninstallFeatureFlaggedTypeAssets({
          esClient: this.esClient,
          logger: this.logger,
          namespace: this.namespace,
          entityTypes: [type],
        });
      }

      // The ES indices/data streams are shared across all entity types in the namespace
      // (their names carry the namespace, not the type). Only remove them once no engine
      // remains — otherwise the surviving engines lose the read/write targets their
      // extraction queries still depend on.
      const remainingEngines = await this.engineDescriptorClient.getAll();
      if (remainingEngines.length === 0) {
        this.logger.debug(`Cleaning up namespace because last engine was uninstalled`);
        await this.cleanupNamespace();
      }

      this.logger.get(type).debug(`Uninstalled definition: ${type}`);
      this.analytics.reportEvent(ENTITY_STORE_DELETION_EVENT, {
        entityType: type,
        namespace: this.namespace,
      });
      return true;
    } catch (error) {
      this.logger.get(type).error(`Error uninstalling assets for entity type ${type}`, { error });
      throw error;
    }
  }

  /**
   * Tears down namespace-scoped Entity Store resources: Task Manager schedules
   * (history, status, maintainers), Elasticsearch data-plane assets, and global
   * state.
   */
  public async cleanupNamespace(): Promise<void> {
    await Promise.all([
      stopHistorySnapshotTask({
        taskManager: this.taskManager,
        esClient: this.internalEsClient,
        logger: this.logger,
        namespace: this.namespace,
      }),
      stopStatusReportTask({
        taskManager: this.taskManager,
        logger: this.logger,
        namespace: this.namespace,
      }),
      stopResilienceTask({
        taskManager: this.taskManager,
        logger: this.logger,
        namespace: this.namespace,
      }),
      ...entityMaintainersRegistry.getAll().map(({ id }) =>
        removeEntityMaintainer({
          taskManager: this.taskManager,
          id,
          namespace: this.namespace,
          logger: this.logger,
          analytics: this.analytics,
        })
      ),
    ]);

    // After schedules are gone: remove the ES/SO resources those tasks used so
    // an in-flight or soon-to-run task cannot hit deleted indices.
    await Promise.all([
      uninstallElasticsearchAssets({
        esClient: this.esClient,
        logger: this.logger,
        namespace: this.namespace,
      }),
      this.globalStateClient.delete(),
      deleteLegacyRemoteStateSavedObjects({
        soClient: this.savedObjectsClient,
        namespace: this.namespace,
        logger: this.logger,
      }),
      this.uninstallSystemEvents(),
    ]);

    this.logger.debug(
      `Finished cleaning up entity store resources for namespace "${this.namespace}"`
    );
  }

  public async getStatus(withComponents: boolean = false): Promise<GetStatusResult> {
    try {
      const [
        engines,
        { historySnapshot, logsExtraction: logsExtractionConfig, excludedUserNames },
        globalOverrides,
        dualProcessEnabled,
      ] = await Promise.all([
        this.engineDescriptorClient.getAll(),
        this.globalStateClient.findOrThrow(),
        this.globalStateClient.findLogExtractionOverrides(),
        this.isDualProcessEnabled(),
      ]);

      const status = this.calculateEntityStoreStatus(engines);
      // Report the config each running process resolves: priority and non-priority for
      // dual-process types, single for the rest.
      const isDualProcess = (type: EntityType) =>
        dualProcessEnabled && hasPriorityExtractionGate(type);
      const logsExtractionConfigByType = Object.fromEntries(
        engines.map((engine) => [
          engine.type,
          getMergedConfig(
            engine.type,
            globalOverrides,
            engine.logExtractionConfig,
            isDualProcess(engine.type) ? EXTRACTION_MODE.priority : EXTRACTION_MODE.single
          ),
        ])
      ) as Partial<Record<EntityType, LogExtractionConfig>>;
      const nonPriorityLogsExtractionConfigByType = Object.fromEntries(
        engines
          .filter(({ type }) => isDualProcess(type))
          .map((engine) => [
            engine.type,
            getMergedConfig(
              engine.type,
              globalOverrides,
              engine.logExtractionConfig,
              EXTRACTION_MODE.nonPriority,
              engine.nonPriorityLogExtractionConfig
            ),
          ])
      ) as Partial<Record<EntityType, LogExtractionConfig>>;

      if (withComponents) {
        const enginesWithComponents = await Promise.all(
          engines.map((engine) => this.getEngineWithComponents(engine))
        );
        return {
          status,
          engines: enginesWithComponents,
          historySnapshot,
          logsExtractionConfig,
          logsExtractionConfigByType,
          nonPriorityLogsExtractionConfigByType,
          excludedUserNames,
        };
      }

      return {
        status,
        engines,
        historySnapshot,
        logsExtractionConfig,
        logsExtractionConfigByType,
        nonPriorityLogsExtractionConfigByType,
        excludedUserNames,
      };
    } catch (error) {
      if (SavedObjectsErrorHelpers.isNotFoundError(error as Error)) {
        return { status: ENTITY_STORE_STATUS.NOT_INSTALLED, engines: [] };
      }

      this.logger.error('Error getting status', { error });
      throw error;
    }
  }

  /** Log extraction config in effect for one entity type. */
  public async getLogExtractionConfig(
    type: EntityType,
    extractionMode: ExtractionMode = EXTRACTION_MODE.single
  ): Promise<LogExtractionConfig> {
    const [globalOverrides, engine] = await Promise.all([
      this.globalStateClient.findLogExtractionOverrides(),
      this.engineDescriptorClient.findOrThrow(type),
    ]);
    return getMergedConfig(
      type,
      globalOverrides,
      engine.logExtractionConfig,
      extractionMode,
      extractionMode === EXTRACTION_MODE.nonPriority
        ? engine.nonPriorityLogExtractionConfig
        : undefined
    );
  }

  /** Extra source index patterns the installed engines are configured to extract from. */
  public async getStoredAdditionalIndexPatterns(): Promise<string[]> {
    const engines = await this.engineDescriptorClient.getAll();
    const configs = await Promise.all(engines.map(({ type }) => this.getLogExtractionConfig(type)));
    return [...new Set(configs.flatMap(({ additionalIndexPatterns }) => additionalIndexPatterns))];
  }

  private async initEntity(request: KibanaRequest, type: EntityType): Promise<boolean> {
    const installed = await this.install(type);
    if (installed) {
      await this.startEngine(request, type);
    }
    this.analytics.reportEvent(ENTITY_STORE_INITIALIZATION_EVENT, {
      entityType: type,
      namespace: this.namespace,
    });
    return installed;
  }

  public async getPrivileges(
    request: KibanaRequest,
    additionalIndexPatterns: string[] = []
  ): Promise<CheckPrivilegesResponse> {
    const checkPrivileges = this.security.authz.checkPrivilegesDynamicallyWithRequest(request);

    const sourceIndexPatterns =
      await this.logsExtractionClient.getLocalIndexPatterns(additionalIndexPatterns);

    const kibanaPrivileges = this.security.authz.actions.savedObject.get(
      EngineDescriptorTypeName,
      'create'
    );

    // Install creates the concrete `.entities.v2.*` latest index (+ alias) and the
    // updates/metadata data streams as the requesting user, so each needs `read` + `manage`.
    // The updates data stream is also an extraction source (`view_index_metadata`), so we
    // merge privileges into one map. Patterns starting with `-` are stripped: `_has_privileges`
    // treats them as literal index names, not exclusions.
    const buildIndexPrivileges = (targets: string[]): Record<string, string[]> => {
      const index: Record<string, string[]> = {};
      const unionPrivileges = (name: string, privileges: string[]) => {
        index[name] = Array.from(new Set([...(index[name] ?? []), ...privileges]));
      };

      targets.forEach((name) => unionPrivileges(name, ENTITY_STORE_TARGET_INDICES_PRIVILEGES));

      sourceIndexPatterns
        .filter((idx) => !idx.startsWith('-'))
        .forEach((idx) => unionPrivileges(idx, ENTITY_STORE_SOURCE_INDICES_PRIVILEGES));

      return index;
    };

    const neutralTargets = [
      getEntitiesAlias(ENTITY_LATEST, this.namespace),
      getLatestEntityIndexPattern(this.namespace),
      getUpdatesEntitiesDataStreamName(this.namespace),
      getMetadataEntitiesDataStreamName(this.namespace),
    ];

    // Custom / predefined roles written against the pre-platform `security_*` names must
    // still be able to enable/install while migration + role updates land. `_has_privileges`
    // is AND across names, so check neutral and legacy as separate OR'd requests.
    const legacyTargets = [
      getEntitiesAlias(ENTITY_LATEST, this.namespace),
      getLegacySecurityLatestEntityIndexPattern(this.namespace),
      getLegacySecurityEntityIndexPattern({
        schemaVersion: ENTITY_SCHEMA_VERSION_V2,
        dataset: ENTITY_UPDATES,
        namespace: this.namespace,
      }),
      getLegacySecurityEntityIndexPattern({
        schemaVersion: ENTITY_SCHEMA_VERSION_V2,
        dataset: ENTITY_METADATA,
        namespace: this.namespace,
      }),
    ];

    const kibana = [kibanaPrivileges];
    const cluster = ENTITY_STORE_CLUSTER_PRIVILEGES;

    const neutralPrivileges = await checkPrivileges({
      kibana,
      elasticsearch: {
        cluster,
        index: buildIndexPrivileges(neutralTargets),
      },
    });
    if (neutralPrivileges.hasAllRequested) {
      return neutralPrivileges;
    }

    const legacyPrivileges = await checkPrivileges({
      kibana,
      elasticsearch: {
        cluster,
        index: buildIndexPrivileges(legacyTargets),
      },
    });
    if (legacyPrivileges.hasAllRequested) {
      return legacyPrivileges;
    }

    // Prefer the neutral result for UI detail when neither set is complete — that is the
    // target privilege model after migration.
    return neutralPrivileges;
  }

  public async install(type: EntityType): Promise<boolean> {
    try {
      const { engines } = await this.getStatus();
      if (engines.some((e) => e.type === type)) {
        return false;
      }

      this.logger.get(type).debug(`Installing assets for entity type: ${type}`);
      // Engine installation is per-type. Shared indices and data streams are created once
      // during `init()` before parallel engine initialization begins.
      await this.engineDescriptorClient.init(type);
      this.logger.debug(`Installed definition: ${type}`);

      return true;
    } catch (error) {
      this.logger.error(`Error installing assets for entity type ${type}`, { error });
      throw error;
    }
  }

  private async getEngineWithComponents(
    engine: EngineDescriptor
  ): Promise<EngineDescriptor & { components: EngineComponentStatus[] }> {
    const definition = getEntityDefinition(engine.type, this.namespace);
    const components = await this.getComponentsForEngine(engine.type, definition);
    return { ...engine, components };
  }

  private async getComponentsForEngine(
    type: EntityType,
    definition: ManagedEntityDefinition
  ): Promise<EngineComponentStatus[]> {
    const [
      entityDefinitionComponent,
      indexTemplateComponents,
      indexComponents,
      componentTemplateComponents,
      ilmPolicyComponents,
      taskComponents,
    ] = await Promise.all([
      this.getEntityDefinitionComponent(definition),
      this.getIndexTemplateComponents(),
      this.getIndexComponents(),
      this.getComponentTemplateComponents(definition),
      this.getIlmPolicyComponents(),
      this.getExtractEntityTaskComponents(type),
    ]);

    return [
      entityDefinitionComponent,
      ...indexTemplateComponents,
      ...indexComponents,
      ...componentTemplateComponents,
      ...ilmPolicyComponents,
      ...taskComponents,
    ];
  }

  private getEntityDefinitionComponent(definition: ManagedEntityDefinition): EngineComponentStatus {
    return {
      id: definition.id,
      installed: true,
      resource: 'entity_definition',
    };
  }

  // Component probes run as the internal user: the status must describe the cluster, not what the
  // requesting user is allowed to see (a 403 would otherwise read as "not installed").
  private async getIndexTemplateComponents(): Promise<EngineComponentStatus[]> {
    const resource = 'index_template';
    const latestId = getLatestIndexTemplateId(this.namespace);
    const latestExists = await this.existsOrFalseOnNotFound(
      this.internalEsClient.indices.getIndexTemplate({ name: latestId })
    );
    return [{ id: latestId, installed: latestExists, resource }];
  }

  private async getIndexComponents(): Promise<EngineComponentStatus[]> {
    const resource: EngineComponentResource = 'index';
    const latestIndex = getLatestEntitiesIndexName(this.namespace);
    const latestExists = await this.internalEsClient.indices.exists({ index: latestIndex });
    return [{ id: latestIndex, installed: latestExists, resource }];
  }

  private async getComponentTemplateComponents(
    definition: ManagedEntityDefinition
  ): Promise<EngineComponentStatus[]> {
    const resource: EngineComponentResource = 'component_template';
    const latestName = getComponentTemplateName(definition.type, this.namespace);
    const latestExists = await this.existsOrFalseOnNotFound(
      this.internalEsClient.cluster.getComponentTemplate({ name: latestName })
    );
    return [{ id: latestName, installed: latestExists, resource }];
  }

  private async getIlmPolicyComponents(): Promise<EngineComponentStatus[]> {
    if (this.isServerless) {
      return [];
    }
    const resource: EngineComponentResource = 'ilm_policy';
    const ilmPolicyNames: string[] = [];
    // TODO: add ilm policy names to ilmPolicyNames
    return Promise.all(
      ilmPolicyNames.map(async (name) => {
        const installed = await this.tryAsBoolean(this.esClient.ilm.getLifecycle({ name }));
        return { id: name, installed, resource };
      })
    );
  }

  /**
   * One component per extraction task. Dual-process types report the non-priority task in addition
   * to the shared one, so each process exposes its own runs and last error. The component id is the
   * task id, which already differs between the two.
   */
  private async getExtractEntityTaskComponents(type: EntityType): Promise<EngineComponentStatus[]> {
    const modes: ExtractionMode[] = (await this.isDualProcessType(type))
      ? [EXTRACTION_MODE.priority, EXTRACTION_MODE.nonPriority]
      : [EXTRACTION_MODE.single];

    return Promise.all(modes.map((extractionMode) => this.getTaskComponent(type, extractionMode)));
  }

  private async getTaskComponent(
    type: EntityType,
    extractionMode: ExtractionMode
  ): Promise<EngineComponentStatus> {
    const taskId = getExtractEntityTaskId(type, this.namespace, extractionMode);
    try {
      const task = await this.taskManager.get(taskId);
      return {
        id: taskId,
        installed: true,
        resource: 'task',
        status: task.state.status ?? null,
        runs: task.state.runs ?? 0,
        lastError: task.state.lastError ?? null,
      };
    } catch (e) {
      if (SavedObjectsErrorHelpers.isNotFoundError(e as Error)) {
        return {
          id: taskId,
          installed: false,
          resource: 'task',
        };
      }
      throw e;
    }
  }

  /**
   * Checks whether the two shared per-namespace assets exist (latest index, metadata data stream)
   * and reinstalls any that are missing. Returns true if anything was recreated, false if all
   * assets were already present.
   *
   * Safe to call from a running task — the underlying creates use `throwIfExists: false`.
   */
  public async reinstallSharedAssetsIfMissing(): Promise<boolean> {
    const latestIndex = getLatestEntitiesIndexName(this.namespace);
    const legacyLatestIndex = getLegacySecurityLatestEntitiesIndexName(this.namespace);
    const metadataDataStream = getMetadataEntitiesDataStreamName(this.namespace);
    const legacyMetadataDataStream = getLegacySecurityMetadataEntitiesDataStreamName(
      this.namespace
    );

    const dataStreamExists = async (name: string): Promise<boolean> =>
      this.esClient.indices
        .getDataStream({ name }, { ignore: [404] })
        .then((r) => (r?.data_streams?.length ?? 0) > 0);

    const [latestExists, metadataExists] = await Promise.all([
      this.esClient.indices
        .exists({ index: latestIndex })
        .then(
          async (exists) => exists || this.esClient.indices.exists({ index: legacyLatestIndex })
        ),
      dataStreamExists(metadataDataStream).then(
        async (exists) => exists || dataStreamExists(legacyMetadataDataStream)
      ),
    ]);

    if (latestExists && metadataExists) {
      return false;
    }

    const missing = [!latestExists && latestIndex, !metadataExists && metadataDataStream].filter(
      Boolean
    );
    this.logger.warn(
      `Recreating missing entity store assets in ${this.namespace}: ${missing.join(', ')}`
    );

    const allowLegacyMigration = await this.isLegacySecurityAssetsMigrationEnabled();
    await this.withLifecycleEvent(
      { action: LIFECYCLE_ACTION.assetsRepaired, trigger: 'system', reason: missing.join(', ') },
      () =>
        installSharedElasticsearchAssets({
          esClient: this.esClient,
          migrationEsClient: this.internalEsClient,
          logger: this.logger,
          namespace: this.namespace,
          allowLegacyMigration,
        })
    );
    return true;
  }

  private async existsOrFalseOnNotFound(promise: Promise<unknown>): Promise<boolean> {
    try {
      await promise;
      return true;
    } catch (error) {
      const { statusCode, meta } = error as { statusCode?: number; meta?: { statusCode?: number } };
      if ((meta?.statusCode ?? statusCode) === 404) {
        return false;
      }
      throw error;
    }
  }

  /**
   * Runs an async operation. Returns true if the promise resolves (no failure),
   * or false if it throws.
   */

  private async tryAsBoolean(promise: Promise<unknown>): Promise<boolean> {
    try {
      await promise;
      return true;
    } catch {
      return false;
    }
  }

  private calculateEntityStoreStatus(engines: EngineDescriptor[]): EntityStoreStatus {
    if (engines.length === 0) {
      return ENTITY_STORE_STATUS.NOT_INSTALLED;
    } else if (engines.some((engine) => engine.status === ENGINE_STATUS.ERROR)) {
      return ENTITY_STORE_STATUS.ERROR;
    } else if (engines.every((engine) => engine.status === ENGINE_STATUS.STOPPED)) {
      return ENTITY_STORE_STATUS.STOPPED;
    } else if (engines.some((engine) => engine.status === ENGINE_STATUS.INSTALLING)) {
      return ENTITY_STORE_STATUS.INSTALLING;
    }

    return ENTITY_STORE_STATUS.RUNNING;
  }
}
