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
 * `workflow:scheduled` task. Covers inline runs (which have no workflow task of
 * their own) while giving their 500ms `refreshCancelState` loop ample time to
 * observe `cancelRequested` and finalize cancellation themselves.
 */
export const ORPHANED_RUNNING_CANCEL_GRACE_MS = 10_000;

const getScheduledWorkflowTaskId = (workflowId: string): string =>
  `workflow:${workflowId}:scheduled`;

/**
 * Decides whether `workflow-immediate-resume` (on `attempts === 1`) should defer
 * while an execution is still `RUNNING` so it does not collide with the initial
 * runner. Non-cancel resumes always defer; cancelled executions only defer while
 * their initial task is still present/active or within the inline-run grace window.
 */
export const shouldDeferResumeWhileRunning = async (
  execution: Pick<
    EsWorkflowExecution,
    'id' | 'workflowId' | 'triggeredBy' | 'cancelRequested' | 'cancelledAt'
  >,
  taskManager: Pick<TaskManagerStartContract, 'get'>,
  nowMs: number = Date.now()
): Promise<boolean> => {
  if (!execution.cancelRequested) {
    return true;
  }

  const triggeredBy = execution.triggeredBy || 'manual';
  const isScheduled = triggeredBy === 'scheduled';
  const initialTaskId = isScheduled
    ? execution.workflowId
      ? getScheduledWorkflowTaskId(execution.workflowId)
      : undefined
    : getWorkflowRunTaskId(execution.id, triggeredBy);

  if (initialTaskId) {
    try {
      const task = await taskManager.get(initialTaskId);
      if (!isScheduled) {
        // Any existing `workflow:run` task (idle awaiting retry, claiming, or running)
        // still owns the initial run; let it observe `cancelRequested` or run recovery.
        return true;
      }
      if (task.status === TaskStatus.Running || task.status === TaskStatus.Claiming) {
        return true;
      }
    } catch (error) {
      if (!SavedObjectsErrorHelpers.isNotFoundError(error)) {
        // Fail safe: if Task Manager cannot be read, assume the initial runner may still be alive.
        return true;
      }
    }
  }

  const cancelledAtMs = execution.cancelledAt ? Date.parse(execution.cancelledAt) : NaN;
  if (Number.isFinite(cancelledAtMs) && nowMs - cancelledAtMs < ORPHANED_RUNNING_CANCEL_GRACE_MS) {
    return true;
  }

  return false;
};
