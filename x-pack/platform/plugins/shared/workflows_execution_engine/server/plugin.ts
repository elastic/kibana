/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import Boom from '@hapi/boom';
import omit from 'lodash/omit';
import once from 'lodash/once';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Subscription } from 'rxjs';
import { schema } from '@kbn/config-schema';
import type {
  CoreSetup,
  CoreStart,
  KibanaRequest,
  Logger,
  Plugin,
  PluginInitializerContext,
} from '@kbn/core/server';
import { LockManagerService } from '@kbn/lock-manager';
import type {
  ExecutionCredentialClientContract,
  TaskRegisterDefinition,
} from '@kbn/task-manager-plugin/server';
import { TaskPriority, throwUnrecoverableError } from '@kbn/task-manager-plugin/server';
import {
  asServiceAccountIdentity,
  computeRetryDelayMs,
  ExecutionStatus,
  getRunAsServiceAccountId,
  isTerminalStatus,
  isWorkflowStepTriggered,
  toWorkflowExecutionEngineModel,
  WorkflowRepository,
} from '@kbn/workflows';
import type {
  BulkScheduleWorkflowResult,
  EsWorkflowExecution,
  WorkflowEffectiveIdentity,
  WorkflowExecutionEngineModel,
  WorkflowSettings,
} from '@kbn/workflows';
import { WorkflowDisabledError } from '@kbn/workflows/common/errors';
import {
  getConcurrencyGroupWriteRefresh,
  setConcurrencyGroupLock,
} from './concurrency/concurrency_group_lock';
import { ConcurrencyManager } from './concurrency/concurrency_manager';
import {
  drainQueuedConcurrencyGroups,
  maybeDrainConcurrencyQueueBeforeEnqueue,
} from './concurrency/concurrency_queue_drainer';
import { handleConcurrencyBlockedExecution } from './concurrency/maybe_schedule_dormant_queued_run';
import type { WorkflowsExecutionEngineConfig } from './config';
import {
  cancelWorkflow,
  checkAndSkipIfExistingScheduledExecution,
  resumeWorkflow,
  runWorkflow,
} from './execution_functions';
import { completeStartFailureCleanup } from './execution_functions/complete_start_failure_cleanup';
import { finalizeWorkflowStartFailure } from './execution_functions/finalize_workflow_start_failure';
import { handlePostExecutionLoop } from './execution_functions/handle_post_execution_loop';
import { resumeWaitingWorkflowExecution } from './execution_functions/resume_waiting_workflow_execution';
import { isExecutionStorageSource, WORKFLOWS_EXECUTION_STORAGE_SOURCE_FLAG } from './feature_flags';
import type { ExecutionStarter } from './lib/build_workflow_execution_document';
import {
  buildWorkflowExecutionDocument,
  toUserStarter,
} from './lib/build_workflow_execution_document';
import { checkLicense } from './lib/check_license';
import { ensureWorkflowsDataStreamsRolledOver } from './lib/data_streams/ensure_data_streams_rolled_over';
import { ensureBoundExecutionAdmitted } from './lib/ensure_bound_execution_admitted';
import {
  MISSING_EXECUTION_IDENTITY_MESSAGE,
  UNKNOWN_EXECUTION_IDENTITY,
} from './lib/execution_identity';
import type { ResolvedExecutionIdentity } from './lib/get_user';
import { getAuthenticatedUser } from './lib/get_user';
import { getWorkflowExecutionName } from './lib/get_workflow_execution_name';
import {
  checkWorkflowAccess,
  getUserModeStarterProfileId,
  resolveWorkflowAccess,
} from './lib/has_workflow_access';
import { logWorkflowTaskFailure } from './lib/log_workflow_task_failure';
import { isInitiatorWorkflow } from './lib/resolve_initiator_request';
import {
  forEachCredentialGroup,
  isOwnerWorkflow,
  type StoredWorkflow,
  withBulkOwnerRequests,
} from './lib/resolve_owner_request';
import { assertOwnerCanResume } from './lib/resolve_resume_request';
import type { RunRequests } from './lib/resolve_run_request';
import {
  assertLatestSavedDefinition,
  shouldResolveOwnerRun,
  validateOwnerAdmission,
  withRunRequest,
} from './lib/resolve_run_request';
import {
  matchesScheduledWorkflow,
  type ScheduledTaskParams,
  withScheduledRun,
} from './lib/resolve_scheduled_run';
import {
  bulkScheduleRunTasksOrMarkFailed,
  scheduleRunTaskOrMarkFailed,
} from './lib/schedule_workflow_run_task';
import {
  failExecutionMissingIdentity,
  markScheduledExecutionFailedAfterTaskError,
  resolveExhaustedWorkflowRunTask,
  resolveInterruptedWorkflowResumeTask,
  resolveInterruptedWorkflowRunTask,
} from './lib/task_recovery';
import { WorkflowExecutionTelemetryClient } from './lib/telemetry/workflow_execution_telemetry_client';
import { getTriggerQuotaUsage, TriggerQuotaAdmission } from './lib/trigger_quotas';
import { assertRunAsSupported, getUnsupportedRunAsError } from './lib/unsupported_run_as_mode';
import { validateWorkflowInputs } from './lib/validate_workflow_inputs';
import { isWorkflowIdentityTaskError } from './lib/workflow_identity_task_error';
import {
  getExecutionForTaskRunEvent,
  mapExecutionStatusToOutcome,
  mapInterruptCompleteReasonToOutcome,
  stampWorkflowTaskRunEventFields,
} from './lib/workflow_task_run_event_fields';
import { WorkflowsMeteringService } from './metering/metering_service';
import {
  refuseDelegatedIdentityWorkflow,
  refuseStandaloneDelegatedIdentityRun,
} from './refuse_standalone_delegated_identity';
import {
  createDataClientBundle,
  type DeferredDataClientBundle,
} from './repositories/data_access_layer';
import { LogsRepository } from './repositories/logs_repository';
import { initializeLogsRepositoryDataStream } from './repositories/logs_repository/data_stream';
import { hasStaleResumeInput } from './repositories/resume_context_revert';
import { StepExecutionRepository } from './repositories/step_execution_repository';
import { WorkflowExecutionRepository } from './repositories/workflow_execution_repository';
import {
  ensureInheritedBindingCurrent,
  ensureWorkflowCallerAvailable,
  getExecutionTaskRunAs,
  getServiceAccountCallerTaskRunAs,
  getWorkflowOriginalRequest,
  getWorkflowTaskRunAs,
  isPermanentMintFailure,
  resolveInheritedWorkflowIdentity,
  withWorkflowBindingRequest,
  WORKFLOW_SERVICE_ACCOUNT_TYPE,
} from './service_account_execution';
import { resolveWorkflowWorkloads } from './service_account_workload_resolver';
import { publishFinishedWorkflowExecution } from './topics/publish_finished_workflow_execution';
import { setWorkflowExecutionFinishedPublisher } from './topics/publish_workflow_execution_finished';
import { workflowExecutionFinishedTopic } from './topics/workflow_execution_finished';
import { initializeTriggerEventsDataStream, TriggerEventHandler } from './trigger_events';
import { initializeTriggerEventsClient } from './trigger_events/event_logs';
import { searchTriggerEventLog as querySearchTriggerEventLog } from './trigger_events/event_logs/trigger_event_log_query';
import type {
  CancelAllActiveWorkflowExecutions,
  CancelWorkflowExecution,
  ExecuteWorkflow,
  ExecuteWorkflowAsServiceAccount,
  ExecuteWorkflowResponse,
  ExecuteWorkflowStep,
  InternalResumeWorkflowExecution,
  ResumeWorkflowExecution,
  ScheduleWorkflow,
  TriggerEventsContract,
  WorkflowsExecutionEnginePluginSetup,
  WorkflowsExecutionEnginePluginSetupDeps,
  WorkflowsExecutionEnginePluginStart,
  WorkflowsExecutionEnginePluginStartDeps,
} from './types';
import { getUiamKeyCreator } from './uiam_key_creator';
import { generateExecutionTaskScope } from './utils';
import {
  buildWorkflowRenderContext,
  type WorkflowExecutionForInputRendering,
} from './workflow_context_manager/build_workflow_context';
import type { ContextDependencies } from './workflow_context_manager/types';
import { WorkflowLogsQueryService } from './workflow_event_logger';
import type {
  ResumeWorkflowExecutionParams,
  StartWorkflowExecutionParams,
} from './workflow_task_manager/types';
import {
  WORKFLOW_RESUME_TASK_TYPE,
  WORKFLOW_RUN_TASK_TYPE,
  WORKFLOW_SCHEDULED_TASK_TYPE,
} from './workflow_task_manager/types';
import {
  getTaskPriority,
  getWorkflowImmediateResumeTaskId,
  getWorkflowWakeTaskId,
  isFastResume,
  WORKFLOW_PARKED_RUNNER_DELAY_MS,
  WORKFLOW_WAKE_POLL_INTERVAL_MS,
  WorkflowTaskManager,
} from './workflow_task_manager/workflow_task_manager';
import {
  createWorkflowTaskAbortController,
  throwIfWorkflowTaskAborted,
  WorkflowTaskManagerAbortError,
} from './workflow_task_shutdown';

/**
 * Max Task Manager attempts for `workflow:run`.
 * - Attempt 1: normal `runWorkflow` execution.
 * - Attempts > 1: `resolveInterruptedWorkflowRunTask` runs first; when it marks the execution FAILED
 *   (interrupt recovery) the runner returns without re-executing user logic - so attempt 2 is not a
 *   second full workflow run in that case.
 * - A third attempt mainly covers transient failures persisting that recovery (e.g. ES unavailable)
 *   or a thrown error on attempt 1 where attempt 2 still runs recovery then `runWorkflow` again;
 *   it is not meant as extra user workflow retries after successful interrupt recovery.
 */
const WORKFLOW_RUN_TASK_MAX_ATTEMPTS = 3;

/**
 * Max Task Manager attempts for `workflow:resume`.
 * Same numeric budget as run but semantics differ: each attempt can run `resumeWorkflow` user logic
 * until interrupt recovery short-circuits or the last attempt applies `resolveExhaustedWorkflowRunTask`
 * after a handler failure - so extra attempts also cover resume work that runs and may throw.
 */
const WORKFLOW_RESUME_TASK_MAX_ATTEMPTS = 3;

const WORKFLOW_SCHEDULED_TASK_MAX_ATTEMPTS = 3;

/**
 * Defer transient identity failures so the runner does not treat them as interruptions.
 * Verification retries use jitter to spread load during recovery.
 */
const WORKFLOW_IDENTITY_RETRY_LIMIT = 3;
const WORKFLOW_IDENTITY_RETRY_DELAY_MS = 30_000;

const deferIdentityVerification = (
  workflowRunId: string,
  state: Record<string, unknown>,
  identityRetries: number,
  logger: Logger
) => {
  const delay = computeRetryDelayMs(
    { strategy: 'exponential', delay: '30s', jitter: true },
    identityRetries
  );
  const runAt = new Date(Date.now() + delay);
  logger.warn(
    `Deferring workflow execution ${workflowRunId} after a transient identity verification failure (retry ${identityRetries + 1}/${WORKFLOW_IDENTITY_RETRY_LIMIT}).`
  );
  return {
    runAt,
    state: {
      ...state,
      workflowIdentityRetries: identityRetries + 1,
      workflowIdentityRetryAt: runAt.getTime(),
    },
  };
};

/** Batch size for bulk cancel search_after paging (internal; not exposed on the public API). */
const BULK_CANCEL_PAGE_SIZE = 10;

/** Saved runs take the stored document's lifetime, including none, without mutating the caller model. */
const workflowWithStoredUid = (
  workflow: WorkflowExecutionEngineModel,
  storedWorkflowUid: string | undefined
): WorkflowExecutionEngineModel => {
  const withoutCallerUid = omit(workflow, 'workflowUid');
  return storedWorkflowUid
    ? { ...withoutCallerUid, workflowUid: storedWorkflowUid }
    : withoutCallerUid;
};

/**
 * A skipped run never takes a slot or a queue place, so only a bound one must be searchable.
 * Other runs that would wait for a refresh force one while the group is contended.
 */
const getAdmissionWriteRefresh = (
  { status, effectiveIdentity, spaceId, concurrencyGroupKey }: Partial<EsWorkflowExecution>,
  refresh: boolean | 'wait_for'
): boolean | 'wait_for' => {
  if (status === ExecutionStatus.SKIPPED && !effectiveIdentity) {
    return false;
  }
  return refresh === 'wait_for'
    ? getConcurrencyGroupWriteRefresh(spaceId ?? 'default', concurrencyGroupKey)
    : refresh;
};

type SetupDependencies = Pick<ContextDependencies, 'cloudSetup'>;

export class WorkflowsExecutionEnginePlugin implements Plugin<
  WorkflowsExecutionEnginePluginSetup,
  WorkflowsExecutionEnginePluginStart,
  WorkflowsExecutionEnginePluginSetupDeps,
  WorkflowsExecutionEnginePluginStartDeps
