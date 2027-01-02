/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { EsWorkflowExecution } from '@kbn/workflows';
import { ExecutionStatus, isTerminalStatus } from '@kbn/workflows';

import {
  MISSING_EXECUTION_IDENTITY_ERROR_TYPE,
  MISSING_EXECUTION_IDENTITY_MESSAGE,
} from './execution_identity';
import { INITIATOR_CREDENTIAL_ERROR, isInitiatorRun } from './resolve_initiator_request';
import { isOwnerRun } from './resolve_owner_request';
import { getUnsupportedRunAsError } from './unsupported_run_as_mode';
import {
  finalizeOrphanedCancellation,
  finalizeWorkflowStartFailure,
} from '../execution_functions/finalize_workflow_start_failure';
import { WorkflowExecutionStorageStoppedError } from '../repositories/data_access_layer/implementations/workflow_execution_storage_stopped_error';
import type { StepExecutionRepository } from '../repositories/step_execution_repository';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { publishFinishedWorkflowExecution } from '../topics/publish_finished_workflow_execution';
import { throwIfWorkflowTaskAborted } from '../workflow_task_shutdown';

/** Unified error type for executions abandoned after Kibana/Task Manager interruption (fail-fast recovery). */
export const TASK_RECOVERY_ERROR_TYPE = 'TaskRecoveryError' as const;

export const taskRecoveryMessages = {
  scheduledStale:
    'Execution abandoned due to recovery mechanism. The scheduled task was interrupted before completion.',
  scheduledAbandonedPending:
    'Execution abandoned due to recovery mechanism. The scheduled run never started and a later schedule tick superseded it.',
  scheduledRunFailedAfterCreate:
    'Execution abandoned due to recovery mechanism. The scheduled task failed after creating the execution.',
  workflowRunInterrupted:
    'Execution abandoned due to recovery mechanism. The workflow run task was interrupted before completion.',
  workflowResumeInterrupted:
    'Execution abandoned due to recovery mechanism. The workflow resume task was interrupted before completion.',
} as const;

export function buildTaskAttemptsExhaustedMessage(lastError: string): string {
  return `Task Manager exhausted all attempts for this workflow execution task. Last error: ${lastError}`;
}

/**
 * Discriminated result for `workflow:run` interrupt recovery.
 * - `run_workflow`: continue into `runWorkflow`
 * - `task_complete` + `interrupted`: prior claim abandoned; execution marked FAILED
 * - `task_complete` + `noop`: cancellation, terminal status, or parked execution.
 *   Stamp the execution status when terminal, otherwise omit the semantic stamp.
 */
export type InterruptedWorkflowRunTaskResult =
  | { action: 'run_workflow' }
  | {
      action: 'task_complete';
      reason: 'interrupted' | 'noop';
      execution: EsWorkflowExecution;
    };

/**
 * When Task Manager retries `workflow:run` (`attempts > 1`), the prior claim did not finish successfully.
 * Honor a pending cancellation on a running execution, otherwise fail the interrupted run.
 * Human input resumes `waiting_for_input`, and the retained wake task resumes `waiting_for_child`.
 */
export async function resolveInterruptedWorkflowRunTask({
  workflowExecutionRepository,
  stepExecutionRepository,
  workflowRunId,
  spaceId,
  taskAttempts,
  logger,
}: {
  workflowExecutionRepository: WorkflowExecutionRepository;
  stepExecutionRepository: StepExecutionRepository;
  workflowRunId: string;
  spaceId: string;
  taskAttempts: number;
  logger: Logger;
}): Promise<InterruptedWorkflowRunTaskResult> {
  if (taskAttempts <= 1) {
    return { action: 'run_workflow' };
  }

  const execution = await workflowExecutionRepository.getWorkflowExecutionById(
    workflowRunId,
    spaceId
  );

  if (!execution) {
    logger.warn(
      `workflow:run retry (attempts=${taskAttempts}) but no execution document for ${workflowRunId}; continuing run`
    );
    return { action: 'run_workflow' };
  }

  // Task Manager has handed us the interrupted run's claim, so we can finish its cancellation.
  if (execution.status === ExecutionStatus.RUNNING && execution.cancelRequested) {
    const cancelled = await finalizeOrphanedCancellation({
      workflowExecutionRepository,
      stepExecutionRepository,
      workflowRunId,
      spaceId,
    });
    return { action: 'task_complete', reason: 'noop', execution: cancelled ?? execution };
  }

  if (!shouldFailOnWorkflowRunRetry(execution)) {
    if (
      execution.status === ExecutionStatus.WAITING_FOR_INPUT ||
      execution.status === ExecutionStatus.WAITING_FOR_CHILD
    ) {
      logger.warn(
        `workflow:run retry for execution ${workflowRunId} while status is ${execution.status}; leaving execution unchanged (resumed out of band)`
      );
    }
    return { action: 'task_complete', reason: 'noop', execution };
  }

  await markExecutionFailedTaskRecovery(
    workflowExecutionRepository,
    stepExecutionRepository,
    workflowRunId,
    {
      message: taskRecoveryMessages.workflowRunInterrupted,
    },
    {},
    execution
  );

  logger.warn(
    `Marked workflow execution ${workflowRunId} FAILED after workflow:run retry (attempts=${taskAttempts}) - prior run was interrupted`
  );

  return {
    action: 'task_complete',
    reason: 'interrupted',
    execution: {
      ...execution,
      status: ExecutionStatus.FAILED,
      error: {
        type: TASK_RECOVERY_ERROR_TYPE,
        message: taskRecoveryMessages.workflowRunInterrupted,
      },
    },
  };
}

