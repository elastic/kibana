/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { TaskManagerStartContract, RunContext } from '@kbn/task-manager-plugin/server';
import type { CoreStart, ElasticsearchClient, KibanaRequest } from '@kbn/core/server';
import type { LicenseCheckState, LicenseType } from '@kbn/licensing-types';
import type { LicensingPluginStart } from '@kbn/licensing-plugin/server';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import {
  EntityMaintainerTaskStatus,
  EntityMaintainerTelemetryEventType,
  type EntityMaintainerRunFailure,
  type EntityMaintainerState,
  type EntityMaintainerStatus,
  type EntityMaintainerTaskMethod,
} from './types';
import { CRUDClient, type EntityUpdateClient } from '../../domain/crud';
import { ResolutionRulesClient } from '../../domain/resolution/rules';
import { EntityMetadataClient } from '../../domain/entity_metadata';
import { RelationshipsClient } from '../../domain/relationships';
import type { TelemetryReporter } from '../../telemetry/events';
import { ENTITY_MAINTAINER_EVENT } from '../../telemetry/events';
import { wrapTaskRun } from '../../telemetry/traces';
import {
  createMaintainerTelemetryClient,
  type InternalMaintainerTelemetryClient,
} from './maintainer_telemetry_client';
import { createWorkflowTriggerEmitter } from '../../workflow/create_workflow_trigger_emitter';
import {
  SYSTEM_EVENT_ACTION,
  SYSTEM_EVENT_REASON,
  SystemEventsWriter,
  type RunEventInput,
  type SystemEventTrigger,
} from '../../domain/system_events';

const ENTITY_MAINTAINER_LICENSE_CHECK_VALID = 'valid' as const satisfies LicenseCheckState;

export interface ExecuteMaintainerRunParams {
  setCustomTaskRunEventFields?: RunContext['setCustomTaskRunEventFields'];
  status: Partial<EntityMaintainerStatus>;
  request: KibanaRequest;
  taskId: string;
  executionUuid?: string;
  signal?: AbortSignal;
  namespace?: string;
  id: string;
  run: EntityMaintainerTaskMethod;
  setup?: EntityMaintainerTaskMethod;
  initialState: EntityMaintainerState;
  effectiveMinLicense: LicenseType;
  type: string;
  coreStart: CoreStart;
  licensing: LicensingPluginStart;
  workflowsExtensions: WorkflowsExtensionsServerPluginStart;
  analytics: TelemetryReporter;
  logger: Logger;
}

export async function canRunMaintainerWithLicense({
  id,
  minLicense,
  licensing,
  logger,
}: {
  id: string;
  minLicense: LicenseType;
  licensing: LicensingPluginStart;
  logger: Logger;
}): Promise<boolean> {
  const license = await licensing.getLicense();
  const checkResult = license.check('entityStore', minLicense);
  if (checkResult.state !== ENTITY_MAINTAINER_LICENSE_CHECK_VALID) {
    logger.debug(`Entity maintainer "${id}" skipped: insufficient or inactive license`);
    return false;
  }

  return true;
}

export function createMaintainerStatus({
  status,
  namespace,
  initialState,
}: {
  status: Partial<EntityMaintainerStatus>;
  namespace?: string;
  initialState: EntityMaintainerState;
}): EntityMaintainerStatus {
  const topLevelNamespace = typeof status?.namespace === 'string' ? status.namespace : undefined;
  const metadataNamespace =
    typeof status?.metadata?.namespace === 'string' ? status.metadata.namespace : undefined;
  const resolvedNamespace = namespace || topLevelNamespace || metadataNamespace;

  if (!resolvedNamespace) {
    throw new Error('Entity maintainer namespace is required');
  }

  return {
    metadata: {
      runs: status?.metadata?.runs || 0,
      lastSuccessTimestamp: status?.metadata?.lastSuccessTimestamp || null,
      lastErrorTimestamp: status?.metadata?.lastErrorTimestamp || null,
      namespace: resolvedNamespace,
    },
    state: status?.metadata?.runs ? (status.state ?? initialState) : initialState,
    taskStatus: status?.taskStatus ?? EntityMaintainerTaskStatus.STARTED,
  };
}