> {
  private readonly logger: Logger;
  private readonly config: WorkflowsExecutionEngineConfig;
  private concurrencyManager!: ConcurrencyManager;
  private setupDependencies?: SetupDependencies;
  private ownerCredentials?: ExecutionCredentialClientContract;
  private coreSetup?: CoreSetup<
    WorkflowsExecutionEnginePluginStartDeps,
    WorkflowsExecutionEnginePluginStart
  >;
  private meteringService?: WorkflowsMeteringService;
  // Task Manager mints a runAs task's request from the workload alone; this names the execution
  // the request is minted for, for the service account audit events.
  private readonly runAsExecutionId = new AsyncLocalStorage<string>();
  private readonly triggerQuotas: TriggerQuotaAdmission;

  /** Set in start(); used by task runners to pass parent-resume into run/resume without exposing it on the public plugin contract. */
  private internalResumeWorkflowExecutionHandler?: InternalResumeWorkflowExecution;

  private dataClientBundle!: DeferredDataClientBundle;
  private storageSourceSubscription?: Subscription;

  private createScopedRepositories(): {
    workflowExecutionRepository: WorkflowExecutionRepository;
    stepExecutionRepository: StepExecutionRepository;
  } {
    const workflowExecutionsDataClient = this.dataClientBundle.createWorkflowDataClient();
    const stepExecutionsDataClient = this.dataClientBundle.createStepDataClient();
    return {
      workflowExecutionRepository: new WorkflowExecutionRepository(workflowExecutionsDataClient),
      stepExecutionRepository: new StepExecutionRepository(stepExecutionsDataClient),
    };
  }

  /**
   * Completes a claimed `workflow:run` / `workflow:resume` task that has no
   * Task Manager identity by finalizing the persisted execution and running
   * standard start-failure cleanup instead of leaving it pending.
   */
  private createMissingIdentityTaskRunner({
    core,
    workflowRunId,
    spaceId,
    taskAttempts,
    maxAttempts,
    signal,
    setCustomTaskRunEventFields,
  }: {
    core: CoreSetup<WorkflowsExecutionEnginePluginStartDeps, WorkflowsExecutionEnginePluginStart>;
    workflowRunId: string;
    spaceId: string;
    taskAttempts: number;
    maxAttempts: number;
    signal: AbortSignal;
    setCustomTaskRunEventFields: (fields: Record<string, unknown>) => void;
  }): { run: () => Promise<void>; cancel: () => Promise<void> } {
    const taskAbortController = createWorkflowTaskAbortController(signal);
    const abortSignal = taskAbortController.signal;
    return {
      run: async () => {
        try {
          throwIfWorkflowTaskAborted(abortSignal);
          const { workflowExecutionRepository, stepExecutionRepository } =
            this.createScopedRepositories();
          const finalizedExecution = await failExecutionMissingIdentity({
            workflowExecutionRepository,
            stepExecutionRepository,
            workflowRunId,
            spaceId,
            logger: this.logger,
            bestEffortStepCleanup: taskAttempts >= maxAttempts,
            signal: abortSignal,
          });
          throwIfWorkflowTaskAborted(abortSignal);
          const execution =
            finalizedExecution ??
            (await getExecutionForTaskRunEvent(
              workflowExecutionRepository,
              workflowRunId,
              spaceId,
              this.logger
            ));
          throwIfWorkflowTaskAborted(abortSignal);
          if (execution) {
            const [, pluginsStart] = await core.getStartServices();
            throwIfWorkflowTaskAborted(abortSignal);
            await completeStartFailureCleanup(execution, {
              workflowRunId,
              spaceId,
              logger: this.logger,
              workflowExecutionRepository,
              stepExecutionRepository,
              internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionHandler,
              workflowTaskManager: new WorkflowTaskManager(pluginsStart.taskManager),
              meteringService: this.meteringService,
              cloudSetup: this.setupDependencies?.cloudSetup,
              signal: abortSignal,
            });
          }
          if (abortSignal.aborted) {
            // Cleanup already completed; preserve cancelled telemetry without scheduling a redundant retry.
            stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
              workflow_execution_id: workflowRunId,
              space_id: spaceId,
              outcome: 'cancelled',
            });
            return;
          }
          const outcome = execution
            ? (mapExecutionStatusToOutcome(execution.status) ?? 'failed')
            : 'failed';
          stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
            workflow_execution_id: workflowRunId,
            workflow_id: execution?.workflowId,
            space_id: spaceId,
            outcome,
          });
        } catch (error) {
          if (abortSignal.aborted) {
            stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
              workflow_execution_id: workflowRunId,
              space_id: spaceId,
              outcome: 'cancelled',
            });
          }
          throw error;
        }
      },
      cancel: async () => {
        stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
          workflow_execution_id: workflowRunId,
          space_id: spaceId,
          outcome: 'cancelled',
        });
        taskAbortController.abort(new WorkflowTaskManagerAbortError());
      },
    };
  }

  /**
   * Lets a `workflow:run` / `workflow:resume` task run as the execution's service account binding.
   * Task Manager can't clone a service account's credential, so when one starts a bound execution
   * its tasks are scheduled with `runAs` and get a request minted for the binding when they run.
   */
  private withRunAsRequest(
    core: CoreSetup<WorkflowsExecutionEnginePluginStartDeps, WorkflowsExecutionEnginePluginStart>,
    definition: TaskRegisterDefinition
  ): TaskRegisterDefinition {
    const { createTaskRunner } = definition;
    return {
      ...definition,
      runAs: {
        workloadTypes: [WORKFLOW_SERVICE_ACCOUNT_TYPE],
        withScopedRequest: async (params, fn) => {
          const [coreStart] = await core.getStartServices();
          return coreStart.security.serviceAccounts.withScopedRequestForWorkload(
            { ...params, executionId: this.runAsExecutionId.getStore() },
            fn
          );
        },
      },
      createTaskRunner: (context) => {
        const { fakeRequest, runAs, taskInstance, setCustomTaskRunEventFields } = context;
        if (fakeRequest || !runAs) {
          return createTaskRunner(context);
        }
        const { workflowRunId, spaceId } = taskInstance.params as StartWorkflowExecutionParams;
        let taskRunner: ReturnType<typeof createTaskRunner> | undefined;
        return {
          run: async () => {
            const { workflowExecutionRepository, stepExecutionRepository } =
              this.createScopedRepositories();
            const execution = await workflowExecutionRepository.getWorkflowExecutionById(
              workflowRunId,
              spaceId
            );
            const failStart = async (
              failedExec: NonNullable<typeof execution>,
              type: string,
              message: string,
              logMessage: string
            ) => {
              const [, pluginsStart] = await core.getStartServices();
              const failedExecution = await finalizeWorkflowStartFailure({
                workflowRunId,
                spaceId,
                error: { type, message },
                workflowExecutionRepository,
                stepExecutionRepository,
                bestEffortStepCleanup:
                  definition.maxAttempts !== undefined &&
                  taskInstance.attempts >= definition.maxAttempts,
                logger: this.logger,
              });
              const current =
                failedExecution ??
                (await workflowExecutionRepository.getWorkflowExecutionById(
                  workflowRunId,
                  spaceId
                ));
              if (current) {
                await completeStartFailureCleanup(current, {
                  workflowRunId,
                  spaceId,
                  logger: this.logger,
                  workflowExecutionRepository,
                  stepExecutionRepository,
                  internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionHandler,
                  workflowTaskManager: new WorkflowTaskManager(pluginsStart.taskManager),
                  meteringService: this.meteringService,
                  cloudSetup: this.setupDependencies?.cloudSetup,
                });
              }
              const outcome = current && mapExecutionStatusToOutcome(current.status);
              if (outcome) {
                stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                  workflow_execution_id: workflowRunId,
                  workflow_id: failedExec.workflowId,
                  space_id: spaceId,
                  outcome,
                });
              }
              this.logger.warn(logMessage);
            };
            const unsupportedRunAsError = execution
              ? getUnsupportedRunAsError(
                  execution.workflowDefinition?.settings,
                  execution.effectiveIdentity
                )
              : undefined;
            if (execution && unsupportedRunAsError) {
              await failStart(
                execution,
                unsupportedRunAsError.type,
                unsupportedRunAsError.message,
                `Failed workflow execution ${workflowRunId}: ${unsupportedRunAsError.message}`
              );
              return;
            }
            const executionRunAs = execution ? getExecutionTaskRunAs(execution) : undefined;
            if (!execution || !executionRunAs) {
              taskRunner = createTaskRunner(context);
              return taskRunner.run();
            }
            // Claims that failed before a deferral, whose attempts Task Manager reset to 0 when it
            // rescheduled. The runner needs them to tell an interrupted run from one in progress.
            const deferredAttempts = Number(taskInstance.state?.workflowMintDeferredAttempts ?? 0);
            let minted = false;
            try {
              return await this.runAsExecutionId.run(execution.id, () =>
                runAs.withScopedRequest(
                  (request) => {
                    minted = true;
                    return withWorkflowBindingRequest(
                      request,
                      execution.id,
                      executionRunAs,
                      async () => {
                        taskRunner = createTaskRunner({
                          ...context,
                          fakeRequest: request,
                          taskInstance: {
                            ...taskInstance,
                            attempts: taskInstance.attempts + deferredAttempts,
                          },
                        });
                        return taskRunner.run();
                      }
                    );
                  },
                  { expectedServiceAccountId: executionRunAs.expectedServiceAccountId }
                )
              );
            } catch (error) {
              if (minted) {
                throw error;
              }
              const mintRetries = Number(taskInstance.state?.workflowMintRetries ?? 0);
              if (mintRetries < WORKFLOW_IDENTITY_RETRY_LIMIT && !isPermanentMintFailure(error)) {
                this.logger.warn(
                  `Retrying workflow execution ${workflowRunId} later: its service account request could not be minted: ${
                    error instanceof Error ? error.message : String(error)
                  }`
                );
                return {
                  runAt: new Date(Date.now() + WORKFLOW_IDENTITY_RETRY_DELAY_MS * 2 ** mintRetries),
                  state: {
                    ...taskInstance.state,
                    workflowMintRetries: mintRetries + 1,
                    workflowMintDeferredAttempts:
                      deferredAttempts + Math.max(0, taskInstance.attempts - 1),
                  },
                };
              }
              // Without a request the runner can't start, so fail the execution here rather than
              // leave it waiting for a task that can't mint either.
              const errorMessage = error instanceof Error ? error.message : String(error);
              await failStart(
                execution,
                'ServiceAccountExecutionError',
                errorMessage,
                `Failed workflow execution ${workflowRunId}: its service account request could not be minted: ${errorMessage}`
              );
            }
          },
          cancel: async () => {
            await taskRunner?.cancel?.();
          },
        };
      },
    };
  }

  constructor(initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
    this.triggerQuotas = new TriggerQuotaAdmission(this.logger);
    this.config = initializerContext.config.get<WorkflowsExecutionEngineConfig>();
  }

  public setup(
    core: CoreSetup<WorkflowsExecutionEnginePluginStartDeps, WorkflowsExecutionEnginePluginStart>,
    plugins: WorkflowsExecutionEnginePluginSetupDeps
  ) {
    this.logger.debug('Workflows execution engine setup');

    // Before any task can run. Publication does not depend on a consumer being enabled.
    core.pubsub.registerTopic(workflowExecutionFinishedTopic);

    // Register telemetry event schemas
    WorkflowExecutionTelemetryClient.setup(core.analytics);

    const logger = this.logger;
    const config = this.config;

    this.coreSetup = core;
    core.security.serviceAccounts.registerWorkloadType({
      type: WORKFLOW_SERVICE_ACCOUNT_TYPE,
      name: 'Workflow',
      resolveWorkloads: async (workloads, options) => {
        const [coreStart] = await core.getStartServices();
        return resolveWorkflowWorkloads(
          new WorkflowRepository({
            esClient: coreStart.elasticsearch.client.asInternalUser,
            logger,
          }),
          workloads,
          options
        );
      },
    });

    initializeLogsRepositoryDataStream(core.dataStreams);
    initializeTriggerEventsDataStream(core.dataStreams);

    this.dataClientBundle = createDataClientBundle({
      source: config.storage.source,
      dataRetention: config.storage.dataRetention,
      logger: this.logger,
    });
    void this.dataClientBundle.initSetup(core);

    const setupDependencies: SetupDependencies = { cloudSetup: plugins.cloud };
    this.setupDependencies = setupDependencies;

    // Initialize metering from the centralized Usage API plugin
    if (plugins.usageApi?.usageReporting) {
      this.meteringService = new WorkflowsMeteringService(
        plugins.usageApi?.usageReporting,
        this.logger.get('workflowsMetering')
      );
      this.logger.debug('Workflows metering service initialized');
    } else {
      this.logger.debug(
        'Workflows metering service not initialized: Usage API plugin is not available or not configured'
      );
    }

    plugins.taskManager.registerTaskDefinitions({
      [WORKFLOW_RUN_TASK_TYPE]: this.withRunAsRequest(core, {
        title: 'Run Workflow',
        description: 'Executes a workflow immediately',
        // Set high timeout for long-running workflows.
        // This is high value to allow long-running workflows.
        // The workflow timeout logic defined in workflow execution engine logic is the primary control.
        timeout: '365d',
        // Retries allow `resolveInterruptedWorkflowRunTask` to fail-fast abandoned executions after interrupt.
        maxAttempts: WORKFLOW_RUN_TASK_MAX_ATTEMPTS,
        createTaskRunner: ({ taskInstance, fakeRequest, signal, setCustomTaskRunEventFields }) => {
          const { workflowRunId, spaceId } = taskInstance.params as StartWorkflowExecutionParams;
          if (!fakeRequest) {
            return this.createMissingIdentityTaskRunner({
              core,
              workflowRunId,
              spaceId,
              taskAttempts: taskInstance.attempts,
              maxAttempts: WORKFLOW_RUN_TASK_MAX_ATTEMPTS,
              signal,
              setCustomTaskRunEventFields,
            });
          }
          const taskAbortController = createWorkflowTaskAbortController(signal);
          return {
            run: async () => {
              // Add queue delay metrics to APM trace for observability
              const now = Date.now();
              const scheduledAt = taskInstance.scheduledAt
                ? new Date(taskInstance.scheduledAt).getTime()
                : null;
              const queueDelayMs = scheduledAt ? now - scheduledAt : null;

              const { default: apm } = await import('elastic-apm-node');

              const currentTransaction = apm.currentTransaction;
              if (currentTransaction) {
                if (queueDelayMs !== null) {
                  currentTransaction.setLabel('queue_delay_ms', queueDelayMs);
                  currentTransaction.setLabel(
                    'queue_delay_seconds',
                    Math.round(queueDelayMs / 1000)
                  );
                }
                currentTransaction.setLabel('workflow_run_id', workflowRunId);
                currentTransaction.setLabel('space_id', spaceId);
              }

              const [coreStart, pluginsStart, workflowsExecutionEngine] =
                await core.getStartServices();
              await checkLicense(pluginsStart.licensing);

              const dependencies: ContextDependencies = {
                ...setupDependencies,
                coreStart,
                authz: pluginsStart.security?.authz,
                actions: pluginsStart.actions,
                taskManager: pluginsStart.taskManager,
                ownerCredentials: this.ownerCredentials,
                workflowsExtensions: pluginsStart.workflowsExtensions,
                secretsStart: pluginsStart.secrets,
                config,
              };

              const { workflowExecutionRepository, stepExecutionRepository } =
                this.createScopedRepositories();

              const interruptedOutcome = await resolveInterruptedWorkflowRunTask({
                workflowExecutionRepository,
                stepExecutionRepository,
                workflowRunId,
                spaceId,
                taskAttempts: taskInstance.attempts,
                logger,
              });

              if (interruptedOutcome.action === 'task_complete') {
                await handlePostExecutionLoop({
                  workflowRunId,
                  spaceId,
                  workflowExecutionRepository,
                  stepExecutionRepository,
                  internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionHandler,
                  workflowTaskManager: new WorkflowTaskManager(pluginsStart.taskManager),
                  meteringService: this.meteringService,
                  cloudSetup: setupDependencies.cloudSetup,
                  logger,
                });
                const outcome = mapInterruptCompleteReasonToOutcome(
                  interruptedOutcome.reason,
                  interruptedOutcome.execution
                );
                if (outcome) {
                  stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                    workflow_execution_id: workflowRunId,
                    workflow_id: interruptedOutcome.execution.workflowId,
                    space_id: spaceId,
                    outcome,
                  });
                }
                return;
              }

              try {
                const identityRetries = Number(taskInstance.state?.workflowIdentityRetries ?? 0);
                const runResult = await runWorkflow({
                  canDeferIdentityVerification: identityRetries < WORKFLOW_IDENTITY_RETRY_LIMIT,
                  workflowExecutionRepository,
                  stepExecutionRepository,
                  workflowRunId,
                  spaceId,
                  signal: taskAbortController.signal,
                  config,
                  logger,
                  fakeRequest,
                  dependencies,
                  workflowsExecutionEngine,
                  meteringService: this.meteringService,
                  internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionHandler,
                });

                // Prefer cancelled when TM aborted the claim so a later stamp does not
                // overwrite cancel's semantic outcome (shared last-write-wins buffer).
                if (taskAbortController.signal.aborted) {
                  stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                    workflow_execution_id: workflowRunId,
                    space_id: spaceId,
                    outcome: 'cancelled',
                  });
                  return;
                }

                if (runResult?.retryIdentityVerification) {
                  return deferIdentityVerification(
                    workflowRunId,
                    taskInstance.state,
                    identityRetries,
                    logger
                  );
                }

                const execution = await getExecutionForTaskRunEvent(
                  workflowExecutionRepository,
                  workflowRunId,
                  spaceId,
                  logger
                );

                if (runResult?.shouldDeleteTask) {
                  stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                    workflow_execution_id: workflowRunId,
                    workflow_id: execution?.workflowId,
                    space_id: spaceId,
                    outcome: 'queued_deleted',
                  });
                  return {
                    state: {},
                    shouldDeleteTask: true,
                  };
                }

                if (execution) {
                  const outcome = mapExecutionStatusToOutcome(execution.status);
                  if (outcome) {
                    stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                      workflow_execution_id: workflowRunId,
                      workflow_id: execution.workflowId,
                      space_id: spaceId,
                      outcome,
                    });
                  }
                }
              } catch (error) {
                const aborted = taskAbortController.signal.aborted;
                logWorkflowTaskFailure(logger, error, {
                  taskType: WORKFLOW_RUN_TASK_TYPE,
                  workflowRunId,
                  spaceId,
                  taskId: taskInstance.id,
                  attempt: taskInstance.attempts,
                  maxAttempts: WORKFLOW_RUN_TASK_MAX_ATTEMPTS,
                  aborted,
                });
                await resolveExhaustedWorkflowRunTask({
                  workflowExecutionRepository,
                  stepExecutionRepository,
                  workflowRunId,
                  spaceId,
                  taskAttempts: taskInstance.attempts,
                  maxAttempts: WORKFLOW_RUN_TASK_MAX_ATTEMPTS,
                  error,
                  logger,
                });
                if (aborted) {
                  stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                    workflow_execution_id: workflowRunId,
                    space_id: spaceId,
                    outcome: 'cancelled',
                  });
                  throw error;
                }
                const execution = await getExecutionForTaskRunEvent(
                  workflowExecutionRepository,
                  workflowRunId,
                  spaceId,
                  logger
                );
                const isExhausted = taskInstance.attempts >= WORKFLOW_RUN_TASK_MAX_ATTEMPTS;
                stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                  workflow_execution_id: workflowRunId,
                  workflow_id: execution?.workflowId,
                  space_id: spaceId,
                  outcome: isExhausted ? 'interrupted' : 'failed',
                });
                // The execution is already finalized FAILED and cleaned up; a retry could
                // only fail again or pollute metrics with 'Workflow execution not found'.
                if (isWorkflowIdentityTaskError(error)) {
                  throwUnrecoverableError(error);
                }
                throw error;
              }
            },
            cancel: async () => {
              // TM logs task-cancel before invoking this handler; this stamp feeds the
              // shared buffer for a subsequent task-run log if run() finishes after abort.
              stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                workflow_execution_id: workflowRunId,
                space_id: spaceId,
                outcome: 'cancelled',
              });
              taskAbortController.abort();
            },
          };
        },
      }),
    });
    plugins.taskManager.registerTaskDefinitions({
      [WORKFLOW_RESUME_TASK_TYPE]: this.withRunAsRequest(core, {
        paramsSchema: schema.object({
          workflowRunId: schema.string(),
          spaceId: schema.string(),
        }),
        title: 'Resume Workflow',
        description: 'Resumes a paused workflow',
        allowPriorityOverride: true,
        // Set high timeout for long-running workflows.
        // This is high value to allow long-running workflows.
        // The workflow timeout logic defined in workflow execution engine logic is the primary control.
        timeout: '365d',
        // Retries allow `resolveInterruptedWorkflowResumeTask` to fail-fast abandoned executions after interrupt.
        maxAttempts: WORKFLOW_RESUME_TASK_MAX_ATTEMPTS,
        createTaskRunner: ({ taskInstance, fakeRequest, signal, setCustomTaskRunEventFields }) => {
          const { workflowRunId, spaceId } = taskInstance.params as ResumeWorkflowExecutionParams;
          if (!fakeRequest) {
            return this.createMissingIdentityTaskRunner({
              core,
              workflowRunId,
              spaceId,
              taskAttempts: taskInstance.attempts,
              maxAttempts: WORKFLOW_RESUME_TASK_MAX_ATTEMPTS,
              signal,
              setCustomTaskRunEventFields,
            });
          }
          const taskAbortController = createWorkflowTaskAbortController(signal);
          return {
            run: async () => {
              // Add queue delay metrics to APM trace for observability
              const now = Date.now();
              const scheduledAt = taskInstance.scheduledAt
                ? new Date(taskInstance.scheduledAt).getTime()
                : null;
              const runAt = taskInstance.runAt ? new Date(taskInstance.runAt).getTime() : null;
              const queueDelayMs = scheduledAt ? now - scheduledAt : null;
              const resumeDelayMs = runAt ? now - runAt : null;

              const { default: apm } = await import('elastic-apm-node');
              const currentTransaction = apm.currentTransaction;
              if (currentTransaction) {
                if (queueDelayMs !== null) {
                  currentTransaction.setLabel('queue_delay_ms', queueDelayMs);
                  currentTransaction.setLabel(
                    'queue_delay_seconds',
                    Math.round(queueDelayMs / 1000)
                  );
                }
                if (resumeDelayMs !== null) {
                  currentTransaction.setLabel('resume_delay_ms', resumeDelayMs);
                }
                currentTransaction.setLabel('workflow_run_id', workflowRunId);
                currentTransaction.setLabel('space_id', spaceId);
              }

              const [coreStart, pluginsStart, workflowsExecutionEngine] =
                await core.getStartServices();
              await checkLicense(pluginsStart.licensing);

              const dependencies: ContextDependencies = {
                ...setupDependencies,
                coreStart,
                resolveUiamKeyCreator: (request) => getUiamKeyCreator(request, coreStart),
                authz: pluginsStart.security?.authz,
                actions: pluginsStart.actions,
                taskManager: pluginsStart.taskManager,
                ownerCredentials: this.ownerCredentials,
                workflowsExtensions: pluginsStart.workflowsExtensions,
                secretsStart: pluginsStart.secrets,
                config,
              };

              const { workflowExecutionRepository, stepExecutionRepository } =
                this.createScopedRepositories();

              if (taskInstance.id !== getWorkflowWakeTaskId(workflowRunId)) {
                await new WorkflowTaskManager(pluginsStart.taskManager).ensureWakeTask({
                  executionId: workflowRunId,
                  spaceId,
                  fakeRequest,
                  runAt: new Date(Date.now() + WORKFLOW_WAKE_POLL_INTERVAL_MS),
                });
              }

              if (taskInstance.id !== getWorkflowImmediateResumeTaskId(workflowRunId)) {
                const retainedWake = taskInstance.id === getWorkflowWakeTaskId(workflowRunId);
                let isUserInteractive = false;
                let requestImmediateClaim = false;
                if (retainedWake) {
                  const execution = await workflowExecutionRepository.getWorkflowExecutionById(
                    workflowRunId,
                    spaceId
                  );
                  if (!execution || isTerminalStatus(execution.status)) {
                    await new WorkflowTaskManager(pluginsStart.taskManager).removeTasksForExecution(
                      workflowRunId,
                      { exceptTaskId: taskInstance.id }
                    );
                    return;
                  }
                  if (!hasStaleResumeInput(workflowRunId, execution)) {
                    requestImmediateClaim = isFastResume(execution.context);
                    isUserInteractive =
                      requestImmediateClaim ||
                      (execution.context?.pendingInteractiveResume === true &&
                        execution.context?.resumeInput != null);
                  }
                }
                const workflowTaskManager = new WorkflowTaskManager(pluginsStart.taskManager);
                const accepted = await workflowTaskManager.tryRunImmediateResume({
                  executionId: workflowRunId,
                  spaceId,
                  fakeRequest,
                  isUserInteractive,
                  requestImmediateClaim,
                  // This task's identity is the one the execution's other tasks have.
                  runAs: getWorkflowTaskRunAs(fakeRequest),
                });
                // A request never loads workflow checkpoints or invokes steps. Busy
                // runners keep their claim; the retained wake task retries durably in TM.
                if (retainedWake) {
                  // Retention closes the ensure-vs-delete race, including approvals written mid-claim.
                  return {
                    runAt: new Date(
                      Date.now() + (accepted ? WORKFLOW_WAKE_POLL_INTERVAL_MS : 1000)
                    ),
                    state: {},
                    priority: getTaskPriority({ isUserInteractive }),
                  };
                }
                if (!accepted) {
                  // Re-arming this task would let terminal cleanup delete it mid-claim; cleanup skips the wake task.
                  await workflowTaskManager.handOffToWakeTask({
                    executionId: workflowRunId,
                    spaceId,
                    fakeRequest,
                    runAs: getWorkflowTaskRunAs(fakeRequest),
                  });
                }
                return;
              }

              const currentExecution = await workflowExecutionRepository.getWorkflowExecutionById(
                workflowRunId,
                spaceId
              );
              // The retained wake task can call runSoon before a verification deferral is due.
              const retryAtMs = taskInstance.state?.workflowIdentityRetryAt;
              if (
                typeof retryAtMs === 'number' &&
                retryAtMs > Date.now() &&
                currentExecution &&
                !currentExecution.cancelRequested &&
                !isTerminalStatus(currentExecution.status)
              ) {
                return { runAt: new Date(retryAtMs), state: taskInstance.state };
              }
              if (
                currentExecution?.status === ExecutionStatus.RUNNING &&
                !currentExecution.cancelRequested &&
                taskInstance.attempts === 1
              ) {
                // The initial run can still be executing (including short in-process
                // waits). Do not load its mutable checkpoint in a second runner.
                return { runAt: new Date(Date.now() + 1000), state: {} };
              }

              const interruptedOutcome = await resolveInterruptedWorkflowResumeTask({
                workflowExecutionRepository,
                stepExecutionRepository,
                workflowRunId,
                spaceId,
                taskAttempts: taskInstance.attempts,
                logger,
              });

              if (interruptedOutcome.action === 'task_complete') {
                await handlePostExecutionLoop({
                  workflowRunId,
                  spaceId,
                  workflowExecutionRepository,
                  stepExecutionRepository,
                  internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionHandler,
                  workflowTaskManager: new WorkflowTaskManager(pluginsStart.taskManager),
                  meteringService: this.meteringService,
                  cloudSetup: setupDependencies.cloudSetup,
                  logger,
                });
                const outcome = mapInterruptCompleteReasonToOutcome(
                  interruptedOutcome.reason,
                  interruptedOutcome.execution
                );
                if (outcome) {
                  stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                    workflow_execution_id: workflowRunId,
                    workflow_id: interruptedOutcome.execution.workflowId,
                    space_id: spaceId,
                    outcome,
                  });
                }
                return;
              }

              try {
                const identityRetries = Number(taskInstance.state?.workflowIdentityRetries ?? 0);
                const { retryAt, retryIdentityVerification } = await resumeWorkflow({
                  canDeferIdentityVerification: identityRetries < WORKFLOW_IDENTITY_RETRY_LIMIT,
                  workflowExecutionRepository,
                  stepExecutionRepository,
                  workflowRunId,
                  spaceId,
                  signal: taskAbortController.signal,
                  config,
                  logger,
                  fakeRequest,
                  dependencies,
                  workflowsExecutionEngine,
                  meteringService: this.meteringService,
                  internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionHandler,
                });

                if (taskAbortController.signal.aborted) {
                  stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                    workflow_execution_id: workflowRunId,
                    space_id: spaceId,
                    outcome: 'cancelled',
                  });
                  return;
                }

                if (retryIdentityVerification) {
                  return deferIdentityVerification(
                    workflowRunId,
                    taskInstance.state,
                    identityRetries,
                    logger
                  );
                }

                // A parked runner rests at Standard; interactive wake-ups raise it through runSoon.
                if (retryAt) return { runAt: retryAt, state: {}, priority: TaskPriority.Standard };
                const execution = await getExecutionForTaskRunEvent(
                  workflowExecutionRepository,
                  workflowRunId,
                  spaceId,
                  logger
                );
                if (execution) {
                  const outcome = mapExecutionStatusToOutcome(execution.status);
                  if (outcome) {
                    stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                      workflow_execution_id: workflowRunId,
                      workflow_id: execution.workflowId,
                      space_id: spaceId,
                      outcome,
                    });
                  }
                }
                if (execution && !isTerminalStatus(execution.status)) {
                  // Recreating the runner on the next wake-up would grant a new API key.
                  return {
                    runAt: new Date(Date.now() + WORKFLOW_PARKED_RUNNER_DELAY_MS),
                    state: {},
                    priority: TaskPriority.Standard,
                  };
                }
              } catch (error) {
                const aborted = taskAbortController.signal.aborted;
                logWorkflowTaskFailure(logger, error, {
                  taskType: WORKFLOW_RESUME_TASK_TYPE,
                  workflowRunId,
                  spaceId,
                  taskId: taskInstance.id,
                  attempt: taskInstance.attempts,
                  maxAttempts: WORKFLOW_RESUME_TASK_MAX_ATTEMPTS,
                  aborted,
                });
                await resolveExhaustedWorkflowRunTask({
                  workflowExecutionRepository,
                  stepExecutionRepository,
                  workflowRunId,
                  spaceId,
                  taskAttempts: taskInstance.attempts,
                  maxAttempts: WORKFLOW_RESUME_TASK_MAX_ATTEMPTS,
                  error,
                  logger,
                });
                if (aborted) {
                  stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                    workflow_execution_id: workflowRunId,
                    space_id: spaceId,
                    outcome: 'cancelled',
                  });
                  throw error;
                }
                const execution = await getExecutionForTaskRunEvent(
                  workflowExecutionRepository,
                  workflowRunId,
                  spaceId,
                  logger
                );
                const isExhausted = taskInstance.attempts >= WORKFLOW_RESUME_TASK_MAX_ATTEMPTS;
                stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                  workflow_execution_id: workflowRunId,
                  workflow_id: execution?.workflowId,
                  space_id: spaceId,
                  outcome: isExhausted ? 'interrupted' : 'failed',
                });
                // The execution is already finalized FAILED and cleaned up; a retry could
                // only fail again or pollute metrics with 'Workflow execution not found'.
                if (isWorkflowIdentityTaskError(error)) {
                  throwUnrecoverableError(error);
                }
                throw error;
              }
            },
            cancel: async () => {
              // TM logs task-cancel before invoking this handler; this stamp feeds the
              // shared buffer for a subsequent task-run log if run() finishes after abort.
              stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                workflow_execution_id: workflowRunId,
                space_id: spaceId,
                outcome: 'cancelled',
              });
              taskAbortController.abort();
            },
          };
        },
      }),
    });
    plugins.taskManager.registerTaskDefinitions({
      [WORKFLOW_SCHEDULED_TASK_TYPE]: {
        title: 'Scheduled Workflow Execution',
        description: 'Executes workflows on a scheduled basis',
        // Set high timeout for long-running workflows.
        // This is high value to allow long-running workflows.
        // The workflow timeout logic defined in workflow execution engine logic is the primary control.
        timeout: '365d',
        maxAttempts: WORKFLOW_SCHEDULED_TASK_MAX_ATTEMPTS,
        createTaskRunner: ({ taskInstance, fakeRequest, signal, setCustomTaskRunEventFields }) => {
          const params = taskInstance.params as ScheduledTaskParams;
          const { workflowId, spaceId } = params;
          const taskAbortController = createWorkflowTaskAbortController(signal);
          return {
            run: async () => {
              // Add queue delay metrics to APM trace for observability
              // This shows how long the task waited in the queue before execution
              const now = Date.now();
              const scheduledAt = taskInstance.scheduledAt
                ? new Date(taskInstance.scheduledAt).getTime()
                : null;
              const runAt = taskInstance.runAt ? new Date(taskInstance.runAt).getTime() : null;

              const queueDelayMs = scheduledAt ? now - scheduledAt : null;
              const scheduleDelayMs = runAt ? now - runAt : null;

              // Add labels to current APM transaction for queue visibility
              const { default: apm } = await import('elastic-apm-node');
              const currentTransaction = apm.currentTransaction;
              if (currentTransaction) {
                if (queueDelayMs !== null) {
                  currentTransaction.setLabel('queue_delay_ms', queueDelayMs);
                  currentTransaction.setLabel(
                    'queue_delay_seconds',
                    Math.round(queueDelayMs / 1000)
                  );
                }
                if (scheduleDelayMs !== null) {
                  currentTransaction.setLabel('schedule_delay_ms', scheduleDelayMs);
                }
                currentTransaction.setLabel('workflow_id', workflowId);
                currentTransaction.setLabel('space_id', spaceId);
              }

              logger.debug(
                `Workflow ${workflowId} queue metrics: queueDelayMs=${queueDelayMs}, scheduleDelayMs=${scheduleDelayMs}`
              );

              const [coreStart, pluginsStart] = await core.getStartServices();
              await checkLicense(pluginsStart.licensing);

              const dependencies: ContextDependencies = {
                ...setupDependencies,
                coreStart,
                authz: pluginsStart.security?.authz,
                actions: pluginsStart.actions,
                taskManager: pluginsStart.taskManager,
                ownerCredentials: this.ownerCredentials,
                workflowsExtensions: pluginsStart.workflowsExtensions,
                secretsStart: pluginsStart.secrets,
                config,
              };
              const esClient = coreStart.elasticsearch.client.asInternalUser;

              const workflowRepository = new WorkflowRepository({ esClient, logger });
              const { workflowExecutionRepository, stepExecutionRepository } =
                this.createScopedRepositories();

              let workflowExecutionId: string | undefined;
              try {
                const workflow = await workflowRepository.getWorkflow(workflowId, spaceId, {
                  includeGlobal: true,
                  signal: taskAbortController.signal,
                });
                throwIfWorkflowTaskAborted(taskAbortController.signal);
                if (!workflow) {
                  // Keep this as error for a while to ensure that such message appears only once per workflow
                  logger.error(
                    `Workflow ${workflowId} not found in space ${spaceId}; removing orphaned scheduled task`
                  );
                  stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                    workflow_id: workflowId,
                    space_id: spaceId,
                    outcome: 'queued_deleted',
                  });
                  return {
                    state: taskInstance.state,
                    shouldDeleteTask: true,
                  };
                }
                // Document `enabled` is the source of truth. Skip this tick instead of
                // shouldDeleteTask: TM delete is unversioned and uses the same deterministic
                // task id as re-enable, so deleting here can remove a just-rescheduled task.
                if (!workflow.enabled) {
                  logger.warn(
                    `Workflow ${workflowId} is disabled in space ${spaceId}; skipping leftover scheduled run`
                  );
                  stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                    workflow_id: workflowId,
                    space_id: spaceId,
                    outcome: 'skipped',
                  });
                  return {
                    state: taskInstance.state,
                  };
                }
                // A workflow whose triggers no longer include a scheduled one has nothing to run on
                // this schedule, for example after an upgrade by registered code dropped the trigger
                // and left the task behind.
                if (!workflow.definition?.triggers?.some(({ type }) => type === 'scheduled')) {
                  logger.warn(
                    `Skipping scheduled workflow ${workflowId}: it has no scheduled trigger anymore.`
                  );
                  stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                    workflow_id: workflowId,
                    space_id: spaceId,
                    outcome: 'skipped',
                  });
                  return {
                    state: taskInstance.state,
                  };
                }
                // Even a stale tick must record the invalid Initiator schedule, never run it.
                if (!isInitiatorWorkflow(workflow) && !matchesScheduledWorkflow(workflow, params)) {
                  logger.warn(
                    `Skipping scheduled workflow ${workflowId}: its schedule does not match the saved definition. Save the workflow again to refresh it.`
                  );
                  stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                    workflow_id: workflowId,
                    space_id: spaceId,
                    outcome: 'skipped',
                  });
                  return {
                    state: taskInstance.state,
                  };
                }
                return await withScheduledRun(
                  workflow,
                  spaceId,
                  dependencies,
                  fakeRequest,
                  {
                    signal: taskAbortController.signal,
                    onError: (error) =>
                      logger.warn(
                        `Owner verification for scheduled workflow ${workflowId} in space ${spaceId} failed: ${error.message}`
                      ),
                  },
                  async (admission) => {
                    if (admission.action === 'missing_request') {
                      logger.warn(
                        `Cannot execute scheduled workflow ${workflowId} in space ${spaceId}: ${MISSING_EXECUTION_IDENTITY_MESSAGE}`
                      );
                      stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                        workflow_id: workflowId,
                        space_id: spaceId,
                        outcome: 'failed',
                      });
                      return;
                    }
                    if (admission.action === 'access_removed') {
                      logger.warn(
                        `Skipping scheduled workflow ${workflow.id}: execution access was removed.`
                      );
                      return { state: taskInstance.state };
                    }
                    const {
                      starterRequest,
                      runRequest,
                      admittedProfileUid,
                      effectiveIdentity,
                      identityError,
                    } = admission;
                    logger.debug(`Running scheduled workflow task for workflow ${workflow.id}`);

                    // Overlap / recovery: always run so past-tick abandoned `pending` orphans are
                    // reaped even on the first attempt of a new schedule interval. An identity
                    // failure must be recorded as FAILED, not hidden by an overlapping execution.
                    const concurrency = workflow.definition?.settings?.concurrency;
                    const deferInFlightDuplicatesToConcurrency = Boolean(
                      concurrency?.key?.trim() && concurrency?.strategy
                    );
                    const workflowTaskManager = new WorkflowTaskManager(pluginsStart.taskManager);
                    const skipResult = await checkAndSkipIfExistingScheduledExecution(
                      workflow,
                      spaceId,
                      workflowExecutionRepository,
                      stepExecutionRepository,
                      taskInstance,
                      logger,
                      {
                        createSkippedForInFlightDuplicates:
                          !identityError && !deferInFlightDuplicatesToConcurrency,
                        effectiveIdentity:
                          effectiveIdentity?.type === 'user' ? effectiveIdentity : undefined,
                        getRunName: (execution) =>
                          this.getRunName(execution, coreStart, dependencies),
                        hasActiveTaskForExecution: (executionId) =>
                          workflowTaskManager.hasActiveTaskForExecution(executionId),
                      }
                    );
                    if (skipResult.skipped) {
                      stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                        workflow_execution_id: skipResult.workflowExecutionId,
                        workflow_id: workflowId,
                        space_id: spaceId,
                        outcome: 'skipped',
                      });
                      return;
                    }

                    // Check for RRule triggers and log details
                    const scheduledTriggers =
                      workflow.definition?.triggers?.filter(
                        (trigger) => trigger.type === 'scheduled'
                      ) || [];
                    const rruleTriggers = scheduledTriggers.filter(
                      (trigger) => trigger.type === 'scheduled' && 'rrule' in (trigger.with || {})
                    );

                    // Create workflow execution record
                    const workflowCreatedAt = new Date();
                    const executionContext = {
                      workflowRunId: `scheduled-${Date.now()}`,
                      spaceId,
                      inputs: {},
                      event: {
                        type: 'scheduled',
                        timestamp: new Date().toISOString(),
                        scheduledFor: new Date(taskInstance.runAt).toISOString(),
                        source: 'task-manager',
                      },
                      triggeredBy: 'scheduled',
                    };

                    let starter: ExecutionStarter | undefined = { type: 'schedule' };
                    if (starterRequest) {
                      const span = apm.startSpan(
                        'workflow get authenticated user',
                        'workflow',
                        'execution'
                      );
                      starter = toUserStarter(
                        await getAuthenticatedUser(
                          starterRequest,
                          coreStart.security,
                          coreStart.elasticsearch.client
                        )
                      );
                      span?.end();
                    }

                    const workflowExecution = buildWorkflowExecutionDocument({
                      workflow: toWorkflowExecutionEngineModel(workflow),
                      effectiveIdentity,
                      spaceId,
                      context: executionContext,
                      defaultTriggeredBy: 'scheduled',
                      starter,
                      admittedProfileUid,
                      now: workflowCreatedAt,
                      maxEventChainDepth: this.config.eventDriven.maxChainDepth,
                      getRunName: (execution) =>
                        this.getRunName(execution, coreStart, dependencies),
                      getConcurrencyGroupKey: (execution) =>
                        this.getConcurrencyGroupKey(
                          execution,
                          workflow.definition?.settings,
                          coreStart,
                          dependencies
                        ),
                    });

                    if (identityError) {
                      workflowExecution.status = ExecutionStatus.FAILED;
                      workflowExecution.error = identityError;
                      workflowExecution.finishedAt = new Date().toISOString();
                    }
                    workflowExecution.taskRunAt = taskInstance.runAt?.toISOString() ?? null;
                    if (this.config.collectQueueMetrics) {
                      workflowExecution.queueMetrics = {
                        scheduledAt: taskInstance.scheduledAt?.toString(),
                        runAt: taskInstance.runAt?.toString(),
                        startedAt: new Date(now).toISOString(),
                        queueDelayMs,
                        scheduleDelayMs,
                      };
                    }

                    const canProceed = await this.triggerQuotas.withExecutionAdmission(
                      workflowExecutionRepository,
                      workflowExecution,
                      async () => {
                        await maybeDrainConcurrencyQueueBeforeEnqueue({
                          workflowExecution,
                          workflowExecutionRepository,
                          workflowTaskManager,
                          logger,
                          failureLogLabel: 'Scheduled workflow concurrency queue drain failed',
                        });
                        await this.applyAdmissionOverflow(workflowExecution);

                        // Use refresh: 'wait_for' to ensure the execution is immediately searchable
                        // for deduplication checks by subsequent scheduled tasks
                        await workflowExecutionRepository.createWorkflowExecution(
                          workflowExecution,
                          {
                            refresh: getAdmissionWriteRefresh(workflowExecution, 'wait_for'),
                          }
                        );
                        await ensureBoundExecutionAdmitted(
                          workflowExecution,
                          workflowRepository,
                          workflowExecutionRepository
                        );
                        await publishFinishedWorkflowExecution(workflowExecution);
                        if (workflowExecution.status !== ExecutionStatus.PENDING) {
                          return false;
                        }
                        return this.checkConcurrencyIfNeeded(workflowExecution);
                      }
                    );
                    workflowExecutionId = workflowExecution.id;

                    if (!runRequest || workflowExecution.status === ExecutionStatus.FAILED) {
                      stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                        workflow_execution_id: workflowExecution.id,
                        workflow_id: workflowId,
                        space_id: spaceId,
                        outcome: 'failed',
                      });
                      return;
                    }

                    if (!canProceed) {
                      if (workflowExecution.id && workflowExecution.spaceId) {
                        await handleConcurrencyBlockedExecution({
                          workflowExecutionId: workflowExecution.id,
                          spaceId: workflowExecution.spaceId,
                          request: runRequest,
                          workflowExecutionRepository,
                          stepExecutionRepository,
                          workflowTaskManager,
                          internalResumeWorkflowExecution:
                            this.internalResumeWorkflowExecutionHandler,
                          logger,
                        });
                        const blockedExecution = await getExecutionForTaskRunEvent(
                          workflowExecutionRepository,
                          workflowExecution.id,
                          workflowExecution.spaceId,
                          logger
                        );
                        if (blockedExecution?.status === ExecutionStatus.SKIPPED) {
                          stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                            workflow_execution_id: workflowExecution.id,
                            workflow_id: workflowId,
                            space_id: spaceId,
                            outcome: 'skipped',
                          });
                        }
                        // QUEUED handoff is non-terminal for the workflow — do not stamp.
                      }
                      return;
                    }

                    if (!workflowExecution.id || !workflowExecution.spaceId) {
                      stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                        workflow_id: workflowId,
                        space_id: spaceId,
                        outcome: 'failed',
                      });
                      throw new Error('Workflow execution must have id and spaceId');
                    }

                    const [, , workflowsExecutionEngine] = await core.getStartServices();

                    // Create-then-fail: scheduled runs start inline (no bound workflow:run). If
                    // runWorkflow throws after create, terminalize the still-non-terminal doc so a
                    // pending cannot hold a concurrency slot until a later tick reaps it.
                    try {
                      await runWorkflow({
                        workflowRunId: workflowExecution.id,
                        spaceId: workflowExecution.spaceId,
                        signal: taskAbortController.signal,
                        logger,
                        config,
                        fakeRequest: runRequest,
                        dependencies,
                        workflowsExecutionEngine,
                        meteringService: this.meteringService,
                        internalResumeWorkflowExecution:
                          this.internalResumeWorkflowExecutionHandler,
                        workflowExecutionRepository,
                        stepExecutionRepository,
                      });
                    } catch (error) {
                      await markScheduledExecutionFailedAfterTaskError({
                        workflowExecutionRepository,
                        stepExecutionRepository,
                        workflowRunId: workflowExecution.id,
                        spaceId: workflowExecution.spaceId,
                        logger,
                      });
                      throw error;
                    }

                    // Prefer cancelled when TM aborted the claim so a later stamp does not
                    // overwrite cancel's semantic outcome (shared last-write-wins buffer).
                    if (taskAbortController.signal.aborted) {
                      stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                        workflow_execution_id: workflowExecution.id,
                        workflow_id: workflowId,
                        space_id: spaceId,
                        outcome: 'cancelled',
                      });
                      return;
                    }

                    const execution = await getExecutionForTaskRunEvent(
                      workflowExecutionRepository,
                      workflowExecution.id,
                      workflowExecution.spaceId,
                      logger
                    );
                    if (execution) {
                      const outcome = mapExecutionStatusToOutcome(execution.status);
                      if (outcome) {
                        stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                          workflow_execution_id: workflowExecution.id,
                          workflow_id: workflowId,
                          space_id: spaceId,
                          outcome,
                        });
                      }
                    }

                    const scheduleType = rruleTriggers.length > 0 ? 'RRule' : 'interval/cron';
                    logger.debug(
                      `Successfully executed ${scheduleType}-scheduled workflow ${workflow.id}`
                    );
                  }
                );
              } catch (error) {
                const aborted = taskAbortController.signal.aborted;
                logWorkflowTaskFailure(logger, error, {
                  taskType: WORKFLOW_SCHEDULED_TASK_TYPE,
                  workflowId,
                  workflowRunId: workflowExecutionId,
                  spaceId,
                  taskId: taskInstance.id,
                  attempt: taskInstance.attempts,
                  maxAttempts: WORKFLOW_SCHEDULED_TASK_MAX_ATTEMPTS,
                  aborted,
                });
                if (aborted) {
                  stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                    workflow_execution_id: workflowExecutionId,
                    workflow_id: workflowId,
                    space_id: spaceId,
                    outcome: 'cancelled',
                  });
                  throw error;
                }
                stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                  workflow_execution_id: workflowExecutionId,
                  workflow_id: workflowId,
                  space_id: spaceId,
                  outcome: 'failed',
                });
                throw error;
              }
            },
            async cancel() {
              // TM logs task-cancel before invoking this handler; workflow_execution_id is
              // omitted here (only known after create inside run()).
              stampWorkflowTaskRunEventFields(setCustomTaskRunEventFields, {
                workflow_id: workflowId,
                space_id: spaceId,
                outcome: 'cancelled',
              });
              taskAbortController.abort();
            },
          };
        },
      },
    });

    return {
      registerOwnerCredentialClient: (client: ExecutionCredentialClientContract) => {
        if (this.ownerCredentials) {
          throw new Error('Workflow owner credential client is already registered.');
        }
        this.ownerCredentials = client;
      },
    };
  }

  public start(
    coreStart: CoreStart,
    plugins: WorkflowsExecutionEnginePluginStartDeps
  ): WorkflowsExecutionEnginePluginStart {
    this.logger.debug('workflows-execution-engine: Start');

    if (!this.setupDependencies) {
      throw new Error('Setup not called before start');
    }

    void this.dataClientBundle.initStart(coreStart);
    this.storageSourceSubscription?.unsubscribe();
    this.storageSourceSubscription = coreStart.featureFlags
      .getStringValue$<string>(WORKFLOWS_EXECUTION_STORAGE_SOURCE_FLAG, this.config.storage.source)
      .subscribe((source) => {
        if (!isExecutionStorageSource(source)) {
          this.logger.warn(
            `Ignoring unsupported workflow execution storage source "${source}" from the ${WORKFLOWS_EXECUTION_STORAGE_SOURCE_FLAG} feature flag`
          );
          return;
        }

        void this.dataClientBundle.switchSource(source).catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          this.logger.error(
            `Failed to switch workflow execution storage source to "${source}": ${message}`
          );
        });
      });

    const esClient = coreStart.elasticsearch.client.asInternalUser;
    void ensureWorkflowsDataStreamsRolledOver(this.logger.get('data-stream-rollover'), esClient);

    // Initialize ConcurrencyManager with dependencies
    const workflowTaskManager = new WorkflowTaskManager(plugins.taskManager);
    const { workflowExecutionRepository, stepExecutionRepository } =
      this.createScopedRepositories();
    const workflowRepository = new WorkflowRepository({ esClient, logger: this.logger });
    this.concurrencyManager = new ConcurrencyManager(
      workflowTaskManager,
      workflowExecutionRepository
    );
    if (!this.coreSetup) {
      throw new Error('Core setup not available');
    }
    setConcurrencyGroupLock(new LockManagerService(this.coreSetup, this.logger));
    void drainQueuedConcurrencyGroups({
      workflowExecutionRepository,
      workflowTaskManager,
      logger: this.logger,
    });
    setWorkflowExecutionFinishedPublisher({ pubsub: coreStart.pubsub, logger: this.logger });

    const dependencies: ContextDependencies = {
      ...this.setupDependencies,
      coreStart,
      authz: plugins.security?.authz,
      actions: plugins.actions,
      taskManager: plugins.taskManager,
      ownerCredentials: this.ownerCredentials,
      workflowsExtensions: plugins.workflowsExtensions,
      secretsStart: plugins.secrets,
      config: this.config,
    };

    // Re-check that a workflow is still enabled right before persisting an
    // execution document.  The route-level check may have read a stale value
    // if a concurrent hard-delete disabled the workflow in the meantime.
    // Test runs can use disabled or unsaved workflows.
    const ensureWorkflowEnabled = async (
      workflow: WorkflowExecutionEngineModel,
      spaceId: string
    ) => {
      if (workflow.isEphemeral || workflow.isTestRun) {
        return;
      }
      const stillEnabled = await workflowRepository.isWorkflowEnabled(workflow.id, spaceId, {
        includeGlobal: true,
      });
      if (!stillEnabled) {
        throw new WorkflowDisabledError(workflow.id);
      }
    };

    const ensureServiceAccountBinding = async (
      workflow: WorkflowExecutionEngineModel,
      spaceId: string,
      saved?: StoredWorkflow | null
    ): Promise<void> => {
      const serviceAccountId = getRunAsServiceAccountId(workflow.definition?.settings);
      if (serviceAccountId) {
        if (!coreStart.security.serviceAccounts.isEnabled())
          throw Boom.forbidden('Service account execution is disabled.');
        assertRunAsSupported(saved?.definition?.settings);
        assertLatestSavedDefinition(
          workflow,
          saved?.spaceId && saved.spaceId !== spaceId ? null : saved
        );
        const binding = await coreStart.security.serviceAccounts.getWorkloadBinding({
          workloadType: WORKFLOW_SERVICE_ACCOUNT_TYPE,
          workloadId: workflow.id,
          spaceId,
        });
        if (binding?.serviceAccountId !== serviceAccountId)
          throw Boom.forbidden('Workflow service account binding does not match.');
      }
    };

    const buildExecutionDocument = async (args: {
      workflow: WorkflowExecutionEngineModel;
      stored?: StoredWorkflow | null;
      effectiveIdentity?: WorkflowEffectiveIdentity;
      spaceId: string;
      context: Record<string, unknown>;
      defaultTriggeredBy: string;
      starter: ExecutionStarter | undefined;
      admittedProfileUid?: string;
      now: Date;
    }): Promise<WorkflowExecutionForInputRendering> => {
      if (!asServiceAccountIdentity(args.effectiveIdentity)?.inheritedFrom) {
        await ensureServiceAccountBinding(args.workflow, args.spaceId, args.stored);
      }
      return buildWorkflowExecutionDocument({
        ...args,
        maxEventChainDepth: this.config.eventDriven.maxChainDepth,
        getRunName: (execution) => this.getRunName(execution, coreStart, dependencies),
        getConcurrencyGroupKey: (execution) =>
          this.getConcurrencyGroupKey(
            execution,
            args.workflow.definition?.settings,
            coreStart,
            dependencies
          ),
      });
    };

    // A draft or a stale caller model can omit the saved mode.
    const assertStoredRunAsSupported = async (
      workflowId: string,
      spaceId: string
    ): Promise<void> => {
      const stored = await workflowRepository.getWorkflow(workflowId, spaceId, {
        includeGlobal: true,
      });
      assertRunAsSupported(stored?.definition?.settings);
    };

    const ensureExecutionAccess = async (
      workflow: WorkflowExecutionEngineModel,
      spaceId: string,
      request: KibanaRequest,
      stepTest = false
    ): Promise<{
      current: StoredWorkflow | null;
      admittedProfileUid?: string;
    }> => {
      if (
        workflow.isEphemeral &&
        !workflow.isTestRun &&
        !stepTest &&
        !getRunAsServiceAccountId(workflow.definition?.settings)
      ) {
        assertRunAsSupported(workflow.definition?.settings);
        return { current: null };
      }
      const current = await workflowRepository.getWorkflow(workflow.id, spaceId, {
        includeGlobal: true,
        includeDeleted: true,
      });
      if (!current) return { current };
      if (
        (workflow.isEphemeral || stepTest) &&
        !isInitiatorWorkflow(current) &&
        current.access_control?.access_mode !== 'private'
      ) {
        assertRunAsSupported(current.definition?.settings);
        return { current };
      }
      const { allowed, profileId } = await resolveWorkflowAccess(current, request, coreStart, {
        id: workflow.id,
        spaceId,
        userMode: isOwnerWorkflow(current) || isInitiatorWorkflow(current),
        operation: stepTest || workflow.isEphemeral ? 'edit' : 'execute',
      });
      if (!allowed) {
        throw new Error('You do not have permission to execute this workflow.');
      }
      return { current, admittedProfileUid: profileId };
    };

    const withCreatedWorkflowExecution = async <T>(
      workflow: WorkflowExecutionEngineModel,
      context: Record<string, unknown>,
      defaultTriggeredBy: 'manual' | 'alert',
      originalRequest: KibanaRequest,
      options: {
        refresh: boolean | 'wait_for';
        authenticatedUser?: string;
        validateInputs?: boolean;
      },
      afterPersist: (
        workflowExecution: WorkflowExecutionForInputRendering
      ) => Promise<'proceed' | 'blocked' | 'stop'>,
      onCreated: (created: {
        workflowExecution: WorkflowExecutionForInputRendering;
        repository: WorkflowExecutionRepository;
        followUp: 'proceed' | 'blocked' | 'stop';
        runRequests: RunRequests;
      }) => Promise<T>
    ): Promise<T> => {
      const starterRequest =
        isOwnerWorkflow(workflow) || isInitiatorWorkflow(workflow)
          ? originalRequest
          : getWorkflowOriginalRequest(originalRequest);
      const spaceId = (context.spaceId as string | undefined) || 'default';
      const { current: storedWorkflow, admittedProfileUid } = await ensureExecutionAccess(
        workflow,
        spaceId,
        starterRequest
      );
      await ensureWorkflowEnabled(workflow, spaceId);
      const workflowForExecution =
        storedWorkflow && (!workflow.isEphemeral || isInitiatorWorkflow(storedWorkflow))
          ? workflowWithStoredUid(workflow, storedWorkflow.workflowUid)
          : workflow;
      // Before identity resolution, persistence, and the concurrency drain. A standalone
      // delegated-identity run fails at the first inherit step and, with cancel-in-progress,
      // would cancel the space's in-flight run. Parent workflow.execute sets the flag and
      // must still reach resolveInheritedWorkflowIdentity.
      refuseStandaloneDelegatedIdentityRun(workflow, context);
      const inheritedIdentity = resolveInheritedWorkflowIdentity(originalRequest, workflow, {
        inheritParentIdentity: context.inheritParentIdentity === true,
        parentWorkflowId:
          typeof context.parentWorkflowId === 'string' ? context.parentWorkflowId : undefined,
        parentWorkflowExecutionId:
          typeof context.parentWorkflowExecutionId === 'string'
            ? context.parentWorkflowExecutionId
            : undefined,
        parentStepId: typeof context.parentStepId === 'string' ? context.parentStepId : undefined,
        parentStepName:
          typeof context.parentStepName === 'string' ? context.parentStepName : undefined,
        spaceId,
      });
      if (inheritedIdentity) {
        await ensureInheritedBindingCurrent(coreStart, inheritedIdentity, spaceId);
      }
      return withRunRequest(
        {
          starterRequest,
          workflow: workflowForExecution,
          inheritedIdentity,
          admission: {
            path: defaultTriggeredBy === 'manual' ? 'execute' : 'schedule',
            stored: storedWorkflow,
            spaceId,
            dependencies,
            context,
            admittedProfileUid,
          },
        },
        async (runRequests) => {
          // `options.authenticatedUser` is a pre-resolved principal (e.g. a cloud service
          // account username from the actions plugin); use it verbatim as the identity snapshot.
          const authenticatedUser: ResolvedExecutionIdentity | undefined =
            options.authenticatedUser != null
              ? {
                  executedBy: options.authenticatedUser,
                  user: { name: options.authenticatedUser, username: options.authenticatedUser },
                }
              : (runRequests.starter ??
                (await getAuthenticatedUser(
                  starterRequest,
                  coreStart.security,
                  coreStart.elasticsearch.client
                )));

          const workflowExecution = await buildExecutionDocument({
            workflow: workflowForExecution,
            stored: storedWorkflow,
            effectiveIdentity: runRequests.effectiveIdentity,
            spaceId,
            context,
            defaultTriggeredBy,
            starter: toUserStarter(authenticatedUser),
            admittedProfileUid,
            now: new Date(),
          });
          if (runRequests.effectiveIdentity?.type !== 'user') {
            ensureWorkflowCallerAvailable(originalRequest, workflowExecution);
          }
          // In memory, so the first save stores the final inputs. A later partial update cannot
          // remove the inputs of an inactive branch.
          if (options.validateInputs && workflowExecution.status !== ExecutionStatus.FAILED) {
            validateWorkflowInputs(workflowExecution, coreStart, dependencies);
          }

          const followUp = await this.triggerQuotas.withExecutionAdmission(
            workflowExecutionRepository,
            workflowExecution,
            async () => {
              await maybeDrainConcurrencyQueueBeforeEnqueue({
                workflowExecution,
                workflowExecutionRepository,
                workflowTaskManager,
                logger: this.logger,
                failureLogLabel: 'Concurrency queue drain before enqueue failed',
              });
              await this.applyAdmissionOverflow(workflowExecution);

              // Bound executions must be searchable before the final admission check so
              // force deletion cannot miss an admitted run. Other runs retain the concurrency-only refresh.
              await workflowExecutionRepository.createWorkflowExecution(workflowExecution, {
                refresh: getAdmissionWriteRefresh(
                  workflowExecution,
                  workflowExecution.effectiveIdentity
                    ? options.refresh || 'wait_for'
                    : workflowExecution.concurrencyGroupKey
                      ? options.refresh
                      : false
                ),
              });
              await ensureBoundExecutionAdmitted(
                workflowExecution,
                workflowRepository,
                workflowExecutionRepository
              );
              await publishFinishedWorkflowExecution(workflowExecution);
              if (workflowExecution.status === ExecutionStatus.SKIPPED) {
                return 'blocked' as const;
              }
              return afterPersist(workflowExecution);
            }
          );
          return onCreated({
            workflowExecution,
            repository: workflowExecutionRepository,
            followUp,
            runRequests,
          });
        }
      );
    };

    // Helper function to create a task instance
    const createTaskInstance = (
      workflowExecution: Partial<EsWorkflowExecution>,
      scope: string[]
    ) => {
      const priority = getTaskPriority(workflowExecution.context);
      return {
        id: `workflow:${workflowExecution.id}:${workflowExecution.triggeredBy}`,
        taskType: WORKFLOW_RUN_TASK_TYPE,
        params: {
          workflowRunId: workflowExecution.id,
          spaceId: workflowExecution.spaceId,
        } as StartWorkflowExecutionParams,
        state: {
          lastRunAt: null,
          lastRunStatus: null,
          lastRunError: null,
        },
        scope,
        enabled: true,
        priority,
      };
    };

    const scheduleDeps = {
      taskManager: plugins.taskManager,
      workflowExecutionRepository,
      logger: this.logger,
    };

    const startWorkflow = async (
      workflow: WorkflowExecutionEngineModel,
      context: Record<string, unknown>,
      originalRequest: KibanaRequest,
      { forceSchedule = false }: { forceSchedule?: boolean } = {}
    ): Promise<ExecuteWorkflowResponse> => {
      const callerRequest = getWorkflowOriginalRequest(originalRequest);
      await checkLicense(plugins.licensing);

      // AUTO-DETECT: Check if we're already running in a Task Manager context. The starter
      // decides, not the credential the run uses.
      const isTaskManagerContext =
        (context.triggeredBy as string | undefined) === 'scheduled' ||
        (context.source as string | undefined) === 'task-manager';
      const isStartedInTaskManager = (starterRequest: KibanaRequest): boolean =>
        !forceSchedule && (isTaskManagerContext || starterRequest.isFakeRequest === true);

      // Child executions (triggered by a workflow step) must always be scheduled in their own task,
      // never run inline in the parent's task. Otherwise the parent's runtime is blocked until the
      // child becomes idle, and cancel/timeout on the parent cannot take effect until then.
      const isChildExecution = isWorkflowStepTriggered(context.triggeredBy as string | undefined);

      if ((forceSchedule || !isTaskManagerContext) && !callerRequest) {
        throw new Error('Workflows cannot be executed without the user context');
      }

      // Test-only hook: simulate slow execution creation so Scout API tests
      // can deterministically reproduce the TOCTOU race in hardDeleteWorkflows.
      // Only honoured for internal API requests (KbnClient sets x-elastic-internal-origin).
      if (callerRequest?.isInternalApiRequest) {
        const raw = callerRequest.headers['x-kbn-test-run-delay-ms'];
        const delayMs = parseInt(String(Array.isArray(raw) ? raw[0] : (raw ?? '0')), 10);
        if (delayMs > 0) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
      }

      return withCreatedWorkflowExecution(
        workflow,
        context,
        'manual',
        originalRequest,
        { refresh: true, validateInputs: true },
        async (execution) => {
          if (execution.status === ExecutionStatus.FAILED) {
            return 'stop';
          }
          const canProceed = await this.checkConcurrencyIfNeeded(execution);
          return canProceed ? 'proceed' : 'blocked';
        },
        async ({ workflowExecution, followUp, runRequests }) => {
          if (followUp === 'stop' || workflowExecution.status === ExecutionStatus.FAILED) {
            return {
              workflowExecutionId: workflowExecution.id,
            };
          }

          const { starterRequest, runRequest } = runRequests;
          const runAs = getServiceAccountCallerTaskRunAs(
            coreStart,
            originalRequest,
            workflowExecution
          );

          if (followUp === 'blocked') {
            if (workflowExecution.id && workflowExecution.spaceId) {
              await handleConcurrencyBlockedExecution({
                workflowExecutionId: workflowExecution.id,
                spaceId: workflowExecution.spaceId,
                request: runRequest,
                runAs,
                workflowExecutionRepository,
                stepExecutionRepository,
                workflowTaskManager,
                internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionHandler,
                logger: this.logger,
              });
            }
            return {
              workflowExecutionId: workflowExecution.id,
            };
          }

          if (isStartedInTaskManager(starterRequest) && !isChildExecution) {
            // We're already in a task and this is not a child - execute directly without scheduling another task
            this.logger.debug(
              `Executing workflow directly (already in Task Manager context): ${workflow.id}`
            );

            if (!this.coreSetup) {
              throw new Error('Core setup not available');
            }
            const [, , workflowsExecutionEngine] = await this.coreSetup.getStartServices();

            await runWorkflow({
              inlineExecution: true,
              workflowExecutionRepository,
              stepExecutionRepository,
              workflowRunId: workflowExecution.id,
              spaceId: workflowExecution.spaceId,
              signal: new AbortController().signal, // TODO: We need to think how to pass this properly from outer task
              logger: this.logger,
              config: this.config,
              fakeRequest: runRequest,
              dependencies,
              workflowsExecutionEngine,
              meteringService: this.meteringService,
              internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionHandler,
            });
          } else {
            // Schedule a task: either we're not in a task, or this is a child execution (must not run inline)
            const taskInstance = { ...createTaskInstance(workflowExecution, ['workflows']), runAs };
            await scheduleRunTaskOrMarkFailed(scheduleDeps, taskInstance, runRequest, {
              requestImmediateClaim:
                isWorkflowStepTriggered(workflowExecution.triggeredBy) &&
                isFastResume(workflowExecution.context),
            });
            this.logger.debug(
              `Scheduling workflow task for workflow ${workflow.id}, execution ${workflowExecution.id}${
                isChildExecution ? ' (child execution)' : ''
              }`
            );
          }

          return {
            workflowExecutionId: workflowExecution.id,
          };
        }
      );
    };

    const executeWorkflow: ExecuteWorkflow = (workflow, context, originalRequest) =>
      startWorkflow(workflow, context, originalRequest);

    // shortcut: runs under a core-minted request, not Task Manager's native runAs. Replace with
    // the shared entry point from elastic/kibana#297390 before pages leave the feature flag.
    const executeWorkflowAsServiceAccount: ExecuteWorkflowAsServiceAccount = async (
      workflow,
      context
    ) => {
      assertRunAsSupported(workflow.definition?.settings);
      const serviceAccountId = getRunAsServiceAccountId(workflow.definition?.settings);
      if (!serviceAccountId) {
        throw Boom.forbidden('This run needs a workflow bound to a service account.');
      }
      if (!coreStart.security.serviceAccounts.isEnabled()) {
        throw Boom.forbidden('Service account execution is disabled.');
      }
      await assertStoredRunAsSupported(workflow.id, context.spaceId);
      // There is no caller. The service account creates the execution, and the scheduled task
      // runs as it. The minted request is a fake request, so force scheduling: never run inline.
      return coreStart.security.serviceAccounts.withScopedRequestForWorkload(
        {
          workloadType: WORKFLOW_SERVICE_ACCOUNT_TYPE,
          workloadId: workflow.id,
          spaceId: context.spaceId,
          expectedServiceAccountId: serviceAccountId,
        },
        (request) => startWorkflow(workflow, context, request, { forceSchedule: true })
      );
    };

    const scheduleWorkflow: ScheduleWorkflow = async (
      workflow,
      context,
      originalRequest,
      options
    ) => {
      await checkLicense(plugins.licensing);

      return withCreatedWorkflowExecution(
        workflow,
        context,
        'alert',
        originalRequest,
        {
          refresh: 'wait_for',
          authenticatedUser: options?.authenticatedUser,
        },
        async (execution) => {
          if (execution.status === ExecutionStatus.FAILED) {
            return 'stop';
          }
          const canProceed = await this.checkConcurrencyIfNeeded(execution);
          return canProceed ? 'proceed' : 'blocked';
        },
        async ({ workflowExecution, followUp, runRequests }) => {
          if (followUp === 'stop' || workflowExecution.status === ExecutionStatus.FAILED) {
            return {
              workflowExecutionId: workflowExecution.id as string,
            };
          }

          if (followUp === 'blocked') {
            if (workflowExecution.id && workflowExecution.spaceId) {
              await handleConcurrencyBlockedExecution({
                workflowExecutionId: workflowExecution.id,
                spaceId: workflowExecution.spaceId,
                request: runRequests.runRequest,
                workflowExecutionRepository,
                stepExecutionRepository,
                workflowTaskManager,
                internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionHandler,
                logger: this.logger,
              });
            }
            return {
              workflowExecutionId: workflowExecution.id as string,
            };
          }

          // Always schedule a task (never execute directly)
          const taskInstance = createTaskInstance(
            workflowExecution,
            generateExecutionTaskScope(workflowExecution as EsWorkflowExecution)
          );

          await scheduleRunTaskOrMarkFailed(scheduleDeps, taskInstance, runRequests.runRequest);
          this.logger.debug(
            `Scheduling workflow task with user context for workflow ${workflow.id}, execution ${workflowExecution.id}`
          );

          return {
            workflowExecutionId: workflowExecution.id as string,
          };
        }
      );
    };

    const bulkScheduleWorkflow = async (
      items: Array<{ workflow: WorkflowExecutionEngineModel; context: Record<string, unknown> }>,
      originalRequest: KibanaRequest
    ): Promise<BulkScheduleWorkflowResult> => {
      if (items.length === 0) {
        return [];
      }

      await checkLicense(plugins.licensing);
      const request = getWorkflowOriginalRequest(originalRequest);

      const now = new Date();

      const results: BulkScheduleWorkflowResult = new Array(items.length);

      const spaceIdFor = (item: (typeof items)[number]) =>
        (item.context.spaceId as string | undefined) || 'default';

      const enabledRefs = items
        .filter(
          ({ workflow }) =>
            !workflow.isEphemeral ||
            workflow.isTestRun ||
            getRunAsServiceAccountId(workflow.definition?.settings)
        )
        .map((item) => ({
          workflowId: item.workflow.id,
          spaceId: spaceIdFor(item),
        }));
      const executionStates = await workflowRepository.getWorkflowExecutionStates(enabledRefs, {
        includeGlobal: true,
      });
      // Resolve each caller once, inside the item that needs it. A failed lookup must
      // not prevent unrelated workflows in the batch from running.
      const getProfileId = once(
        async () => (await coreStart.userProfile.getCurrentProfileId({ request })) ?? undefined
      );
      const getOwnerProfileId = once(() => getUserModeStarterProfileId(originalRequest, coreStart));
      const resolveStarter = (caller: KibanaRequest) =>
        getAuthenticatedUser(caller, coreStart.security, coreStart.elasticsearch.client);
      const getStarter = once(() => resolveStarter(request));
      const getOwnerStarter =
        originalRequest === request ? getStarter : once(() => resolveStarter(originalRequest));

      interface AdmittedItem {
        idx: number;
        item: { workflow: WorkflowExecutionEngineModel; context: Record<string, unknown> };
        spaceId: string;
        workflowForExecution: WorkflowExecutionEngineModel;
        state?: StoredWorkflow;
        starter: ResolvedExecutionIdentity | undefined;
        starterRequest: KibanaRequest;
        admittedProfileUid?: string;
      }
      interface PreparedItem {
        idx: number;
        runRequest: KibanaRequest;
        workflowExecution: WorkflowExecutionForInputRendering;
      }
      const admitted: AdmittedItem[] = [];
      const ownerEntries: Array<{ workflow: StoredWorkflow; spaceId: string }> = [];

      for (let idx = 0; idx < items.length; idx++) {
        const item = items[idx];
        try {
          // Bulk scheduling never resolves a parent service account, so refuse before
          // the execution is written and before the later concurrency drain.
          refuseDelegatedIdentityWorkflow(item.workflow);
          const spaceId = spaceIdFor(item);
          let workflowForExecution = item.workflow;
          let admittedProfileUid: string | undefined;
          const state = executionStates.get(`${spaceId}:${item.workflow.id}`);
          const ownerRun = isOwnerWorkflow(state);
          const starterRequest = ownerRun ? originalRequest : request;
          if (!item.workflow.isEphemeral) {
            admittedProfileUid = ownerRun
              ? await getOwnerProfileId()
              : state?.access_control?.access_mode === 'private'
                ? await getProfileId()
                : undefined;
            if (
              state &&
              !checkWorkflowAccess(state, admittedProfileUid, {
                core: coreStart,
                request: starterRequest,
                id: item.workflow.id,
                spaceId,
              })
            ) {
              throw new Error('You do not have permission to execute this workflow.');
            }
            if (state == null || !state.enabled) {
              throw new Error(
                `Workflow is disabled: ${item.workflow.id}. Enable the workflow to run it.`
              );
            }
            workflowForExecution = workflowWithStoredUid(item.workflow, state.workflowUid);
          }
          const starter = await (ownerRun ? getOwnerStarter() : getStarter());
          const admission = { path: 'bulk' as const, stored: state, context: item.context };
          if (state && shouldResolveOwnerRun({ workflow: workflowForExecution, admission })) {
            await validateOwnerAdmission({
              starterRequest,
              workflow: workflowForExecution,
              stored: state,
              spaceId,
              dependencies,
              context: item.context,
            });
            ownerEntries.push({ workflow: state, spaceId });
          }
          admitted.push({
            idx,
            item,
            spaceId,
            workflowForExecution,
            state,
            starter,
            starterRequest,
            admittedProfileUid,
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          results[idx] = { status: 'error', error: { message } };
        }
      }

      if (admitted.length === 0) {
        return results;
      }

      return withBulkOwnerRequests(
        ownerEntries,
        dependencies,
        // Persist and schedule the whole batch while the admitted Owner requests are in scope.
        async (bulkOwnerResolved) => {
          const prepared: PreparedItem[] = [];
          for (const entry of admitted) {
            const {
              idx,
              item,
              spaceId,
              workflowForExecution,
              state,
              starter,
              starterRequest,
              admittedProfileUid,
            } = entry;
            try {
              const { effectiveIdentity, runRequest } = await withRunRequest(
                {
                  starterRequest,
                  workflow: workflowForExecution,
                  admission: {
                    path: 'bulk',
                    stored: state,
                    spaceId,
                    dependencies,
                    context: item.context,
                    bulkOwnerResolved,
                  },
                },
                async (resolved) => resolved
              );
              const workflowExecution = await buildExecutionDocument({
                workflow: workflowForExecution,
                stored: state,
                effectiveIdentity,
                spaceId,
                context: item.context,
                defaultTriggeredBy: 'alert',
                starter: toUserStarter(starter),
                admittedProfileUid,
                now,
              });
              if (effectiveIdentity?.type !== 'user')
                ensureWorkflowCallerAvailable(originalRequest, workflowExecution);
              prepared.push({ idx, workflowExecution, runRequest });
            } catch (err) {
              const message = err instanceof Error ? err.message : String(err);
              results[idx] = { status: 'error', error: { message } };
            }
          }

          if (prepared.length === 0) {
            return results;
          }

          // Executions that share a concurrency key are created and admitted one at a time.
          // The group lock is taken per item and released before the next, so one bulk
          // request cannot hold the group for the whole bucket. Everything else stays in one bulk write.
          const keyedItems: PreparedItem[] = [];
          const bulkItems: PreparedItem[] = [];
          for (const item of prepared) {
            if (
              item.workflowExecution.concurrencyGroupKey &&
              item.workflowExecution.status === ExecutionStatus.PENDING
            ) {
              keyedItems.push(item);
            } else {
              bulkItems.push(item);
            }
          }

          const succeeded: PreparedItem[] = [];
          if (bulkItems.length > 0) {
            const executions = bulkItems.map(({ workflowExecution }) => workflowExecution);
            await this.triggerQuotas.applyTriggerQuotas(workflowExecutionRepository, executions);
            const bulkWriteResults = await this.triggerQuotas.persist(
              executions,
              () =>
                workflowExecutionRepository.bulkCreateWorkflowExecutions(executions, {
                  refresh: 'wait_for',
                }),
              (writeResults) =>
                writeResults.flatMap((result) => ('error' in result ? [result.id] : []))
            );
            for (let i = 0; i < bulkItems.length; i++) {
              const p = bulkItems[i];
              const writeResult = bulkWriteResults[i];
              if ('error' in writeResult) {
                results[p.idx] = {
                  status: 'error',
                  error: { message: writeResult.error },
                };
              } else {
                try {
                  await ensureBoundExecutionAdmitted(
                    p.workflowExecution,
                    workflowRepository,
                    workflowExecutionRepository
                  );
                  succeeded.push(p);
                  await publishFinishedWorkflowExecution(p.workflowExecution);
                } catch (error) {
                  results[p.idx] = {
                    status: 'error',
                    error: { message: error instanceof Error ? error.message : String(error) },
                  };
                }
              }
            }
          }

          const bucketsByGroup = new Map<string, PreparedItem[]>();
          for (const item of keyedItems) {
            const bucketKey = `${item.workflowExecution.spaceId ?? 'default'}:${
              item.workflowExecution.concurrencyGroupKey
            }`;
            const existing = bucketsByGroup.get(bucketKey);
            if (existing) {
              existing.push(item);
            } else {
              bucketsByGroup.set(bucketKey, [item]);
            }
          }

          const passingIdx = new Set<number>();
          const checkedIdx = new Set<number>();
          const runCheck = async (p: PreparedItem) => {
            if (await this.checkConcurrencyIfNeeded(p.workflowExecution)) {
              passingIdx.add(p.idx);
              return;
            }

            // `false` means the current execution was queued or terminalized before a task ran.
            // `cancel-in-progress` returns true for the new execution; cancelled older executions
            // resume sync parents through their own running task's normal cancellation path.
            await handleConcurrencyBlockedExecution({
              workflowExecutionId: p.workflowExecution.id as string,
              spaceId: p.workflowExecution.spaceId ?? 'default',
              request: p.runRequest,
              workflowExecutionRepository,
              stepExecutionRepository,
              workflowTaskManager,
              internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionHandler,
              logger: this.logger,
            });
          };

          await forEachCredentialGroup(bucketsByGroup, async (_key, bucket) => {
            for (const [position, item] of bucket.entries()) {
              let persisted = false;
              let decided = false;
              try {
                const canProceed = await this.triggerQuotas.withExecutionAdmission(
                  workflowExecutionRepository,
                  item.workflowExecution,
                  async () => {
                    await maybeDrainConcurrencyQueueBeforeEnqueue({
                      workflowExecution: item.workflowExecution,
                      workflowExecutionRepository,
                      workflowTaskManager,
                      logger: this.logger,
                      failureLogLabel: 'Bulk concurrency queue drain failed',
                    });
                    await this.applyAdmissionOverflow(item.workflowExecution);
                    await workflowExecutionRepository.createWorkflowExecution(
                      item.workflowExecution,
                      { refresh: getAdmissionWriteRefresh(item.workflowExecution, 'wait_for') }
                    );
                    persisted = true;
                    await ensureBoundExecutionAdmitted(
                      item.workflowExecution,
                      workflowRepository,
                      workflowExecutionRepository
                    );
                    await publishFinishedWorkflowExecution(item.workflowExecution);
                    checkedIdx.add(item.idx);
                    const proceed =
                      item.workflowExecution.status === ExecutionStatus.PENDING &&
                      (await this.checkConcurrencyIfNeeded(item.workflowExecution));
                    if (proceed) {
                      passingIdx.add(item.idx);
                    }
                    succeeded.push(item);
                    decided = true;
                    return proceed;
                  },
                  { contended: position < bucket.length - 1 }
                );
                if (!canProceed) {
                  await handleConcurrencyBlockedExecution({
                    workflowExecutionId: item.workflowExecution.id as string,
                    spaceId: item.workflowExecution.spaceId ?? 'default',
                    request: item.runRequest,
                    workflowExecutionRepository,
                    stepExecutionRepository,
                    workflowTaskManager,
                    internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionHandler,
                    logger: this.logger,
                  });
                }
              } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                const alreadyRecorded =
                  results[item.idx] != null || succeeded.some((entry) => entry.idx === item.idx);
                if (!alreadyRecorded) {
                  results[item.idx] = { status: 'error', error: { message } };
                }
                if (decided) {
                  this.logger.warn(
                    `Concurrency follow-up failed for workflow execution ${item.workflowExecution.id}; keeping the decided execution: ${message}`
                  );
                }
                if (persisted && item.workflowExecution.id && !decided) {
                  await workflowExecutionRepository
                    .discardUnstartedExecution(
                      item.workflowExecution.id,
                      item.workflowExecution.spaceId ?? 'default'
                    )
                    .catch((discardError: unknown) => {
                      const discardMessage =
                        discardError instanceof Error ? discardError.message : String(discardError);
                      this.logger.error(
                        `Failed to discard unstarted workflow execution ${item.workflowExecution.id} after concurrency admission error: ${discardMessage}`
                      );
                    });
                }
              }
            }
          });

          if (succeeded.length === 0) {
            return results;
          }

          // Every item with a persisted doc returns 'scheduled' with its id, regardless
          // of whether the concurrency check drops it (matches single-item scheduleWorkflow).
          for (const p of succeeded) {
            results[p.idx] = {
              status: 'scheduled',
              workflowExecutionId: p.workflowExecution.id as string,
            };
          }

          const keylessRunnable = succeeded.filter(
            (p) => p.workflowExecution.status === ExecutionStatus.PENDING && !checkedIdx.has(p.idx)
          );
          await forEachCredentialGroup(keylessRunnable.entries(), (_index, item) => runCheck(item));

          // Only a key shared across credentials needs ordered submissions. All other
          // tasks can still be batched by request, even across unrelated keys.
          const sharedKeys = new Set<string>();
          for (const [key, bucket] of bucketsByGroup) {
            if (bucket.some((item) => item.runRequest !== bucket[0].runRequest))
              sharedKeys.add(key);
          }
          const groups = Map.groupBy(
            succeeded.filter(({ idx }) => passingIdx.has(idx)),
            (item) => {
              const { spaceId, concurrencyGroupKey } = item.workflowExecution;
              const key = concurrencyGroupKey && `${spaceId ?? 'default'}:${concurrencyGroupKey}`;
              return key && sharedKeys.has(key) ? key : item.runRequest;
            }
          );
          const scheduleGroup = async (runRequest: KibanaRequest, toSchedule: PreparedItem[]) => {
            const tasks = toSchedule.map((p) =>
              createTaskInstance(
                p.workflowExecution,
                generateExecutionTaskScope(p.workflowExecution as EsWorkflowExecution)
              )
            );
            const { failedExecutionIds, message } = await bulkScheduleRunTasksOrMarkFailed(
              scheduleDeps,
              tasks,
              runRequest
            );
            for (const { idx, workflowExecution } of toSchedule) {
              if (failedExecutionIds.has(workflowExecution.id as string)) {
                results[idx] = { status: 'error', error: { message } };
              }
            }
            this.logger.debug(
              `Bulk-scheduled ${toSchedule.length} workflow task(s) with user context`
            );
          };

          await forEachCredentialGroup(groups, async (_key, group) => {
            // Keep A, B, A in admission order when credentials alternate for one key.
            let start = 0;
            for (let i = 1; i <= group.length; i++) {
              if (group[i]?.runRequest !== group[start].runRequest) {
                await scheduleGroup(group[start].runRequest, group.slice(start, i));
                start = i;
              }
            }
          });
          return results;
        }
      );
    };

    const executeWorkflowStep: ExecuteWorkflowStep = async (
      workflow,
      stepId,
      executionContext,
      contextOverride,
      request
    ) => {
      await checkLicense(plugins.licensing);
      if (getRunAsServiceAccountId(workflow.definition?.settings)) {
        throw Boom.badRequest(
          'Service-account step tests could bypass the saved workflow control flow. Run the complete latest saved workflow instead.'
        );
      }

      const spaceId = workflow.spaceId || 'default';
      const { current: stored, admittedProfileUid } = await ensureExecutionAccess(
        workflow,
        spaceId,
        request,
        true
      );
      const context: Record<string, unknown> = {
        ...(executionContext ?? {}),
        contextOverride,
        isUserInteractive: true,
      };

      return withRunRequest(
        {
          starterRequest: request,
          workflow,
          admission: {
            path: 'step',
            stored,
            spaceId,
            dependencies,
            context,
            admittedProfileUid,
          },
        },
        async ({ effectiveIdentity, runRequest, starter }) => {
          await ensureWorkflowEnabled(workflow, spaceId);
          const executedBy =
            starter ??
            (await getAuthenticatedUser(
              request,
              coreStart.security,
              coreStart.elasticsearch.client
            ));
          const workflowExecution = await buildExecutionDocument({
            workflow:
              stored && isInitiatorWorkflow(stored)
                ? workflowWithStoredUid(workflow, stored.workflowUid)
                : workflow,
            effectiveIdentity,
            admittedProfileUid,
            spaceId,
            context,
            defaultTriggeredBy: 'manual',
            starter: toUserStarter(executedBy),
            now: new Date(),
          });
          workflowExecution.stepId = stepId;

          await workflowExecutionRepository.createWorkflowExecution(workflowExecution);
          await publishFinishedWorkflowExecution(workflowExecution);

          if (workflowExecution.status === ExecutionStatus.FAILED) {
            return {
              workflowExecutionId: workflowExecution.id as string,
            };
          }

          const taskInstance = createTaskInstance(
            workflowExecution,
            generateExecutionTaskScope(workflowExecution as EsWorkflowExecution)
          );

          // Use Task Manager's first-class API key support by passing the request.
          // Clone so org/global UIAM keys are granted as TM-managed internal keys.
          // At this point, request is guaranteed to exist due to the early check above
          this.logger.debug(
            `Scheduling workflow step task with user context for workflow ${workflow.id}, step ${stepId}`
          );
          await scheduleRunTaskOrMarkFailed(scheduleDeps, taskInstance, runRequest);

          return {
            workflowExecutionId: workflowExecution.id as string,
          };
        }
      );
    };

    const cancelWorkflowExecution: CancelWorkflowExecution = async (
      workflowExecutionId,
      spaceId,
      schedulingRequest
    ) => {
      await checkLicense(plugins.licensing);

      await cancelWorkflow({
        workflowExecutionId,
        spaceId,
        schedulingRequest,
        workflowExecutionRepository,
        workflowTaskManager,
        logger: this.logger,
      });
    };

    const cancelAllActiveWorkflowExecutions: CancelAllActiveWorkflowExecutions = async ({
      spaceId,
      workflowId,
      schedulingRequest,
      onCancelled,
    }) => {
      await checkLicense(plugins.licensing);

      let searchAfter: estypes.SortResults | undefined;

      do {
        const page = await workflowExecutionRepository.findNonTerminalExecutionIdsByWorkflowIdPage({
          spaceId,
          workflowId,
          size: BULK_CANCEL_PAGE_SIZE,
          searchAfter,
        });

        if (page.results.length === 0) {
          break;
        }

        const outcomes = await Promise.allSettled(
          page.results.map((id) => cancelWorkflowExecution(id, spaceId, schedulingRequest))
        );

        outcomes.forEach((outcome, index) => {
          const executionId = page.results[index];
          if (outcome.status === 'fulfilled') {
            onCancelled?.(executionId);
            return;
          }
          const message =
            outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
          this.logger.warn(
            `cancelAllActiveWorkflowExecutions: failed to cancel execution ${executionId}: ${message}`
          );
        });

        searchAfter = page.nextSearchAfter;
      } while (searchAfter !== undefined);
    };

    const resumeWorkflowExecution: ResumeWorkflowExecution = (
      executionId,
      spaceId,
      input,
      request,
      options
    ) =>
      resumeWaitingWorkflowExecution(
        {
          workflowExecutionRepository,
          workflowTaskManager,
          internalResumeWorkflowExecution,
          assertLicensed: () => checkLicense(plugins.licensing),
          assertOwnerCanResume: async (execution) => {
            await assertOwnerCanResume(execution, spaceId, workflowRepository, dependencies);
          },
          resolveResumedBy: async (resumeRequest) =>
            resumeRequest
              ? ((
                  await getAuthenticatedUser(
                    resumeRequest,
                    coreStart.security,
                    coreStart.elasticsearch.client
                  )
                )?.executedBy ?? UNKNOWN_EXECUTION_IDENTITY)
              : UNKNOWN_EXECUTION_IDENTITY,
          logger: this.logger,
        },
        {
          executionId,
          spaceId,
          input,
          request,
          resumedBy: options?.resumedBy,
          fastResume: options?.fastResume,
          stepExecutionId: options?.stepExecutionId,
        }
      );

    const internalResumeWorkflowExecution: InternalResumeWorkflowExecution = async (
      executionId,
      spaceId,
      context,
      request,
      options
    ) => {
      if (context) {
        await workflowExecutionRepository.updateWorkflowExecution({
          id: executionId,
          context,
        });
      }

      if (!request) {
        // User-mode approvals, external responses and child completions keep the runner's key.
        if (options) {
          await workflowTaskManager.runExistingResumeTask(executionId, options);
        } else {
          await workflowTaskManager.runExistingResumeTask(executionId);
        }
        return;
      }

      // Preserve the immediate runner's claim and durably retry wake-ups that
      // arrive while it is active.
      await workflowTaskManager.scheduleAndRunImmediateResume({
        executionId,
        spaceId,
        fakeRequest: request,
        isUserInteractive: options?.isUserInteractive,
        requestImmediateClaim: options?.requestImmediateClaim,
        // Only legacy and bound runs hand off an approver request.
        regenerateApiKey: options?.isUserInteractive === true,
      });
    };

    this.internalResumeWorkflowExecutionHandler = internalResumeWorkflowExecution;

    const logsRepository = new LogsRepository(coreStart.dataStreams, this.logger);
    const workflowEventLoggerService = new WorkflowLogsQueryService(logsRepository, this.logger);

    const triggerEventsClientPromise = initializeTriggerEventsClient(coreStart.dataStreams);

    const triggerEventHandler = new TriggerEventHandler({
      workflowExecutionRepository,
      coreStart,
      workflowRepository,
      workflowsExtensions: plugins.workflowsExtensions,
      scheduleWorkflow,
      logger: this.logger,
      config: this.config.eventDriven,
      triggerEventsClientPromise,
    });

    const triggerEvents: TriggerEventsContract = {
      emitEvent: (params) => triggerEventHandler.handleEvent(params),
      isEnabled: this.config.eventDriven.enabled,
      isLogEventsEnabled: this.config.eventDriven.logEvents,
      maxEventChainDepth: this.config.eventDriven.maxChainDepth,
      searchTriggerEventLog: async (params) => {
        const triggerEventsClient = await triggerEventsClientPromise;
        return querySearchTriggerEventLog(triggerEventsClient, params);
      },
    };

    return {
      workflowEventLoggerService,
      getTriggerQuotaUsage: (workflows, spaceId) =>
        getTriggerQuotaUsage(workflowExecutionRepository, workflows, spaceId),
      executeWorkflow,
      executeWorkflowAsServiceAccount,
      executeWorkflowStep,
      scheduleWorkflow,
      bulkScheduleWorkflow,
      cancelWorkflowExecution,
      cancelAllActiveWorkflowExecutions,
      resumeWorkflowExecution,
      triggerEvents,
      serviceAccountBindings: coreStart.security.serviceAccounts,
      __internalStorage: {
        workflowExecutionsDataClient: this.dataClientBundle.createWorkflowDataClient(),
        stepExecutionsDataClient: this.dataClientBundle.createStepDataClient(),
        executionsIoDataClient: this.dataClientBundle.createIoDataClient(),
      },
    };
  }

  public async stop(): Promise<void> {
    this.storageSourceSubscription?.unsubscribe();
    this.storageSourceSubscription = undefined;
    setWorkflowExecutionFinishedPublisher(undefined);
    setConcurrencyGroupLock(undefined);
    await this.dataClientBundle.stop();
  }

  private getRunName(
    execution: WorkflowExecutionForInputRendering,
    coreStart: CoreStart,
    dependencies: ContextDependencies
  ): string | undefined {
    return getWorkflowExecutionName(execution, this.logger, coreStart, dependencies);
  }

  /**
   * Reused local wrapper for evaluating the concurrency group key for a workflow execution.
   * Normalizes the partial workflowExecution to build the workflow context needed for template evaluation.
   *
   * @param workflowExecution - The partial workflow execution
   * @param workflowSettings - The workflow settings from workflow definition
   * @param coreStart - Core start services
   * @param dependencies - Context dependencies for building workflow context
   * @returns The evaluated concurrency group key, or null if not applicable
   */
  private getConcurrencyGroupKey(
    workflowExecution: Partial<EsWorkflowExecution>,
    workflowSettings: WorkflowSettings | undefined,
    coreStart: CoreStart,
    dependencies: ContextDependencies
  ): string | null {
    if (!workflowSettings?.concurrency?.key) {
      return null;
    }

    // Guard check: ConcurrencyManager may not be initialized if task executes before start().
    // This should not occur in normal operation.
    if (!this.concurrencyManager) {
      this.logger.warn('ConcurrencyManager not initialized, skipping concurrency key evaluation.');
      return null;
    }

    const normalizedWorkflowExecution: EsWorkflowExecution = {
      scopeStack: [],
      error: null,
      startedAt: null,
      finishedAt: '',
      cancelRequested: false,
      duration: 0,
      ...workflowExecution,
    } as EsWorkflowExecution;

    // Concurrency keys are evaluated before validateWorkflowInputs renders the inputs.
    // Liquid-rendered input defaults or templated input values are not supported here.
    return this.concurrencyManager.evaluateConcurrencyKey(
      workflowSettings.concurrency,
      buildWorkflowRenderContext(normalizedWorkflowExecution, coreStart, dependencies),
      workflowSettings.liquid
    );
  }

  /**
   * Marks a new `drop` or `queue` execution queued or skipped before its write when it can't start.
   * On error it changes nothing, so the normal concurrency check still decides.
   */
  private async applyAdmissionOverflow(
    workflowExecution: Partial<EsWorkflowExecution>
  ): Promise<void> {
    const { status, spaceId, concurrencyGroupKey, workflowDefinition } = workflowExecution;
    const concurrency = workflowDefinition?.settings?.concurrency;
    if (
      !this.concurrencyManager ||
      status !== ExecutionStatus.PENDING ||
      !concurrency ||
      !concurrencyGroupKey ||
      !spaceId
    ) {
      return;
    }

    try {
      Object.assign(
        workflowExecution,
        await this.concurrencyManager.getAdmissionOverflow(
          concurrency,
          concurrencyGroupKey,
          spaceId
        )
      );
    } catch (error) {
      this.logger.debug(
        `Concurrency pre-check failed for workflow execution ${workflowExecution.id}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  /**
   * Checks concurrency limits and applies collision strategy if needed.
   * This helper method consolidates the duplicated concurrency check logic.
   *
   * For 'drop' strategy: if limit is exceeded, ConcurrencyManager marks execution as SKIPPED.
   * For 'cancel-in-progress' strategy: ConcurrencyManager cancels old executions to make room.
   *
   * @param workflowExecution - The workflow execution (might be partial)
   * @returns Promise<boolean> - true if execution can proceed, false if it should be dropped
   */
  private async checkConcurrencyIfNeeded(
    workflowExecution: Partial<EsWorkflowExecution>
  ): Promise<boolean> {
    // Guard check: ConcurrencyManager not initialized if task executes before start().
    // This should not occur in normal operation.
    // Execution will proceed without concurrency enforcement.
    if (!this.concurrencyManager) {
      this.logger.warn(
        `ConcurrencyManager not initialized, skipping concurrency check for execution ${workflowExecution.id}.`
      );
      return true;
    }

    if (
      !workflowExecution.workflowDefinition?.settings?.concurrency ||
      !workflowExecution.concurrencyGroupKey ||
      !workflowExecution.id ||
      !workflowExecution.spaceId
    ) {
      return true; // No concurrency settings, allow execution
    }

    if (workflowExecution.status === ExecutionStatus.QUEUED) {
      return false; // Already queued before the write
    }

    try {
      const canProceed = await this.concurrencyManager.checkConcurrency(
        workflowExecution.workflowDefinition.settings.concurrency,
        workflowExecution.concurrencyGroupKey,
        workflowExecution.id,
        workflowExecution.spaceId,
        workflowExecution
      );

      if (!canProceed) {
        this.logger.debug(
          `Workflow execution ${workflowExecution.id} (group: ${workflowExecution.concurrencyGroupKey}) deferred or skipped per concurrency settings`
        );
      }

      return canProceed;
    } catch (error) {
      // Best-effort concurrency enforcement: log error but allow execution to proceed
      // This prevents a single cancellation failure from blocking new executions
      const errorMessage = error instanceof Error ? error.message : String(error);
      this.logger.debug(
        `Failed to enforce concurrency limits for workflow execution ${workflowExecution.id} (group: ${workflowExecution.concurrencyGroupKey}): ${errorMessage}. Execution will proceed without concurrency enforcement.`
      );
      if (error instanceof Error) {
        this.logger.debug(`Concurrency enforcement error stack: ${error.stack}`);
      }
      return true; // On error, allow execution to proceed
    }
  }
}