/**
 * Discriminated result for `workflow:resume` interrupt recovery.
 * - `resume_workflow`: continue into `resumeWorkflow`
 * - `task_complete` + `interrupted`: prior claim abandoned; execution marked FAILED
 * - `task_complete` + `noop`: already terminal — stamp from status
 */
export type InterruptedWorkflowResumeTaskResult =
  | { action: 'resume_workflow' }
  | {
      action: 'task_complete';
      reason: 'interrupted' | 'noop';
      execution: EsWorkflowExecution;
    };

/**
 * When Task Manager retries `workflow:resume` (`attempts > 1`), the prior claim did not finish successfully.
 * Fail non-terminal executions that are no longer waiting for input or a child (stuck RUNNING / WAITING, etc.).
 * If still `waiting_for_input` or `waiting_for_child`, invoke the resume handler again - the first attempt never completed.
 * For example, that handler re-parks a running child and applies a finished child, so the parent does not stay waiting.
 */
export async function resolveInterruptedWorkflowResumeTask({
  workflowExecutionRepository,
  stepExecutionRepository,
  workflowRunId,
  spaceId,
  taskAttempts,
  logger,
}: {
  workflowExecutionRepository: WorkflowExecutionRepository;
  stepExecutionRepository: StepExecutionRepository;
  workflowRunId: string;
  spaceId: string;
  taskAttempts: number;
  logger: Logger;
}): Promise<InterruptedWorkflowResumeTaskResult> {
  if (taskAttempts <= 1) {
    return { action: 'resume_workflow' };
  }

  const execution = await workflowExecutionRepository.getWorkflowExecutionById(
    workflowRunId,
    spaceId
  );

  if (!execution) {
    logger.warn(
      `workflow:resume retry (attempts=${taskAttempts}) but no execution document for ${workflowRunId}; continuing resume`
    );
    return { action: 'resume_workflow' };
  }

  if (isTerminalStatus(execution.status)) {
    return { action: 'task_complete', reason: 'noop', execution };
  }

  if (
    (execution.status === ExecutionStatus.RUNNING && execution.cancelRequested) ||
    execution.status === ExecutionStatus.WAITING_FOR_INPUT ||
    execution.status === ExecutionStatus.WAITING_FOR_CHILD
  ) {
    logger.warn(
      `workflow:resume retry (attempts=${taskAttempts}) for execution ${workflowRunId} still ${execution.status} - invoking resume handler again`
    );
    return { action: 'resume_workflow' };
  }

  await markExecutionFailedTaskRecovery(
    workflowExecutionRepository,
    stepExecutionRepository,
    workflowRunId,
    {
      message: taskRecoveryMessages.workflowResumeInterrupted,
    },
    {},
    execution
  );

  logger.warn(
    `Marked workflow execution ${workflowRunId} FAILED after workflow:resume retry (attempts=${taskAttempts}) - prior resume task was interrupted`
  );

  return {
    action: 'task_complete',
    reason: 'interrupted',
    execution: {
      ...execution,
      status: ExecutionStatus.FAILED,
      error: {
        type: TASK_RECOVERY_ERROR_TYPE,
        message: taskRecoveryMessages.workflowResumeInterrupted,
      },
    },
  };
}

