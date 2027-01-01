/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import apm from 'elastic-apm-node';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import {
  ExecutionStatus,
  isEventDrivenWorkflowTriggerSource,
  isTerminalStatus,
  WorkflowRepository,
} from '@kbn/workflows';
import { completeStartFailureCleanup } from './complete_start_failure_cleanup';
import { finalizeWorkflowStartFailure } from './finalize_workflow_start_failure';
import { handlePostExecutionLoop } from './handle_post_execution_loop';
import { setupDependencies } from './setup_dependencies';
import { isWorkflowGraphSetupError } from './workflow_graph_setup_error';
import { handleQueuedWorkflowRunAtTaskStart } from '../concurrency/handle_queued_workflow_run_at_task_start';
import type { WorkflowsExecutionEngineConfig } from '../config';
import { emitWorkflowExecutionFailedEventIfFailed } from '../lib/emit_workflow_execution_failed_event';
import { emitWorkflowStartFailureEvent } from '../lib/emit_workflow_start_failure_event';
import { hasExecutionAccess } from '../lib/has_workflow_access';
import {
  assertOwnerRunCurrent,
  isOwnerRun,
  type StoredWorkflow,
} from '../lib/resolve_owner_request';
import {
  getWorkflowIdentityFailure,
  toWorkflowIdentityTaskError,
} from '../lib/workflow_identity_task_error';
import type { WorkflowsMeteringService } from '../metering';
import type { StepExecutionRepository } from '../repositories/step_execution_repository';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import {
  isPermanentMintFailure,
  withWorkflowExecutionIdentity,
} from '../service_account_execution';
import { publishFinishedWorkflowExecution } from '../topics/publish_finished_workflow_execution';
import type {
  InternalResumeWorkflowExecution,
  WorkflowsExecutionEnginePluginStart,
} from '../types';
import type { ContextDependencies } from '../workflow_context_manager/types';
import { workflowExecutionLoop } from '../workflow_execution_loop';
import { WorkflowTaskManager } from '../workflow_task_manager/workflow_task_manager';
import { throwIfWorkflowTaskAborted } from '../workflow_task_shutdown';

export interface RunWorkflowResult {
  /** Dormant queued `workflow:run` tasks must be deleted by Task Manager after handling. */
  shouldDeleteTask?: boolean;
  retryOwnerVerification?: boolean;
}

