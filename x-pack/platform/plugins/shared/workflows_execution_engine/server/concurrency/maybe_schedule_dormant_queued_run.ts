/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { type EsWorkflowExecution, ExecutionStatus, isTerminalStatus } from '@kbn/workflows';

import { drainConcurrencyQueueSlots } from './concurrency_queue_drainer';
import { resumeSyncParentIfNeeded } from '../execution_functions/resume_sync_parent_if_needed';
import {
  getErrorMessage,
  markExecutionsFailed,
  taskScheduleError,
} from '../lib/schedule_workflow_run_task';
import type { StepExecutionRepository } from '../repositories/step_execution_repository';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import type { WorkflowTaskRunAs } from '../service_account_execution';
import type { InternalResumeWorkflowExecution } from '../types';
import type { WorkflowTaskManager } from '../workflow_task_manager/workflow_task_manager';

const drainQueueAfterFailure = async (
  { concurrencyGroupKey, workflowDefinition }: EsWorkflowExecution,
  {
    spaceId,
    workflowExecutionRepository,
    workflowTaskManager,
    logger,
  }: {
    spaceId: string;
    workflowExecutionRepository: WorkflowExecutionRepository;
    workflowTaskManager: WorkflowTaskManager;
    logger: Logger;
  }
): Promise<void> => {
  const concurrencySettings = workflowDefinition?.settings?.concurrency;
  if (concurrencySettings?.strategy !== 'queue' || !concurrencyGroupKey) {
    return;
  }
  try {
    await drainConcurrencyQueueSlots({
      workflowExecutionRepository,
      workflowTaskManager,
      logger,
      spaceId,
      concurrencyGroupKey,
      concurrencySettings,
    });
  } catch (error) {
    logger.warn(
      `Concurrency queue drain after failing execution failed (group ${concurrencyGroupKey}): ${getErrorMessage(
        error
      )}`
    );
  }
};

/**
 * When concurrency defers an execution to `queued`, schedule a dormant `workflow:run` task
 * using the trigger user's request so promotion can `runSoon` without privilege escalation.
 * A promotion that already moved it to `pending` still gets that task when none exists yet.
 * Returns the execution, marked `failed`, when that task cannot be scheduled.
 */
export async function maybeScheduleDormantQueuedRunIfNeeded({
  workflowExecutionId,
  spaceId,
  request,
  runAs,
  workflowExecutionRepository,
  workflowTaskManager,
  logger,
}: {
  workflowExecutionId: string;
  spaceId: string;
  request: KibanaRequest;
  runAs?: WorkflowTaskRunAs;
  workflowExecutionRepository: WorkflowExecutionRepository;
  workflowTaskManager: WorkflowTaskManager;
  logger: Logger;
}): Promise<EsWorkflowExecution | undefined> {
  const execution = await workflowExecutionRepository.getWorkflowExecutionById(
    workflowExecutionId,
    spaceId
  );

  if (
    !execution ||
    execution.workflowDefinition?.settings?.concurrency?.strategy !== 'queue' ||
    (execution.status !== ExecutionStatus.QUEUED && execution.status !== ExecutionStatus.PENDING)
  ) {
    return;
  }

  const warnSchedulingFailed = (error: unknown) =>
    logger.warn(
      `Failed to schedule dormant queued workflow run for execution ${workflowExecutionId}: ${getErrorMessage(
        error
      )}`
    );

  if (execution.status === ExecutionStatus.PENDING) {
    try {
      if (!execution.id || (await workflowTaskManager.hasActiveTaskForExecution(execution.id))) {
        return;
      }
    } catch (error) {
      warnSchedulingFailed(error);
      return;
    }
  }

  try {
    await workflowTaskManager.scheduleDormantQueuedRunTask({
      workflowExecution: execution,
      request,
      runAs,
    });
  } catch (error) {
    // The dormant task is what expires the run at its queue-ttl and what the drainer starts, so
    // without it the run would stay queued forever.
    warnSchedulingFailed(error);
    const message = getErrorMessage(error);
    const markedFailed = await markExecutionsFailed(
      { workflowExecutionRepository, logger },
      [{ id: workflowExecutionId, spaceId }],
      message
    );
    // Reporting a failure that was not persisted would wake the parent for a run that is still
    // queued, and the slot it holds would not be free to drain.
    if (!markedFailed) {
      return;
    }
    // A pending run held a slot; nothing else starts the next queued run until the group changes.
    if (execution.status === ExecutionStatus.PENDING) {
      await drainQueueAfterFailure(execution, {
        spaceId,
        workflowExecutionRepository,
        workflowTaskManager,
        logger,
      });
    }
    return {
      ...execution,
      status: ExecutionStatus.FAILED,
      error: taskScheduleError(message),
    };
  }

  if (execution.status === ExecutionStatus.PENDING && execution.id) {
    try {
      await workflowTaskManager.promoteQueuedRunTask({
        executionId: execution.id,
        triggeredBy: execution.triggeredBy || 'manual',
      });
    } catch (error) {
      warnSchedulingFailed(error);
    }
  }
}

/**
 * Handles concurrency outcomes where the current execution did not proceed.
 *
 * This is intentionally for `queue` / `drop` style outcomes only: the current execution was
 * either moved to QUEUED or terminalized before a task could run. `cancel-in-progress` should
 * not use this helper for cancelled older executions; those executions keep their own task/request
 * context, and their running task should observe `cancelRequested` and resume any sync parent from
 * the normal post-loop path.
 */
export async function handleConcurrencyBlockedExecution({
  workflowExecutionId,
  spaceId,
  request,
  runAs,
  workflowExecutionRepository,
  stepExecutionRepository,
  workflowTaskManager,
  internalResumeWorkflowExecution,
  logger,
}: {
  workflowExecutionId: string;
  spaceId: string;
  request: KibanaRequest;
  runAs?: WorkflowTaskRunAs;
  workflowExecutionRepository: WorkflowExecutionRepository;
  stepExecutionRepository?: StepExecutionRepository;
  workflowTaskManager: WorkflowTaskManager;
  internalResumeWorkflowExecution?: InternalResumeWorkflowExecution;
  logger: Logger;
}): Promise<void> {
  const execution = await workflowExecutionRepository.getWorkflowExecutionById(
    workflowExecutionId,
    spaceId
  );

  if (!execution) {
    return;
  }

  if (execution.status === ExecutionStatus.QUEUED || execution.status === ExecutionStatus.PENDING) {
    const failedExecution = await maybeScheduleDormantQueuedRunIfNeeded({
      workflowExecutionId,
      spaceId,
      request,
      runAs,
      workflowExecutionRepository,
      workflowTaskManager,
      logger,
    });
    if (failedExecution) {
      await resumeSyncParentIfNeeded({
        childExecution: failedExecution,
        spaceId,
        internalResumeWorkflowExecution,
        workflowExecutionRepository,
        stepExecutionRepository,
        workflowTaskManager,
        logger,
      });
    }
    return;
  }

  if (isTerminalStatus(execution.status)) {
    await resumeSyncParentIfNeeded({
      childExecution: execution,
      spaceId,
      internalResumeWorkflowExecution,
      workflowExecutionRepository,
      stepExecutionRepository,
      workflowTaskManager,
      logger,
    });
  }
}