export async function markExecutionFailedTaskRecovery(
  workflowExecutionRepository: WorkflowExecutionRepository,
  stepExecutionRepository: StepExecutionRepository,
  executionId: string,
  {
    message,
    type = TASK_RECOVERY_ERROR_TYPE,
  }: {
    message: string;
    type?: typeof TASK_RECOVERY_ERROR_TYPE | 'TaskAttemptsExhaustedError';
  },
  options: { refresh?: boolean | 'wait_for' } = {},
  sourceExecution?: Partial<EsWorkflowExecution>
): Promise<void> {
  const error = { type, message };
  const finishedAt = new Date().toISOString();
  // A pending run never started, so it gives its quota back. A replacement run can start right
  // away, so its quota search must already see this update.
  const releasesQuota =
    sourceExecution?.status === ExecutionStatus.PENDING && Boolean(sourceExecution.quotaKey);

  await workflowExecutionRepository.updateWorkflowExecution(
    {
      id: executionId,
      status: ExecutionStatus.FAILED,
      error,
      finishedAt,
      ...(releasesQuota && { quotaKey: null }),
    },
    { refresh: options.refresh ?? (releasesQuota ? 'wait_for' : false) }
  );

  await publishFinishedWorkflowExecution(sourceExecution, {
    status: ExecutionStatus.FAILED,
    error,
    finishedAt,
  });

  await stepExecutionRepository.markNonTerminalStepsFailed(executionId, error);
}

/**
 * After **`workflow:run`** or **`workflow:resume`** throws on the **last** Task Manager attempt
 * (`taskAttempts >= maxAttempts` from the caller), best-effort mark a still-non-terminal execution
 * **`FAILED`** with **`TaskAttemptsExhaustedError`** so it does not stay stuck if the handler exits
 * without updating state. Same semantics for both task types; **`plugin.ts`** passes the task's
 * **`maxAttempts`** (`WORKFLOW_RUN_TASK_MAX_ATTEMPTS` vs **`WORKFLOW_RESUME_TASK_MAX_ATTEMPTS`**).
 */
export async function resolveExhaustedWorkflowRunTask({
  workflowExecutionRepository,
  stepExecutionRepository,
  workflowRunId,
  spaceId,
  taskAttempts,
  maxAttempts,
  error,
  logger,
}: {
  workflowExecutionRepository: WorkflowExecutionRepository;
  stepExecutionRepository: StepExecutionRepository;
  workflowRunId: string;
  spaceId: string;
  taskAttempts: number;
  maxAttempts: number;
  error: unknown;
  logger: Logger;
}): Promise<void> {
  if (taskAttempts < maxAttempts) {
    return;
  }

  try {
    const execution = await workflowExecutionRepository.getWorkflowExecutionById(
      workflowRunId,
      spaceId
    );
    if (
      execution &&
      !isTerminalStatus(execution.status) &&
      execution.status !== ExecutionStatus.QUEUED
    ) {
      const lastMessage = error instanceof Error ? error.message : String(error);
      await markExecutionFailedTaskRecovery(
        workflowExecutionRepository,
        stepExecutionRepository,
        workflowRunId,
        {
          type: 'TaskAttemptsExhaustedError',
          message: buildTaskAttemptsExhaustedMessage(lastMessage),
        },
        {},
        execution
      );
    }
  } catch (markFailedErr) {
    if (markFailedErr instanceof WorkflowExecutionStorageStoppedError) {
      // Kibana is shutting down. Task recovery on another node marks this execution FAILED.
      logger.warn(
        `Could not mark workflow execution ${workflowRunId} as FAILED: execution storage stopped during shutdown. Task recovery will handle it.`
      );
      return;
    }
    logger.error(
      `Failed to mark workflow execution ${workflowRunId} as FAILED after task attempts exhausted: ${
        markFailedErr instanceof Error ? markFailedErr.message : String(markFailedErr)
      }`
    );
  }
}

/** For `workflow:run` retry path after `taskAttempts > 1` with a loaded execution; exported for tests. */
export function shouldFailOnWorkflowRunRetry(execution: EsWorkflowExecution): boolean {
  if (isTerminalStatus(execution.status)) {
    return false;
  }
  if (
    execution.status === ExecutionStatus.WAITING_FOR_INPUT ||
    execution.status === ExecutionStatus.WAITING_FOR_CHILD ||
    execution.status === ExecutionStatus.QUEUED
  ) {
    return false;
  }
  return true;
}