async function runWorkflowWithRequest({
  inlineExecution,
  workflowRunId,
  spaceId,
  signal,
  logger,
  config,
  fakeRequest,
  dependencies,
  workflowsExecutionEngine,
  meteringService,
  internalResumeWorkflowExecution,
  workflowExecutionRepository,
  stepExecutionRepository,
  ownerWorkflow,
}: {
  inlineExecution?: boolean;
  workflowRunId: string;
  spaceId: string;
  signal: AbortSignal;
  logger: Logger;
  config: WorkflowsExecutionEngineConfig;
  fakeRequest: KibanaRequest;
  dependencies: ContextDependencies;
  workflowsExecutionEngine: WorkflowsExecutionEnginePluginStart;
  meteringService?: WorkflowsMeteringService;
  internalResumeWorkflowExecution?: InternalResumeWorkflowExecution;
  workflowExecutionRepository: WorkflowExecutionRepository;
  stepExecutionRepository: StepExecutionRepository;
  ownerWorkflow?: StoredWorkflow;
}): Promise<RunWorkflowResult | void> {
  // Span for setup/initialization phase
  const setupSpan = apm.startSpan('workflow setup', 'workflow', 'setup');
  let setupResult: Awaited<ReturnType<typeof setupDependencies>>;
  try {
    setupResult = await setupDependencies(
      workflowRunId,
      spaceId,
      logger,
      config,
      dependencies,
      workflowExecutionRepository,
      stepExecutionRepository,
      fakeRequest,
      workflowsExecutionEngine
    );
  } catch (error) {
    // The graph could not be built — a permanent author error (the parallel
    // branch-body constraints, normally caught in the editor by validateGraphBuild
    // but reachable here for API/imported/legacy workflows that bypass the UI).
    // setupDependencies has already persisted the execution as FAILED with the
    // actionable reason, so return cleanly here instead of rethrowing — a rethrow
    // would be treated as a transient task failure and recovered into an opaque
    // TaskRecoveryError.
    if (isWorkflowGraphSetupError(error)) {
      return;
    }
    throw error;
  } finally {
    setupSpan?.end();
  }

  const {
    workflowRuntime,
    stepExecutionRuntimeFactory,
    workflowExecutionState,
    stepIoService,
    workflowLogger,
    eventQueue,
    nodesFactory,
    workflowExecutionGraph,
    workflowTaskManager,
    esClient,
    telemetryClient,
    workflowExecutionCursor,
    loadSecrets,
  } = setupResult;

  const execution = workflowExecutionState.getWorkflowExecution();
  if (isTerminalStatus(execution.status)) {
    logger.debug(
      `Skipping workflow run ${workflowRunId}: execution already terminal [${execution.status}]`
    );
    if (meteringService) {
      void meteringService.reportWorkflowExecution(execution, dependencies.cloudSetup);
    }
    return;
  }

  const currentWorkflow =
    ownerWorkflow ??
    (await new WorkflowRepository({
      esClient: dependencies.coreStart.elasticsearch.client.asInternalUser,
      logger,
    }).getWorkflow(execution.workflowId, spaceId, {
      includeGlobal: true,
      includeDeleted: true,
    }));
  // Older test executions have no isEphemeral flag and still require edit access.
  // Saved debug runs also require edit access, even when isEphemeral is false.
  const isDebugRun =
    (execution.context?.debug as { enabled?: boolean } | undefined)?.enabled === true;
  const requiredPermission =
    execution.isTestRun && (execution.isEphemeral !== false || isDebugRun) ? 'edit' : 'execute';
  if (
    currentWorkflow &&
    !(await hasExecutionAccess(currentWorkflow, execution, fakeRequest, dependencies.coreStart, {
      id: execution.workflowId,
      spaceId,
      operation: requiredPermission,
    }))
  ) {
    const finishedAt = new Date().toISOString();
    const error = {
      type: 'WorkflowAccessDeniedError',
      message: 'Workflow execution access was removed.',
    };
    await workflowExecutionRepository.updateWorkflowExecution({
      id: workflowRunId,
      status: ExecutionStatus.FAILED,
      finishedAt,
      error,
    });
    await publishFinishedWorkflowExecution(execution, {
      status: ExecutionStatus.FAILED,
      finishedAt,
      error,
    });
    await handlePostExecutionLoop({
      workflowRunId,
      spaceId,
      logger,
      workflowExecutionRepository,
      stepExecutionRepository,
      internalResumeWorkflowExecution,
      workflowTaskManager,
      meteringService,
      cloudSetup: dependencies.cloudSetup,
    });
    return;
  }

  const handledQueuedRun = await handleQueuedWorkflowRunAtTaskStart({
    execution,
    workflowRunId,
    workflowExecutionRepository,
    logger,
  });
  if (handledQueuedRun) {
    await handlePostExecutionLoop({
      workflowRunId,
      spaceId,
      logger,
      workflowExecutionRepository,
      stepExecutionRepository,
      internalResumeWorkflowExecution,
      workflowTaskManager,
      meteringService,
      cloudSetup: dependencies.cloudSetup,
    });
    return { shouldDeleteTask: true };
  }

  const triggeredBy = execution.triggeredBy;
  const isEventDriven = isEventDrivenWorkflowTriggerSource(execution);
  if (isEventDriven && !workflowsExecutionEngine.triggerEvents.isEnabled) {
    const cancelledAt = new Date().toISOString();
    const cancellationReason = 'Event-driven execution disabled by operator';
    await workflowExecutionRepository.updateWorkflowExecution({
      id: workflowRunId,
      status: ExecutionStatus.SKIPPED,
      cancellationReason,
      cancelledAt,
      cancelledBy: 'system',
    });
    await publishFinishedWorkflowExecution(execution, {
      status: ExecutionStatus.SKIPPED,
      cancellationReason,
      cancelledAt,
      cancelledBy: 'system',
    });
    logger.debug(
      `Event-driven execution is disabled; skipping workflow run ${workflowRunId} (triggeredBy: ${triggeredBy}).`
    );
    telemetryClient.reportEventDrivenExecutionSuppressed({
      workflowExecution: {
        ...execution,
        status: ExecutionStatus.SKIPPED,
        cancellationReason,
        cancelledAt,
        cancelledBy: 'system',
      },
      logTriggerEventsEnabled: workflowsExecutionEngine.triggerEvents.isLogEventsEnabled,
    });
    return;
  }

  // If the run cannot use its secrets, `loadSecrets` has already ended the execution (failed,
  // or cancelled when a cancel was requested). Run the clean-up of a finished run.
  if (!(await loadSecrets())) {
    await handlePostExecutionLoop({
      workflowRunId,
      spaceId,
      logger,
      workflowExecutionRepository,
      stepExecutionRepository,
      internalResumeWorkflowExecution,
      workflowTaskManager,
      meteringService,
      cloudSetup: dependencies.cloudSetup,
    });
    return;
  }

  // Span for runtime initialization (graph building, topsort, etc.)
  const startSpan = apm.startSpan('workflow runtime start', 'workflow', 'initialization');
  try {
    // Legacy inline runs have no workflow task for another node to check (#293717).
    if (inlineExecution) {
      workflowExecutionState.updateWorkflowExecution({
        context: { ...execution.context, inlineExecution: true },
      });
    }
    await workflowRuntime.start();
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    const errorStack = error instanceof Error ? error.stack : undefined;
    logger.error(
      `Workflow execution ${workflowRunId} failed during runtime start: ${errorMessage}`
    );
    if (errorStack) {
      logger.error(`Workflow execution ${workflowRunId} runtime start error stack: ${errorStack}`);
    }
    throw error;
  } finally {
    startSpan?.end();
  }

  // Span for the main execution loop
  const loopSpan = apm.startSpan('workflow execution loop', 'workflow', 'execution');
  try {
    await workflowExecutionLoop({
      workflowRuntime,
      workflowExecutionCursor,
      stepExecutionRuntimeFactory,
      workflowExecutionState,
      stepIoService,
      workflowExecutionRepository,
      workflowLogger,
      eventQueue,
      nodesFactory,
      workflowExecutionGraph,
      esClient,
      fakeRequest,
      coreStart: dependencies.coreStart,
      signal,
      workflowTaskManager,
    });
    loopSpan?.setOutcome('success');
  } catch (error) {
    loopSpan?.setOutcome('failure');
    throw error;
  } finally {
    loopSpan?.end();

    await emitWorkflowExecutionFailedEventIfFailed({
      workflowRuntime,
      workflowExecutionState,
      emitEvent: workflowsExecutionEngine.triggerEvents.emitEvent,
      request: fakeRequest,
      logger,
      workflowRunId,
    });
  }

  await handlePostExecutionLoop({
    workflowRunId,
    spaceId,
    logger,
    workflowExecutionRepository,
    stepExecutionRepository,
    internalResumeWorkflowExecution,
    workflowTaskManager,
    meteringService,
    cloudSetup: dependencies.cloudSetup,
  });
}