export async function executeMaintainerRun({
  status,
  request,
  taskId,
  executionUuid,
  signal,
  namespace,
  id,
  run,
  setup,
  initialState,
  effectiveMinLicense,
  type,
  coreStart,
  licensing,
  workflowsExtensions,
  analytics,
  logger,
  setCustomTaskRunEventFields,
}: ExecuteMaintainerRunParams): Promise<{ state: EntityMaintainerStatus } | null> {
  if (status.taskStatus === EntityMaintainerTaskStatus.STOPPED) {
    logger.debug(`Entity maintainer task is stopped, skipping run`);
    return null;
  }

  const hasValidLicense = await canRunMaintainerWithLicense({
    id,
    minLicense: effectiveMinLicense,
    licensing,
    logger,
  });
  if (!hasValidLicense) {
    return null;
  }

  const maintainerStatus = createMaintainerStatus({ status, namespace, initialState });
  const esClient = coreStart.elasticsearch.client.asScoped(request).asCurrentUser;
  const cpsEsClient = coreStart.elasticsearch.client.asScoped(request, {
    projectRouting: 'space',
  }).asCurrentUser;
  const soClient = coreStart.savedObjects.getScopedClient(request);
  const emitWorkflowTriggerEvent = createWorkflowTriggerEmitter({
    getWorkflowsClient: () => workflowsExtensions.getClient(request),
    logger,
    context: `entity maintainer "${id}"`,
  });
  const crudClient = new CRUDClient({
    logger,
    esClient,
    namespace: maintainerStatus.metadata.namespace,
    emitWorkflowTriggerEvent,
  });
  const entityMetadataClient = new EntityMetadataClient({
    logger,
    esClient: coreStart.elasticsearch.client.asInternalUser,
    namespace: maintainerStatus.metadata.namespace,
  });
  const relationshipsClient = new RelationshipsClient({
    logger,
    esClient,
    namespace: maintainerStatus.metadata.namespace,
  });
  const taskLogger = logger.get(taskId);
  const abortSignal = signal ?? new AbortController().signal;
  const telemetryClient = createMaintainerTelemetryClient({
    id,
    namespace: maintainerStatus.metadata.namespace,
    analytics,
  });

  return await wrapTaskRun({
    spanName: 'entityStore.task.entity_maintainer.run',
    namespace: maintainerStatus.metadata.namespace,
    attributes: {
      'entity_store.task.id': taskId,
      'entity_store.task.type': type,
      'entity_store.entity_maintainer.id': id,
    },
    run: () =>
      runEntityMaintainerTask({
        setCustomTaskRunEventFields,
        status: maintainerStatus,
        fakeRequest: request,
        logger: taskLogger,
        setup,
        run,
        signal: abortSignal,
        esClient,
        cpsEsClient,
        crudClient,
        resolutionRulesClient: new ResolutionRulesClient(
          soClient,
          maintainerStatus.metadata.namespace,
          taskLogger
        ),
        entityMetadataClient,
        relationshipsClient,
        id,
        analytics,
        telemetryClient,
        systemEventsWriter: new SystemEventsWriter({
          esClient: coreStart.elasticsearch.client.asInternalUser,
          logger: taskLogger,
          namespace: maintainerStatus.metadata.namespace,
        }),
        taskType: type,
        executionUuid,
      }),
  });
}

export async function persistMaintainerState({
  taskManager,
  taskId,
  state,
  request,
}: {
  taskManager: TaskManagerStartContract;
  taskId: string;
  state: EntityMaintainerStatus;
  request: KibanaRequest;
}): Promise<void> {
  await taskManager.bulkUpdateState([taskId], () => state, { request });
}

