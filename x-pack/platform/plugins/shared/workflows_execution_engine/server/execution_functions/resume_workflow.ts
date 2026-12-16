/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { ExecutionStatus, isTerminalStatus, WORKFLOW_EXECUTE_STEP_TYPE } from '@kbn/workflows';
import { completeStartFailureCleanup } from './complete_start_failure_cleanup';
import { finalizeWorkflowStartFailure } from './finalize_workflow_start_failure';
import { handlePostExecutionLoop } from './handle_post_execution_loop';
import { setupDependencies } from './setup_dependencies';
import { isWorkflowGraphSetupError } from './workflow_graph_setup_error';
import type { WorkflowsExecutionEngineConfig } from '../config';
import { emitWorkflowExecutionFailedEventIfFailed } from '../lib/emit_workflow_execution_failed_event';
import { emitWorkflowStartFailureEvent } from '../lib/emit_workflow_start_failure_event';
import { toWorkflowIdentityTaskError } from '../lib/workflow_identity_task_error';
import type { WorkflowsMeteringService } from '../metering';
import type { StepExecutionRepository } from '../repositories/step_execution_repository';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import {
  getExecutionServiceAccountId,
  withWorkflowExecutionIdentity,
} from '../service_account_execution';
import { publishFinishedWorkflowExecution } from '../topics/publish_finished_workflow_execution';
import type {
  InternalResumeWorkflowExecution,
  WorkflowsExecutionEnginePluginStart,
} from '../types';
import type { ContextDependencies } from '../workflow_context_manager/types';
import { workflowExecutionLoop } from '../workflow_execution_loop';
import {
  ensureWorkflowIdleTimeoutResumeAfterLoop,
  getIdleTimeoutResumeDeadlineMs,
} from '../workflow_execution_loop/handle_execution_delay';
import { WorkflowTaskManager } from '../workflow_task_manager/workflow_task_manager';

/** Delay before re-reading an execution whose loaded resume response was taken back. */
const LOST_RESUME_INPUT_RETRY_MS = 1_000;