/**
 * After `workflow:scheduled` creates an execution and inline `runWorkflow` throws, best-effort
 * mark that execution FAILED if it still occupies a non-terminal slot (skips terminal /
 * waiting_for_input). Complements past-tick abandoned-pending reap for the same-claim case.
 */
export async function markScheduledExecutionFailedAfterTaskError(params: {
  workflowExecutionRepository: WorkflowExecutionRepository;
  stepExecutionRepository: StepExecutionRepository;
  workflowRunId: string;
  spaceId: string;
  logger: Logger;
}): Promise<void> {
  const { workflowExecutionRepository, stepExecutionRepository, workflowRunId, spaceId, logger } =
    params;

  try {
    const execution = await workflowExecutionRepository.getWorkflowExecutionById(
      workflowRunId,
      spaceId
    );
    if (
      !execution ||
      isTerminalStatus(execution.status) ||
      execution.status === ExecutionStatus.WAITING_FOR_INPUT
    ) {
      return;
    }

    await markExecutionFailedTaskRecovery(
      workflowExecutionRepository,
      stepExecutionRepository,
      workflowRunId,
      {
        message: taskRecoveryMessages.scheduledRunFailedAfterCreate,
      },
      { refresh: 'wait_for' },
      execution
    );
    logger.warn(
      `Marked workflow execution ${workflowRunId} FAILED after scheduled task error (status was ${execution.status})`
    );
  } catch (markFailedErr) {
    if (markFailedErr instanceof WorkflowExecutionStorageStoppedError) {
      // Kibana is shutting down. Task recovery on another node marks this execution FAILED.
      logger.warn(
        `Could not mark scheduled workflow execution ${workflowRunId} as FAILED: execution storage stopped during shutdown. Task recovery will handle it.`
      );
      return;
    }
    logger.error(
      `Failed to mark scheduled workflow execution ${workflowRunId} as FAILED after task error: ${
        markFailedErr instanceof Error ? markFailedErr.message : String(markFailedErr)
      }`
    );
  }
}

/**
 * Finalize an execution when a workflow task is claimed without a Task Manager
 * identity (`fakeRequest` / API key). Uses the standard start-failure
 * finalization path so pending cancellations resolve to CANCELLED, transient
 * persistence failures propagate for task retry, and post-failure cleanup can
 * wake parent workflows and drain concurrency queues.
 */
export async function failExecutionMissingIdentity(params: {
  workflowExecutionRepository: WorkflowExecutionRepository;
  stepExecutionRepository: StepExecutionRepository;
  workflowRunId: string;
  spaceId: string;
  logger: Logger;
  bestEffortStepCleanup?: boolean;
  signal?: AbortSignal;
}): Promise<EsWorkflowExecution | null> {
  const {
    workflowExecutionRepository,
    stepExecutionRepository,
    workflowRunId,
    spaceId,
    logger,
    bestEffortStepCleanup = false,
    signal,
  } = params;

  throwIfWorkflowTaskAborted(signal);
  const execution = await workflowExecutionRepository.getWorkflowExecutionById(
    workflowRunId,
    spaceId
  );
  if (!execution) {
    return null;
  }

  const missing = {
    type: MISSING_EXECUTION_IDENTITY_ERROR_TYPE,
    message: MISSING_EXECUTION_IDENTITY_MESSAGE,
  } as const;
  const error = isInitiatorRun(execution)
    ? INITIATOR_CREDENTIAL_ERROR
    : isOwnerRun(execution)
      ? missing
      : (getUnsupportedRunAsError(
          execution.workflowDefinition?.settings,
          execution.effectiveIdentity
        ) ?? missing);
  const finalized = await finalizeWorkflowStartFailure({
    workflowRunId,
    spaceId,
    error,
    workflowExecutionRepository,
    stepExecutionRepository,
    bestEffortStepCleanup,
    logger,
    signal,
  });
  if (finalized) {
    logger.warn(
      finalized.status === ExecutionStatus.CANCELLED
        ? `Marked workflow execution ${workflowRunId} CANCELLED while handling missing identity`
        : `Marked workflow execution ${workflowRunId} FAILED: ${error.message}`
    );
    return finalized;
  }
  throwIfWorkflowTaskAborted(signal);
  return workflowExecutionRepository.getWorkflowExecutionById(workflowRunId, spaceId);
}
