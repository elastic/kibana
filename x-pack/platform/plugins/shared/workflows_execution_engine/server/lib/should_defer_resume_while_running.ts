/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { type TaskManagerStartContract, TaskStatus } from '@kbn/task-manager-plugin/server';
import type { EsWorkflowExecution } from '@kbn/workflows';
import { getWorkflowRunTaskId } from '../workflow_task_manager/get_workflow_run_task_id';

/**
 * Grace window after `cancelledAt` before a `workflow:resume` runner takes over
 * cancelling a `running` execution that has no active `workflow:run` or
 * `workflow:scheduled` task. Protects cross-node inline runs (which have no
 * workflow task of their own until elastic/kibana#293717 removes inline runs)
 * and final in-flight flushes while giving the 500ms `refreshCancelState` loop
 * ample time to observe `cancelRequested` and finalize cancellation itself.
 */
export const ORPHANED_RUNNING_CANCEL_GRACE_MS = 30_000;

/**
 * Task statuses that can still execute or be claimed by Task Manager.
 * Terminal/retained statuses (`Failed`, `DeadLetter`, `ShouldDelete`, `Unrecognized`)
 * can never run again and must not block cancellation of an orphaned execution.
 */
const RUNNABLE_TASK_STATUSES = new Set<TaskStatus>([
  TaskStatus.Idle,
  TaskStatus.Claiming,
  TaskStatus.Running,
]);

const activeInlineExecutions = new Map<string, number>();

/**
 * Tracks an inline `runWorkflow` invocation running in-process (outside a
 * `workflow:*` Task Manager task) so a co-located `workflow:resume` task will
 * never take over ownership while the inline runner is still alive.
 */
export const trackActiveInlineExecution = (executionId: string): (() => void) => {
  activeInlineExecutions.set(executionId, (activeInlineExecutions.get(executionId) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    const remaining = (activeInlineExecutions.get(executionId) ?? 1) - 1;
    if (remaining <= 0) {
      activeInlineExecutions.delete(executionId);
    } else {
      activeInlineExecutions.set(executionId, remaining);
    }
  };
};

const isActiveInlineExecution = (executionId: string): boolean =>
  (activeInlineExecutions.get(executionId) ?? 0) > 0;

const getScheduledWorkflowTaskId = (workflowId: string): string =>
  `workflow:${workflowId}:scheduled`;

type DeferredResumeExecution = Pick<
  EsWorkflowExecution,
  'id' | 'workflowId' | 'triggeredBy' | 'cancelRequested' | 'cancelledAt'
> & {
  taskRunAt?: string | null;
};

const hasRunnableRunTask = async (
  executionId: string,
  triggeredBy: string,
  taskManager: Pick<TaskManagerStartContract, 'get'>
): Promise<boolean> => {
  try {
    const runTask = await taskManager.get(getWorkflowRunTaskId(executionId, triggeredBy));
    return RUNNABLE_TASK_STATUSES.has(runTask.status);
  } catch (error) {
    // Fail safe: if Task Manager cannot be read, assume the initial runner may still be alive.
    return !SavedObjectsErrorHelpers.isNotFoundError(error);
  }
};

const isScheduledTaskRunningThisTick = async (
  workflowId: string,
  executionTaskRunAt: string | null | undefined,
  taskManager: Pick<TaskManagerStartContract, 'get'>
): Promise<boolean> => {
  try {
    const scheduledTask = await taskManager.get(getScheduledWorkflowTaskId(workflowId));
    const isActive =
      scheduledTask.status === TaskStatus.Running || scheduledTask.status === TaskStatus.Claiming;
    if (!isActive) {
      return false;
    }
    const scheduledRunAt = scheduledTask.runAt?.toISOString();
    return !executionTaskRunAt || !scheduledRunAt || scheduledRunAt === executionTaskRunAt;
  } catch (error) {
    return !SavedObjectsErrorHelpers.isNotFoundError(error);
  }
};

/**
 * Decides whether `workflow-immediate-resume` (on `attempts === 1`) should defer
 * while an execution is still `RUNNING` so it does not collide with the initial
 * runner. Non-cancel resumes always defer; cancelled executions only defer while
 * their initial task is still runnable/active or within the inline-run grace window.
 */
export const shouldDeferResumeWhileRunning = async (
  execution: DeferredResumeExecution,
  taskManager: Pick<TaskManagerStartContract, 'get'>,
  nowMs: number = Date.now()
): Promise<boolean> => {
  if (!execution.cancelRequested) {
    return true;
  }

  if (execution.id && isActiveInlineExecution(execution.id)) {
    return true;
  }

  const triggeredBy = execution.triggeredBy || 'manual';

  // Always check the execution-scoped `workflow:run` task first — including for
  // scheduled executions promoted from a concurrency queue (`workflow:<execId>:scheduled`).
  if (execution.id && (await hasRunnableRunTask(execution.id, triggeredBy, taskManager))) {
    return true;
  }

  // Inline scheduled executions run inside the recurring `workflow:<workflowId>:scheduled` task.
  // Only defer when that recurring task is currently executing *this* tick (matched via `taskRunAt`).
  if (
    triggeredBy === 'scheduled' &&
    execution.workflowId &&
    (await isScheduledTaskRunningThisTick(execution.workflowId, execution.taskRunAt, taskManager))
  ) {
    return true;
  }

  const cancelledAtMs = execution.cancelledAt ? Date.parse(execution.cancelledAt) : NaN;
  return Number.isFinite(cancelledAtMs) && nowMs - cancelledAtMs < ORPHANED_RUNNING_CANCEL_GRACE_MS;
};
