/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import type { EsWorkflowExecution } from '@kbn/workflows';
import { ExecutionStatus, isTerminalStatus } from '@kbn/workflows';

import { getConcurrencyGroupLock, withConcurrencyGroupLock } from './concurrency_group_lock';
import { isQueuedRunOverdue, resolveQueueTtlSetting } from './queue_concurrency_utils';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { publishFinishedWorkflowExecution } from '../topics/publish_finished_workflow_execution';

export const QUEUE_RUN_INVARIANT_ERROR_TYPE = 'QueueRunInvariantError' as const;

/**
 * Handles `workflow:run` when the execution is still `queued` at task start.
 * Returns true when the run was fully handled (terminal) and the caller should return early.
 * The caller must return `{ shouldDeleteTask: true }` to Task Manager — do not remove the task
 * mid-run via `removeIfExists` (that causes TM 404 errors on completion).
 */
export async function handleQueuedWorkflowRunAtTaskStart({
  execution,
  workflowRunId,
  workflowExecutionRepository,
  logger,
}: {
  execution: EsWorkflowExecution;
  workflowRunId: string;
  workflowExecutionRepository: WorkflowExecutionRepository;
  logger: Logger;
}): Promise<boolean> {
  if (execution.status !== ExecutionStatus.QUEUED) {
    return false;
  }

  return withConcurrencyGroupLock(
    getConcurrencyGroupLock(),
    execution.spaceId ?? 'default',
    execution.concurrencyGroupKey,
    async () => {
      const current = await workflowExecutionRepository.getWorkflowExecutionById(
        workflowRunId,
        execution.spaceId ?? 'default'
      );
      if (!current) {
        return true;
      }
      if (current.status !== ExecutionStatus.QUEUED) {
        return isTerminalStatus(current.status);
      }

      return expireOrFailQueuedRun(current, workflowRunId, workflowExecutionRepository, logger);
    }
  );
}

/** Marks a queued run that waited past its `queue-ttl` as skipped. */
export const skipQueuedRunPastTtl = async ({
  execution,
  workflowRunId,
  workflowExecutionRepository,
  logger,
}: {
  execution: EsWorkflowExecution;
  workflowRunId: string;
  workflowExecutionRepository: WorkflowExecutionRepository;
  logger: Logger;
}): Promise<void> => {
  const ttlSetting = resolveQueueTtlSetting(execution.workflowDefinition?.settings?.concurrency);
  const skipped = {
    id: workflowRunId,
    status: ExecutionStatus.SKIPPED,
    cancelRequested: true,
    cancellationReason: `Queue wait exceeded (queue-ttl: ${ttlSetting})`,
    cancelledAt: new Date().toISOString(),
    cancelledBy: 'system',
  };
  await workflowExecutionRepository.updateWorkflowExecution(skipped);
  await publishFinishedWorkflowExecution(execution, skipped);
  logger.debug(
    `Workflow execution ${workflowRunId} skipped: queue wait exceeded (queue-ttl: ${ttlSetting})`
  );
};

const expireOrFailQueuedRun = async (
  execution: EsWorkflowExecution,
  workflowRunId: string,
  workflowExecutionRepository: WorkflowExecutionRepository,
  logger: Logger
): Promise<boolean> => {
  if (isQueuedRunOverdue(execution)) {
    await skipQueuedRunPastTtl({ execution, workflowRunId, workflowExecutionRepository, logger });
    return true;
  }

  const finishedAt = new Date().toISOString();
  const message =
    'Queue run task started before the execution was promoted from queued to pending; no recovery path exists for this state';
  const error = {
    type: QUEUE_RUN_INVARIANT_ERROR_TYPE,
    message,
  };
  await workflowExecutionRepository.updateWorkflowExecution({
    id: workflowRunId,
    status: ExecutionStatus.FAILED,
    error,
    finishedAt,
  });
  await publishFinishedWorkflowExecution(execution, {
    id: workflowRunId,
    status: ExecutionStatus.FAILED,
    error,
    finishedAt,
  });
  logger.error(`Workflow execution ${workflowRunId} failed: ${message}`);
  return true;
};