async function resumeWorkflowWithRequest({
  workflowRunId,
  spaceId,
  signal,
  dependencies,
  logger,
  config,
  fakeRequest,
  workflowsExecutionEngine,
  meteringService,
  internalResumeWorkflowExecution,
  workflowExecutionRepository,
  stepExecutionRepository,
}: {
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
}): Promise<{ retryAt?: Date }> {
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
    // graph-build reason; return cleanly so the resume task does not surface an
    // opaque TaskRecoveryError.
    if (isWorkflowGraphSetupError(error)) {
      return {};
    }
    throw error;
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
    esClient,
    workflowTaskManager,
    workflowExecutionCursor,
    loadSecrets,
  } = setupResult;

  const loadedExecution = workflowExecutionState.getWorkflowExecution();
  if (isTerminalStatus(loadedExecution.status)) {
    logger.info(
      `Resume skipped for ${workflowRunId}: already in terminal status ${loadedExecution.status}`
    );
    return {};
  }

  const waitingForInput = loadedExecution.status === ExecutionStatus.WAITING_FOR_INPUT;
  const hasResumeInput = loadedExecution.context?.resumeInput != null;
  const node = loadedExecution.currentNodeId ? workflowRuntime.getCurrentNode() : undefined;
  const { resumedBy, resumedAt } = loadedExecution.context ?? {};
  if (
    !loadedExecution.cancelRequested &&
    waitingForInput &&
    hasResumeInput &&
    typeof resumedBy === 'string' &&
    typeof resumedAt === 'string'
  ) {
    // The request that stored the response may take it back if handing it off failed, so it is only
    // applied once marked as taken. If it is gone, run again on a fresh read rather than apply it.
    const taken = await workflowExecutionRepository.tryTakeResumeInput({
      workflowExecutionId: workflowRunId,
      spaceId,
      resumedBy,
      resumedAt,
    });
    if (!taken) {
      logger.debug(`Resume input of ${workflowRunId} was taken back before it could be applied`);
      return { retryAt: new Date(Date.now() + LOST_RESUME_INPUT_RETRY_MS) };
    }
  }
  if (
    !loadedExecution.cancelRequested &&
    (loadedExecution.status === ExecutionStatus.WAITING || (waitingForInput && !hasResumeInput)) &&
    node?.type !== 'enter-parallel' &&
    node?.stepId
  ) {
    // resume() is what loads step documents, and it also marks the run RUNNING.
    // The deadline has to be read first, from the persisted step (resumeAt,
    // startedAt, dynamicTimeout). Without this load the index is empty and a
    // notification is parked on the workflow timeout instead of the step's.
    await workflowExecutionState.load();
    const stepExecution = workflowExecutionState.getLatestStepExecution(node.stepId);
    const deadline = getIdleTimeoutResumeDeadlineMs(
      { workflowExecutionGraph, workflowExecutionState },
      loadedExecution,
      workflowExecutionCursor.currentStackFrames,
      { node, startedAt: stepExecution?.startedAt, state: stepExecution?.state }
    );
    const resumeAt = stepExecution?.state?.resumeAt;
    const waitDeadline = typeof resumeAt === 'string' ? new Date(resumeAt).getTime() : Infinity;
    const nextRunAt = Math.min(waitingForInput ? Infinity : waitDeadline, deadline ?? Infinity);
    if ((waitingForInput || typeof resumeAt === 'string') && nextRunAt > Date.now()) {
      // A notification is not approval. Keep HITL parked until input, cancellation, or a deadline.
      if (!Number.isFinite(nextRunAt)) return {};
      return { retryAt: new Date(nextRunAt) };
    }
  }

  // An execution interrupted right after marking RUNNING (before persisting its first step)
  // or missing a resolvable currentNodeId cannot complete `workflowRuntime.resume()`. When
  // cancellation was requested, finalize CANCELLED directly without touching currentNodeId so
  // the resume task does not throw and turn into FAILED (TaskRecoveryError) on the next attempt.
  if (loadedExecution.cancelRequested) {
    const hasCompleteCheckpoint =
      typeof loadedExecution.currentNodeId === 'string' &&
      loadedExecution.currentNodeId.length > 0 &&
      Boolean(workflowExecutionGraph.getNode?.(loadedExecution.currentNodeId)) &&
      Array.isArray(loadedExecution.stepExecutionIds);
    if (!hasCompleteCheckpoint) {
      workflowExecutionCursor.stop();
      const finishedAt = new Date().toISOString();
      const nonTerminalSteps =
        typeof stepExecutionRepository.getNonTerminalStepExecutionsByWorkflowExecution ===
        'function'
          ? await stepExecutionRepository.getNonTerminalStepExecutionsByWorkflowExecution(
              loadedExecution.id,
              loadedExecution.stepExecutionIds
            )
          : (
              await stepExecutionRepository.getStepExecutionsByWorkflowExecution(
                loadedExecution.id,
                loadedExecution.stepExecutionIds
              )
            ).filter((step) => !isTerminalStatus(step.status));

      // Cancel any synchronous child workflow executions owned by non-terminal `workflow.execute`
      // steps (matching `WorkflowExecuteStepImpl.onCancel()`) before publishing parent cancellation.
      for (const step of nonTerminalSteps) {
        const childExecutionId =
          step.stepType === WORKFLOW_EXECUTE_STEP_TYPE &&
          typeof step.state?.executionId === 'string' &&
          step.state.executionId.length > 0
            ? step.state.executionId
            : undefined;
        if (childExecutionId) {
          try {
            await workflowsExecutionEngine.cancelWorkflowExecution(
              childExecutionId,
              spaceId,
              fakeRequest
            );
          } catch (error) {
            logger.warn(
              `Failed to cancel child workflow execution ${childExecutionId} for step ${step.id} during incomplete-checkpoint cancellation of ${workflowRunId}: ${
                error instanceof Error ? error.message : String(error)
              }`
            );
          }
        }
      }

      if (nonTerminalSteps.length > 0) {
        await stepExecutionRepository.bulkUpsert(
          nonTerminalSteps.map((step) => ({
            id: step.id,
            status: ExecutionStatus.CANCELLED,
            error: {
              type: 'WorkflowCancelled',
              message: loadedExecution.cancellationReason ?? 'Workflow cancelled.',
            },
            finishedAt,
          }))
        );
      }

      const startedAtMs = loadedExecution.startedAt ? Date.parse(loadedExecution.startedAt) : NaN;
      const duration = Number.isFinite(startedAtMs)
        ? Math.max(0, Date.parse(finishedAt) - startedAtMs)
        : 0;
      const refreshForQueueDrain =
        Boolean(loadedExecution.concurrencyGroupKey) &&
        loadedExecution.workflowDefinition?.settings?.concurrency?.strategy === 'queue';

      await workflowExecutionRepository.updateWorkflowExecution(
        {
          id: loadedExecution.id,
          status: ExecutionStatus.CANCELLED,
          finishedAt,
          duration,
        },
        refreshForQueueDrain ? { refresh: 'wait_for' } : {}
      );
      await publishFinishedWorkflowExecution(loadedExecution, {
        status: ExecutionStatus.CANCELLED,
        finishedAt,
        duration,
      });
      await eventQueue.flush({ signal });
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
      return {};
    }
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
    return {};
  }

  await workflowRuntime.resume();

  const workflowExecutionLoopParams = {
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
  };

  try {
    await workflowExecutionLoop(workflowExecutionLoopParams);
    await ensureWorkflowIdleTimeoutResumeAfterLoop(workflowExecutionLoopParams);
  } finally {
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

  return {};
}

export const resumeWorkflow = async (
  params: Parameters<typeof resumeWorkflowWithRequest>[0]
): ReturnType<typeof resumeWorkflowWithRequest> => {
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
    return {};
  }
  let enteredExecution = false;
  try {
    return await withWorkflowExecutionIdentity(
      params.dependencies.coreStart,
      execution,
      params.fakeRequest,
      (fakeRequest) => {
        enteredExecution = true;
        return resumeWorkflowWithRequest({ ...params, fakeRequest });
      }
    );
  } catch (error) {
    if (!enteredExecution && getExecutionServiceAccountId(execution)) {
      const executionError = {
        type: 'ServiceAccountExecutionError',
        message: error instanceof Error ? error.message : String(error),
      };
      const failedExecution = await finalizeWorkflowStartFailure({
        ...params,
        error: executionError,
      });
      if (!failedExecution) throw toWorkflowIdentityTaskError(error);
      if (failedExecution.status === ExecutionStatus.FAILED) {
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
      throw toWorkflowIdentityTaskError(error);
    }
    throw error;
  }
};
