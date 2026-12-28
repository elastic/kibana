/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pLimit from 'p-limit';
import type { Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { TaskAlreadyRunningError } from '@kbn/task-manager-plugin/server';
import type { ConcurrencySettings, EsWorkflowExecution } from '@kbn/workflows';
import {
  ConcurrencySlotOccupyingExecutionStatuses,
  ExecutionStatus,
  isTerminalStatus,
} from '@kbn/workflows';

import {
  concurrencyGroupLockId,
  getConcurrencyGroupLock,
  getConcurrencyGroupWriteRefresh,
  withConcurrencyGroupLock,
  withoutHeldConcurrencyGroupLocks,
} from './concurrency_group_lock';
import { skipQueuedRunPastTtl } from './handle_queued_workflow_run_at_task_start';
import { isQueuedRunOverdue } from './queue_concurrency_utils';
import type { WorkflowExecutionRepository } from '../repositories/workflow_execution_repository';
import { publishFinishedWorkflowExecution } from '../topics/publish_finished_workflow_execution';
import type { WorkflowTaskManager } from '../workflow_task_manager/workflow_task_manager';

/** Covers the narrow window where QUEUED is visible before the dormant task exists. */
const PROMOTE_QUEUED_RUN_RETRY_DELAY_MS = 250;
const PROMOTE_QUEUED_RUN_MAX_ATTEMPTS = 4;

const RECOVERABLE_RUN_SOON_STATUS_CODES = new Set([429, 502, 503, 504]);

const QUEUED_GROUP_DRAIN_CONCURRENCY = 10;

export const isRecoverablePromoteRunSoonError = (error: unknown): boolean => {
  if (
    error instanceof Error &&
    (SavedObjectsErrorHelpers.isEsUnavailableError(error) ||
      SavedObjectsErrorHelpers.isTooManyRequestsError(error))
  ) {
    return true;
  }
  const statusCode =
    typeof error === 'number'
      ? error
      : error &&
          typeof error === 'object' &&
          typeof (error as { statusCode?: unknown }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : undefined;
  return statusCode !== undefined && RECOVERABLE_RUN_SOON_STATUS_CODES.has(statusCode);
};

const promoteQueuedRunTaskWithRetry = async (
  workflowTaskManager: WorkflowTaskManager,
  params: { executionId: string; triggeredBy: string }
): Promise<void> => {
  let lastError: unknown;
  for (let attempt = 0; attempt < PROMOTE_QUEUED_RUN_MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      await new Promise((resolve) => setTimeout(resolve, PROMOTE_QUEUED_RUN_RETRY_DELAY_MS));
    }
    try {
      await workflowTaskManager.promoteQueuedRunTask(params);
      return;
    } catch (error) {
      if (error instanceof TaskAlreadyRunningError) {
        return;
      }
      lastError = error;
    }
  }
  throw lastError;
};

/**
 * Moves oldest `queued` executions to `pending` and promotes their pre-scheduled
 * `workflow:run` tasks via `runSoon` while slot occupancy is below `concurrency.max`.
 */
interface DrainConcurrencyQueueSlotsParams {
  workflowExecutionRepository: WorkflowExecutionRepository;
  workflowTaskManager: WorkflowTaskManager;
  logger: Logger;
  spaceId: string;
  concurrencyGroupKey: string;
  concurrencySettings: ConcurrencySettings;
}

export async function drainConcurrencyQueueSlots(
  params: DrainConcurrencyQueueSlotsParams
): Promise<void> {
  return withConcurrencyGroupLock(
    getConcurrencyGroupLock(),
    params.spaceId,
    params.concurrencyGroupKey,
    () => drainConcurrencyQueueSlotsUnlocked(params)
  );
}

interface BackgroundQueueDrain {
  params: DrainConcurrencyQueueSlotsParams;
  rerun: boolean;
  settled: Promise<void>;
}

/** Background drains on this Kibana node, keyed by concurrency group lock id. */
const backgroundQueueDrains = new Map<string, BackgroundQueueDrain>();

const runBackgroundQueueDrain = async (
  lockId: string,
  drain: BackgroundQueueDrain
): Promise<void> => {
  try {
    do {
      drain.rerun = false;
      const { spaceId, concurrencyGroupKey, logger } = drain.params;
      try {
        await withConcurrencyGroupLock(
          getConcurrencyGroupLock(),
          spaceId,
          concurrencyGroupKey,
          () => {
            // Requests made before this pass took the lock are covered: it reads slot counts after them.
            drain.rerun = false;
            return drainConcurrencyQueueSlotsUnlocked(drain.params);
          }
        );
      } catch (drainErr) {
        logger.debug(
          `Background concurrency queue drain failed for group ${concurrencyGroupKey}: ${
            drainErr instanceof Error ? drainErr.message : String(drainErr)
          }`
        );
      }
    } while (drain.rerun);
  } finally {
    backgroundQueueDrains.delete(lockId);
  }
};

/**
 * Drains the group's queue without making the caller wait for the group lock. Requests for a group
 * already draining on this node join that drain, which makes one more pass for requests its current
 * pass does not cover. Resolves when the drain covering the request settles; never rejects.
 */
export function requestConcurrencyQueueDrain(
  params: DrainConcurrencyQueueSlotsParams
): Promise<void> {
  const lockId = concurrencyGroupLockId(params.spaceId, params.concurrencyGroupKey);
  const inFlight = backgroundQueueDrains.get(lockId);
  if (inFlight) {
    inFlight.params = params;
    inFlight.rerun = true;
    return inFlight.settled;
  }

  const drain: BackgroundQueueDrain = { params, rerun: false, settled: Promise.resolve() };
  backgroundQueueDrains.set(lockId, drain);
  drain.settled = withoutHeldConcurrencyGroupLocks(() => runBackgroundQueueDrain(lockId, drain));
  return drain.settled;
}

/**
 * Drains every concurrency group that has queued executions. Background drains live only in
 * memory, so Kibana runs this on start for drains a stopped node lost. Never rejects.
 */
export async function drainQueuedConcurrencyGroups(
  params: Pick<
    DrainConcurrencyQueueSlotsParams,
    'workflowExecutionRepository' | 'workflowTaskManager' | 'logger'
  >
): Promise<void> {
  try {
    const groups = await params.workflowExecutionRepository.getQueuedConcurrencyGroups();
    const limit = pLimit(QUEUED_GROUP_DRAIN_CONCURRENCY);
    await Promise.all(
      groups.map((group) => limit(() => requestConcurrencyQueueDrain({ ...params, ...group })))
    );
  } catch (error) {
    params.logger.warn(
      `Failed to drain concurrency groups with queued executions: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

/**
 * A queued run past its `queue-ttl` must not start. Its own task skips it and wakes its sync parent,
 * but can be late (e.g. after downtime), so run that task now. The run stays `queued` until then,
 * unless its task cannot be run, in which case it is skipped here. Returns false when the run
 * should go through promotion.
 */
const handleQueuedRunIfOverdue = async (
  executionId: string,
  {
    workflowExecutionRepository,
    workflowTaskManager,
    logger,
    spaceId,
  }: Pick<
    DrainConcurrencyQueueSlotsParams,
    'workflowExecutionRepository' | 'workflowTaskManager' | 'logger' | 'spaceId'
  >
): Promise<boolean> => {
  const execution = await workflowExecutionRepository.getWorkflowExecutionById(
    executionId,
    spaceId
  );
  if (execution?.status !== ExecutionStatus.QUEUED) {
    return false;
  }

  if (!isQueuedRunOverdue(execution)) {
    return false;
  }

  try {
    // A single attempt: this runs under the group lock, and a task that cannot be run is skipped below.
    await workflowTaskManager.promoteQueuedRunTask({
      executionId,
      triggeredBy: execution.triggeredBy || 'manual',
    });
  } catch (error) {
    if (error instanceof TaskAlreadyRunningError) {
      return true;
    }
    if (!isRecoverablePromoteRunSoonError(error)) {
      // Its task cannot be run, and promoting it could still start it once the task can.
      await skipQueuedRunPastTtl({
        execution,
        workflowRunId: executionId,
        workflowExecutionRepository,
        logger,
      });
      return true;
    }
    logger.warn(
      `Failed to run the expiry task of queued workflow execution ${executionId} now: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
  return true;
};

async function drainConcurrencyQueueSlotsUnlocked(
  params: DrainConcurrencyQueueSlotsParams
): Promise<void> {
  const {
    workflowExecutionRepository,
    workflowTaskManager,
    logger,
    spaceId,
    concurrencyGroupKey,
    concurrencySettings,
  } = params;

  if (concurrencySettings.strategy !== 'queue') {
    return;
  }

  const maxConcurrency = concurrencySettings.max ?? 1;
  // Runs this drain looked at and did not promote. Search can keep returning them as queued.
  const passedOverExecutionIds: string[] = [];

  for (;;) {
    const slotCount =
      await workflowExecutionRepository.countExecutionsByConcurrencyGroupAndStatuses(
        concurrencyGroupKey,
        spaceId,
        ConcurrencySlotOccupyingExecutionStatuses
      );

    if (slotCount >= maxConcurrency) {
      return;
    }

    const nextQueuedId =
      await workflowExecutionRepository.getOldestQueuedExecutionIdByConcurrencyGroup(
        concurrencyGroupKey,
        spaceId,
        passedOverExecutionIds
      );

    if (!nextQueuedId) {
      return;
    }

    const isOverdue = await handleQueuedRunIfOverdue(nextQueuedId, params);

    const promoted =
      !isOverdue &&
      (await workflowExecutionRepository.tryCasPromoteQueuedWorkflowExecutionToPending({
        workflowExecutionId: nextQueuedId,
        spaceId,
        refresh: getConcurrencyGroupWriteRefresh(spaceId, concurrencyGroupKey),
      }));

    if (!promoted) {
      passedOverExecutionIds.push(nextQueuedId);
    }

    if (promoted) {
      const execution = await workflowExecutionRepository.getWorkflowExecutionById(
        nextQueuedId,
        spaceId
      );

      if (execution?.status === ExecutionStatus.PENDING) {
        if (!execution.id || !execution.spaceId) {
          logger.warn(
            `Promoted queued execution ${nextQueuedId} is missing id or spaceId; marking skipped`
          );
          const skipTimestamp = new Date().toISOString();
          const cancellationReason =
            'Queued promotion failed: execution document missing id or spaceId';
          await workflowExecutionRepository.updateWorkflowExecution(
            {
              id: nextQueuedId,
              status: ExecutionStatus.SKIPPED,
              cancelRequested: true,
              cancellationReason,
              cancelledAt: skipTimestamp,
              cancelledBy: 'system',
            },
            { refresh: 'wait_for' }
          );
          await publishFinishedWorkflowExecution(execution, {
            id: nextQueuedId,
            spaceId: execution.spaceId ?? spaceId,
            status: ExecutionStatus.SKIPPED,
            cancelRequested: true,
            cancellationReason,
            cancelledAt: skipTimestamp,
            cancelledBy: 'system',
          });
        } else {
          const triggeredBy = execution.triggeredBy || 'manual';

          try {
            await promoteQueuedRunTaskWithRetry(workflowTaskManager, {
              executionId: execution.id,
              triggeredBy,
            });
            logger.debug(
              `Promoted queued execution ${execution.id} to pending and runSoon queued workflow:run (group ${concurrencyGroupKey})`
            );
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);

            if (isRecoverablePromoteRunSoonError(error)) {
              logger.warn(
                `Promoted queued workflow execution ${nextQueuedId} but failed to runSoon workflow:run (${message}); reverting to queued`
              );
              await workflowExecutionRepository.updateWorkflowExecution(
                { id: nextQueuedId, status: ExecutionStatus.QUEUED },
                { refresh: 'wait_for' }
              );
              return;
            }

            logger.warn(
              `Promoted queued workflow execution ${nextQueuedId} but failed to runSoon workflow:run (${message}); marking failed`
            );
            const finishedAt = new Date().toISOString();
            const executionError = {
              type: 'QueuePromoteRunSoonError',
              message: 'Failed to start queued workflow execution due to an unrecoverable error.',
            };
            await workflowExecutionRepository.updateWorkflowExecution(
              {
                id: nextQueuedId,
                status: ExecutionStatus.FAILED,
                error: executionError,
                finishedAt,
              },
              { refresh: 'wait_for' }
            );
            await publishFinishedWorkflowExecution(execution, {
              status: ExecutionStatus.FAILED,
              error: executionError,
              finishedAt,
            });
          }
        }
      }
    }
  }
}

/** Pre-enqueue drain when a new execution joins a queue concurrency group. */
export async function maybeDrainConcurrencyQueueBeforeEnqueue({
  workflowExecution,
  workflowExecutionRepository,
  workflowTaskManager,
  logger,
  failureLogLabel,
}: {
  workflowExecution: Partial<
    Pick<EsWorkflowExecution, 'spaceId' | 'status' | 'concurrencyGroupKey' | 'workflowDefinition'>
  >;
  workflowExecutionRepository: WorkflowExecutionRepository;
  workflowTaskManager: WorkflowTaskManager;
  logger: Logger;
  failureLogLabel: string;
}): Promise<void> {
  const concurrencySettings = workflowExecution.workflowDefinition?.settings?.concurrency;
  if (
    // A run that a quota already skipped does not join the group.
    workflowExecution.status === ExecutionStatus.SKIPPED ||
    concurrencySettings?.strategy !== 'queue' ||
    !workflowExecution.concurrencyGroupKey ||
    !workflowExecution.spaceId
  ) {
    return;
  }

  try {
    await drainConcurrencyQueueSlots({
      workflowExecutionRepository,
      workflowTaskManager,
      logger,
      spaceId: workflowExecution.spaceId,
      concurrencyGroupKey: workflowExecution.concurrencyGroupKey,
      concurrencySettings,
    });
  } catch (drainErr) {
    logger.debug(
      `${failureLogLabel}: ${drainErr instanceof Error ? drainErr.message : String(drainErr)}`
    );
  }
}

export async function maybeDrainConcurrencyQueueAfterTerminal(params: {
  workflowExecutionRepository: WorkflowExecutionRepository;
  workflowTaskManager: WorkflowTaskManager;
  logger: Logger;
  workflowRunId: string;
  spaceId: string;
}): Promise<void> {
  const { workflowExecutionRepository, workflowTaskManager, logger, workflowRunId, spaceId } =
    params;

  try {
    const doc = await workflowExecutionRepository.getWorkflowExecutionById(workflowRunId, spaceId);
    if (!doc || !isTerminalStatus(doc.status)) {
      return;
    }
    const concurrency = doc.workflowDefinition?.settings?.concurrency;
    const groupKey = doc.concurrencyGroupKey;
    if (concurrency?.strategy !== 'queue' || !groupKey) {
      return;
    }

    await drainConcurrencyQueueSlots({
      workflowExecutionRepository,
      workflowTaskManager,
      logger,
      spaceId,
      concurrencyGroupKey: groupKey,
      concurrencySettings: concurrency,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logger.debug(
      `maybeDrainConcurrencyQueueAfterTerminal: drain failed for execution ${workflowRunId}: ${msg}`
    );
  }
}
