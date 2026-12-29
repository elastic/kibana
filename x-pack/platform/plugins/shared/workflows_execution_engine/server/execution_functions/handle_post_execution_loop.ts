/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CloudSetup } from '@kbn/cloud-plugin/server';
import type { Logger } from '@kbn/core/server';
import { type EsWorkflowExecution, ExecutionStatus, isTerminalStatus } from '@kbn/workflows';
import { resumeSyncParentIfNeeded } from './resume_sync_parent_if_needed';
import {
  drainConcurrencyQueueSlots,
  requestConcurrencyQueueDrain,
} from '../concurrency/concurrency_queue_drainer';
import type { WorkflowsMeteringService } from '../metering';
import type { StepExecutionRepository } from '../repositories/step_execution_repository';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import type { InternalResumeWorkflowExecution } from '../types';
import {
  getWorkflowWakeTaskId,
  type WorkflowTaskManager,
} from '../workflow_task_manager/workflow_task_manager';
import { throwIfWorkflowTaskAborted } from '../workflow_task_shutdown';

export async function handlePostExecutionLoop({
  workflowRunId,
  spaceId,
  logger,
  workflowExecutionRepository,
  stepExecutionRepository,
  internalResumeWorkflowExecution,
  workflowTaskManager,
  meteringService,
  cloudSetup,
  finalExecution: providedFinalExecution,
  signal,
}: {
  workflowRunId: string;
  spaceId: string;
  logger: Logger;
  workflowExecutionRepository: WorkflowExecutionRepository;
  stepExecutionRepository?: StepExecutionRepository;
  internalResumeWorkflowExecution?: InternalResumeWorkflowExecution;
  workflowTaskManager?: WorkflowTaskManager;
  meteringService?: WorkflowsMeteringService;
  cloudSetup?: CloudSetup;
  finalExecution?: EsWorkflowExecution;
  signal?: AbortSignal;
}): Promise<void> {
  throwIfWorkflowTaskAborted(signal);
  const finalExecution =
    providedFinalExecution ??
    (await workflowExecutionRepository
      .getWorkflowExecutionById(workflowRunId, spaceId)
      .catch((err) => {
        logger.warn(
          `Failed to fetch execution after loop (execution=${workflowRunId}): ${
            err instanceof Error ? err.message : String(err)
          }`
        );
        return null;
      }));

  if (!finalExecution) return;

  let queueCleanupFailed = false;
  if (finalExecution && isTerminalStatus(finalExecution.status)) {
    const concurrency = finalExecution.workflowDefinition?.settings?.concurrency;
    const groupKey = finalExecution.concurrencyGroupKey;
    if (concurrency?.strategy === 'queue' && groupKey && workflowTaskManager) {
      const drainParams = {
        workflowExecutionRepository,
        workflowTaskManager,
        logger,
        spaceId,
        concurrencyGroupKey: groupKey,
        concurrencySettings: concurrency,
      };
      // Waiting for the group lock holds this run's Task Manager slot, so only identity-failure
      // cleanup, which must know whether the drain failed, waits for it.
      if (finalExecution.context?.serviceAccountFailureCleanupPending) {
        throwIfWorkflowTaskAborted(signal);
        try {
          await drainConcurrencyQueueSlots({ ...drainParams, signal });
        } catch (drainErr) {
          throwIfWorkflowTaskAborted(signal);
          queueCleanupFailed = true;
          logger.debug(
            `Concurrency queue drain after terminal failed for execution ${workflowRunId}: ${
              drainErr instanceof Error ? drainErr.message : String(drainErr)
            }`
          );
        }
      } else {
        void requestConcurrencyQueueDrain(drainParams);
      }
    }
  }

  if (finalExecution) {
    throwIfWorkflowTaskAborted(signal);
    await resumeSyncParentIfNeeded({
      childExecution: finalExecution,
      throwOnFailure: finalExecution.context?.serviceAccountFailureCleanupPending === true,
      spaceId,
      internalResumeWorkflowExecution,
      workflowExecutionRepository,
      stepExecutionRepository,
      workflowTaskManager,
      logger,
      signal,
    });
  }

  if (meteringService && finalExecution) {
    throwIfWorkflowTaskAborted(signal);
    void meteringService.reportWorkflowExecution(finalExecution, cloudSetup).catch((err) => {
      logger.warn(
        `Failed to report metering (execution=${workflowRunId}): ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    });
  }
  if (finalExecution.context?.serviceAccountFailureCleanupPending) {
    if (queueCleanupFailed) {
      throw new Error(
        `Concurrency queue cleanup is still pending for workflow execution ${workflowRunId}.`
      );
    }
    throwIfWorkflowTaskAborted(signal);
    await workflowExecutionRepository.updateWorkflowExecution({
      id: finalExecution.id,
      context: { ...finalExecution.context, serviceAccountFailureCleanupPending: false },
    });
  }

  // Cancellation can arrive before the step schedules its wake task.
  if (
    finalExecution.cancelRequested &&
    (finalExecution.status === ExecutionStatus.WAITING_FOR_INPUT ||
      finalExecution.status === ExecutionStatus.WAITING_FOR_CHILD)
  ) {
    await workflowTaskManager?.runExistingResumeTask(workflowRunId).catch((err) => {
      logger.warn(
        `Failed to wake workflow ${workflowRunId} for cancellation: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    });
  }

  if (isTerminalStatus(finalExecution.status) && workflowTaskManager) {
    throwIfWorkflowTaskAborted(signal);
    // Best-effort: the retained wake task removes anything left behind once the execution is terminal.
    // It is left for its own run to delete, since removing it here races its Task Manager claim.
    await workflowTaskManager
      .removeTasksForExecution(workflowRunId, {
        exceptTaskId: getWorkflowWakeTaskId(workflowRunId),
      })
      .catch((err) => {
        logger.warn(
          `Failed to remove Task Manager tasks for terminal execution ${workflowRunId}: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
      });
  }
}