export const runWorkflow = async (
  params: Omit<Parameters<typeof runWorkflowWithRequest>[0], 'ownerWorkflow'> & {
    /** Only workflow:run has a task to reschedule. Inline callers must finish the execution. */
    canDeferOwnerVerification?: boolean;
  }
): ReturnType<typeof runWorkflowWithRequest> => {
  const execution = await params.workflowExecutionRepository.getWorkflowExecutionById(
    params.workflowRunId,
    params.spaceId
  );
  if (!execution) {
    throw new Error('Workflow execution not found.');
  }
  if (isTerminalStatus(execution.status)) {
    await completeStartFailureCleanup(execution, {
      ...params,
      workflowTaskManager: new WorkflowTaskManager(params.dependencies.taskManager),
      cloudSetup: params.dependencies.cloudSetup,
    });
    return;
  }
  let enteredExecution = false;
  const ownerRun = isOwnerRun(execution);
  try {
    if (ownerRun) {
      const { dependencies, logger, spaceId, fakeRequest } = params;
      throwIfWorkflowTaskAborted(params.signal);
      const current = await new WorkflowRepository({
        esClient: dependencies.coreStart.elasticsearch.client.asInternalUser,
        logger,
      }).getWorkflow(execution.workflowId, spaceId);
      if (!current || execution.spaceId !== spaceId) {
        throw Boom.conflict('This workflow owner activation is no longer current.');
      }
      throwIfWorkflowTaskAborted(params.signal);
      await assertOwnerRunCurrent(current, execution, fakeRequest, dependencies);
      throwIfWorkflowTaskAborted(params.signal);
      enteredExecution = true;
      return await runWorkflowWithRequest({
        ...params,
        ownerWorkflow: current,
      });
    }
    return await withWorkflowExecutionIdentity(
      params.dependencies.coreStart,
      execution,
      params.fakeRequest,
      (fakeRequest) => {
        enteredExecution = true;
        return runWorkflowWithRequest({ ...params, fakeRequest });
      }
    );
  } catch (error) {
    if (enteredExecution) throw error;
    const transientOwnerFailure = ownerRun && !isPermanentMintFailure(error);
    if (transientOwnerFailure && params.canDeferOwnerVerification && !execution.cancelRequested) {
      throwIfWorkflowTaskAborted(params.signal);
      return { retryOwnerVerification: true };
    }
    const executionError = ownerRun
      ? {
          type: 'OwnerExecutionError',
          message: Boom.isBoom(error) ? error.message : 'Could not verify workflow owner access.',
        }
      : getWorkflowIdentityFailure(execution, error);
    if (executionError) {
      const failedExecution = await finalizeWorkflowStartFailure({
        ...params,
        error: executionError,
      });
      if (!failedExecution) throw toWorkflowIdentityTaskError(error);
      if (!ownerRun && failedExecution.status === ExecutionStatus.FAILED) {
        await emitWorkflowStartFailureEvent({
          execution: failedExecution,
          request: params.fakeRequest,
          emitEvent: params.workflowsExecutionEngine.triggerEvents.emitEvent,
          logger: params.logger,
          maxEventChainDepth: params.config.eventDriven.maxChainDepth,
        });
      }
      await completeStartFailureCleanup(failedExecution, {
        ...params,
        workflowTaskManager: new WorkflowTaskManager(params.dependencies.taskManager),
        cloudSetup: params.dependencies.cloudSetup,
      });
      // Once the task has exhausted its deferrals, a retry can only find the terminal run.
      if (transientOwnerFailure && params.canDeferOwnerVerification !== undefined) return;
      throw toWorkflowIdentityTaskError(error);
    }
    throw error;
  }
};
