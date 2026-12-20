/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { ExecutionStatus, isTerminalStatus } from '@kbn/workflows';
import { WorkflowExecutionNotFoundError } from '@kbn/workflows/common/errors';
import { finalizeCancelledExecution } from './finalize_cancelled_execution';
import { drainConcurrencyQueueSlots } from '../concurrency/concurrency_queue_drainer';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import type { WorkflowTaskManager } from '../workflow_task_manager/workflow_task_manager';

/**
 * Persists `cancelRequested: true` and asks Task Manager to make the cancellation
 * take effect as soon as possible. `PENDING` and `QUEUED` move straight to `CANCELLED`
 * because no execution loop will ever observe the flag for them.
 *
 * `forceRunIdleTasks` either runs an idle task already scoped to this execution
 * or schedules an immediate resume task, so the execution loop wakes up, sees
 * `cancelRequested`, and finalises the cancel via `cancelWorkflowIfRequested`.
 *
 * Throws `WorkflowExecutionNotFoundError` when the execution does not exist in
 * the given space. Returns silently when it is already terminal.
 */
export const cancelWorkflow = async ({
  workflowExecutionId,
  spaceId,
  schedulingRequest,
  workflowExecutionRepository,
  workflowTaskManager,
  logger,
}: {
  workflowExecutionId: string;
  spaceId: string;
  schedulingRequest: KibanaRequest;
  workflowExecutionRepository: WorkflowExecutionRepository;
  workflowTaskManager: WorkflowTaskManager;
  logger: Logger;
}): Promise<void> => {
  const workflowExecution = await workflowExecutionRepository.getWorkflowExecutionById(
    workflowExecutionId,
    spaceId
  );

  if (!workflowExecution) {
    throw new WorkflowExecutionNotFoundError(workflowExecutionId);
  }

  if (isTerminalStatus(workflowExecution.status)) {
    return;
  }

  const wasQueued = workflowExecution.status === ExecutionStatus.QUEUED;
  const freesConcurrencySlotImmediately =
    workflowExecution.status === ExecutionStatus.PENDING ||
    workflowExecution.status === ExecutionStatus.QUEUED;

  const concurrencySettings = workflowExecution.workflowDefinition?.settings?.concurrency;
  const concurrencyGroupKey = workflowExecution.concurrencyGroupKey;

  if (wasQueued) {
    await workflowTaskManager.removeQueuedRunTask({
      executionId: workflowExecution.id,
      triggeredBy: workflowExecution.triggeredBy,
    });
  }

  // Preserve the original cancellation timestamp on repeated cancel calls so retries
  // do not keep resetting the grace window for taking over an orphaned running execution.
  const cancelledAt =
    workflowExecution.cancelRequested && workflowExecution.cancelledAt
      ? workflowExecution.cancelledAt
      : new Date().toISOString();

  // Pending and queued have no execution loop to observe cancelRequested or publish terminal status.
  let finalizedImmediately = false;
  if (freesConcurrencySlotImmediately) {
    finalizedImmediately = await finalizeCancelledExecution({
      execution: workflowExecution,
      workflowExecutionRepository,
      cancelMetadata: {
        cancellationReason: 'Cancelled by user',
        cancelledAt,
        cancelledBy: 'system',
      },
      onlyIfStatuses: [ExecutionStatus.PENDING, ExecutionStatus.QUEUED],
    });
  }
  if (!finalizedImmediately) {
    // Either the execution was already past PENDING/QUEUED, or it transitioned out of
    // PENDING/QUEUED concurrently. Re-check terminal status before requesting cancel.
    const latest = freesConcurrencySlotImmediately
      ? await workflowExecutionRepository.getWorkflowExecutionById(
          workflowExecution.id,
          workflowExecution.spaceId
        )
      : workflowExecution;
    if (!latest || isTerminalStatus(latest.status)) {
      return;
    }
    await workflowExecutionRepository.updateWorkflowExecution(
      {
        id: workflowExecution.id,
        cancelRequested: true,
        cancellationReason: 'Cancelled by user',
        cancelledAt,
        cancelledBy: 'system',
      },
      {}
    );
  }

  // QUEUED finalized immediately: dormant task was removed above — forceRunIdleTasks would runSoon that id and throw not-found.
  if (!wasQueued || !finalizedImmediately) {
    await workflowTaskManager.forceRunIdleTasks(workflowExecution.id, {
      spaceId: workflowExecution.spaceId,
      fakeRequest: schedulingRequest,
    });
  }

  if (finalizedImmediately && concurrencySettings?.strategy === 'queue' && concurrencyGroupKey) {
    try {
      await drainConcurrencyQueueSlots({
        workflowExecutionRepository,
        workflowTaskManager,
        logger,
        spaceId: workflowExecution.spaceId,
        concurrencyGroupKey,
        concurrencySettings,
      });
    } catch (drainErr) {
      logger.debug(
        `Concurrency queue drain after cancel failed: ${
          drainErr instanceof Error ? drainErr.message : String(drainErr)
        }`
      );
    }
  }
};