export async function runEntityMaintainerTask({
  setCustomTaskRunEventFields,
  status,
  fakeRequest,
  logger,
  setup,
  run,
  signal,
  esClient,
  cpsEsClient,
  crudClient,
  resolutionRulesClient,
  entityMetadataClient,
  relationshipsClient,
  id,
  analytics,
  telemetryClient,
  systemEventsWriter,
  trigger = 'task',
  taskType,
  executionUuid,
}: {
  setCustomTaskRunEventFields?: RunContext['setCustomTaskRunEventFields'];
  status: EntityMaintainerStatus;
  fakeRequest: KibanaRequest;
  logger: Logger;
  setup?: EntityMaintainerTaskMethod;
  run: EntityMaintainerTaskMethod;
  signal: AbortSignal;
  esClient: ElasticsearchClient;
  cpsEsClient: ElasticsearchClient;
  crudClient: EntityUpdateClient;
  resolutionRulesClient: ResolutionRulesClient;
  entityMetadataClient: EntityMetadataClient;
  relationshipsClient: RelationshipsClient;
  id: string;
  analytics: TelemetryReporter;
  telemetryClient: InternalMaintainerTelemetryClient;
  systemEventsWriter?: SystemEventsWriter;
  trigger?: SystemEventTrigger;
  taskType?: string;
  executionUuid?: string;
}): Promise<{ state: EntityMaintainerStatus }> {
  const namespace = status.metadata.namespace;
  let aborted = false;
  let caughtError: unknown;
  // Held in an object because it is written from the callback, which TypeScript cannot follow.
  const reported: { failure?: EntityMaintainerRunFailure } = {};
  const reportRunFailure = (failure: EntityMaintainerRunFailure) => {
    reported.failure = failure;
  };
  const runStartedAt = Date.now();
  // A reported failure describes one run only, so a previous run's must never carry over.
  delete status.metadata.lastRunFailure;

  const onAbort = () => {
    aborted = true;
    logger.debug(`Abort signal received, stopping Entity Maintainer`);
    analytics.reportEvent(ENTITY_MAINTAINER_EVENT, {
      id,
      namespace,
      type: EntityMaintainerTelemetryEventType.ABORT,
    });
  };
  try {
    signal.addEventListener('abort', onAbort);
    const isFirstRun = status.metadata.runs === 0;
    if (isFirstRun && setup) {
      logger.debug(`First run, executing setup`);
      status.state = await setup({
        reportRunFailure,
        status: { ...status },
        signal,
        logger,
        fakeRequest,
        esClient,
        cpsEsClient,
        crudClient,
        resolutionRulesClient,
        entityMetadataClient,
        relationshipsClient,
        telemetry: telemetryClient,
      });
      analytics.reportEvent(ENTITY_MAINTAINER_EVENT, {
        id,
        namespace,
        type: EntityMaintainerTelemetryEventType.SETUP,
      });
    }
    logger.debug(`Executing run`);
    status.state = await run({
      setCustomTaskRunEventFields,
      reportRunFailure,
      status: { ...status },
      signal,
      logger,
      fakeRequest,
      esClient,
      cpsEsClient,
      crudClient,
      resolutionRulesClient,
      entityMetadataClient,
      relationshipsClient,
      telemetry: telemetryClient,
    });
    analytics.reportEvent(ENTITY_MAINTAINER_EVENT, {
      id,
      namespace,
      type: EntityMaintainerTelemetryEventType.RUN,
    });
    const finishedAt = new Date().toISOString();
    const { failure } = reported;
    if (failure?.kind !== 'total') {
      status.metadata.lastSuccessTimestamp = finishedAt;
    }
    if (failure) {
      status.metadata.lastErrorTimestamp = finishedAt;
      status.metadata.lastRunFailure = { kind: failure.kind, failures: failure.failures ?? [] };
    }
  } catch (err) {
    caughtError = err;
    status.metadata.lastErrorTimestamp = new Date().toISOString();
    logger.debug(`Run failed - ${(err as Error)?.message}`);
    analytics.reportEvent(ENTITY_MAINTAINER_EVENT, {
      id,
      namespace,
      type: EntityMaintainerTelemetryEventType.ERROR,
      errorMessage: (err as Error)?.message?.substring(0, 500), // limit error message length to prevent excessively long strings in telemetry
    });
  } finally {
    status.metadata.runs++;
    signal.removeEventListener('abort', onAbort);
    try {
      telemetryClient.flush({
        durationMs: Date.now() - runStartedAt,
        aborted,
        errorClass:
          caughtError instanceof Error
            ? caughtError.constructor.name
            : caughtError != null
              ? 'Error'
              : undefined,
        errorMessage: caughtError instanceof Error ? caughtError.message : undefined,
      });
    } catch (flushErr) {
      logger.error(
        `Failed to flush maintainer telemetry: ${(flushErr as Error)?.message ?? 'unknown'}`
      );
    }
  }

  let runResult: Pick<RunEventInput, 'outcome' | 'reason' | 'error'> = { outcome: 'success' };
  if (caughtError !== undefined) {
    runResult = {
      outcome: 'failure',
      reason: aborted ? SYSTEM_EVENT_REASON.aborted : undefined,
      error: caughtError,
    };
  } else if (reported.failure) {
    const { kind, failures, message } = reported.failure;
    const summary =
      message ?? (kind === 'partial' ? 'Run finished with partial failures' : 'Run failed');
    runResult = {
      outcome: 'failure',
      reason: kind === 'partial' ? SYSTEM_EVENT_REASON.partial : undefined,
      error: new Error(failures?.length ? `${summary}: ${failures.join(', ')}` : summary),
    };
  }

  await systemEventsWriter?.writeRun({
    action: SYSTEM_EVENT_ACTION.maintainer,
    startedAt: runStartedAt,
    trigger,
    taskType,
    executionUuid,
    maintainerId: id,
    ...runResult,
  });

  return {
    state: status,
  };
}
