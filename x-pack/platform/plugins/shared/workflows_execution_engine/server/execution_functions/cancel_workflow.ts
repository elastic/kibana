/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, Logger } from '@kbn/core/server';
import { ExecutionStatus, isTerminalStatus } from '@kbn/workflows';
import { WorkflowExecutionNotFoundError } from '@kbn/workflows/common/errors';
import { drainConcurrencyQueueSlots } from '../concurrency/concurrency_queue_drainer';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { getExecutionTaskRunAs, getWorkflowTaskRunAs } from '../service_account_execution';
import { publishFinishedWorkflowExecution } from '../topics/publish_finished_workflow_execution';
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
  schedulingRequest?: KibanaRequest;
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
  const shouldRefreshBeforeQueueDrain =
    freesConcurrencySlotImmediately &&
    concurrencySettings?.strategy === 'queue' &&
    concurrencyGroupKey;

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
  await workflowExecutionRepository.updateWorkflowExecution(
    {
      id: workflowExecution.id,
      ...(freesConcurrencySlotImmediately ? { status: ExecutionStatus.CANCELLED } : {}),
      cancelRequested: true,
      cancellationReason: 'Cancelled by user',
      cancelledAt,
      cancelledBy: 'system',
    },
    shouldRefreshBeforeQueueDrain ? { refresh: 'wait_for' } : {}
  );

  // Pending and queued have no execution loop to publish the terminal status.
  if (freesConcurrencySlotImmediately) {
    await publishFinishedWorkflowExecution(workflowExecution, {
      status: ExecutionStatus.CANCELLED,
      cancelRequested: true,
      cancellationReason: 'Cancelled by user',
      cancelledAt,
      cancelledBy: 'system',
    });
  }

  // QUEUED: dormant task was removed above — forceRunIdleTasks would runSoon that id and throw not-found.
  if (!wasQueued) {
    const targetRunAs = getExecutionTaskRunAs(workflowExecution);
    if (targetRunAs) {
      await workflowTaskManager.forceRunIdleTasks(workflowExecution.id, {
        spaceId: workflowExecution.spaceId,
        runAs: targetRunAs,
      });
    } else if (schedulingRequest && !getWorkflowTaskRunAs(schedulingRequest)) {
      await workflowTaskManager.forceRunIdleTasks(workflowExecution.id, {
        spaceId: workflowExecution.spaceId,
        fakeRequest: schedulingRequest,
      });
    } else {
      await workflowTaskManager.forceRunIdleTasks(workflowExecution.id, {
        spaceId: workflowExecution.spaceId,
      });
    }
  }

  if (shouldRefreshBeforeQueueDrain && concurrencySettings && concurrencyGroupKey) {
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
