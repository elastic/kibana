/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  calculateNextRunAtFromSchedule,
  type TaskManagerStartContract,
  TaskStatus,
} from '@kbn/task-manager-plugin/server';
import type { EsWorkflow } from '@kbn/workflows';
import { computeDefinitionBinding } from '@kbn/workflows/server';
import { ConcurrentScheduleUpdateError } from './concurrent_schedule_update_error';
import { getReadableFrequency, getReadableInterval } from '../lib/rrule_logging_utils';
import type { WorkflowTrigger } from '../lib/schedule_utils';
import { convertWorkflowScheduleToTaskSchedule, getScheduledTriggers } from '../lib/schedule_utils';

const VERSION_CONFLICT_STATUS = 409;
const NOT_FOUND_STATUS = 404;

const getScheduledWorkflowTaskId = (workflowId: string) => `workflow:${workflowId}:scheduled`;

const isVersionConflictError = (error: unknown): boolean =>
  (error instanceof Error && SavedObjectsErrorHelpers.isConflictError(error)) ||
  (typeof error === 'object' &&
    error !== null &&
    'statusCode' in error &&
    (error as { statusCode?: number }).statusCode === VERSION_CONFLICT_STATUS);

export interface WorkflowTaskSchedulerParams {
  workflowId: string;
  spaceId: string;
  schedule: { interval: string };
}

export interface ScheduleWorkflowTaskOptions {
  /**
   * Re-checks whether this save is still the latest persisted workflow definition.
   * Evaluated after reading any existing task (before removing it) and again after scheduling,
   * so a superseded save never removes a newer save's task or leaves an orphaned task behind.
   */
  isStillCurrent?: () => Promise<boolean>;
}

export class WorkflowTaskScheduler {
  constructor(
    private readonly logger: Logger,
    private readonly taskManager: TaskManagerStartContract
  ) {}

  /**
   * Schedules tasks for all scheduled triggers in a workflow.
   * A task that already exists is replaced by one for the stored definition.
   */
  async scheduleWorkflowTasks(
    workflow: EsWorkflow,
    spaceId: string,
    request: KibanaRequest,
    options?: ScheduleWorkflowTaskOptions
  ): Promise<string[]> {
    const scheduledTriggers = getScheduledTriggers(workflow.definition?.triggers ?? []);
    const scheduledTaskIds: string[] = [];
    const definitionHash = computeDefinitionBinding(workflow);

    for (const trigger of scheduledTriggers) {
      try {
        const taskId = await this.scheduleWorkflowTask(
          workflow.id,
          spaceId,
          trigger,
          request,
          definitionHash,
          options
        );
        scheduledTaskIds.push(taskId);
        this.logger.debug(
          `Scheduled workflow task for workflow ${workflow.id}, trigger ${trigger.type}, task ID: ${taskId}`
        );
      } catch (error) {
        if (!(error instanceof ConcurrentScheduleUpdateError)) {
          this.logger.error(
            `Failed to schedule workflow task for workflow ${workflow.id}, trigger ${trigger.type}: ${error}`
          );
        }
        throw error;
      }
    }

    return scheduledTaskIds;
  }

  /**
   * Schedules a single workflow task for a specific trigger, bound to `definitionHash`
   * (see `computeDefinitionBinding`).
   * The task is recreated on every call: Task Manager writes the params, which carry
   * `definitionHash`, and the API key granted from `request` in one create, so the two always
   * belong together.
   */
  async scheduleWorkflowTask(
    workflowId: string,
    spaceId: string,
    trigger: WorkflowTrigger,
    request: KibanaRequest,
    definitionHash: string,
    options?: ScheduleWorkflowTaskOptions
  ): Promise<string> {
    const taskId = `workflow:${workflowId}:${trigger.type}`;
    const isStillCurrent = options?.isStillCurrent;
    const schedule = await this.convertScheduleOrRemoveTask(trigger, taskId, isStillCurrent);

    // Log RRule-specific scheduling details
    if ('rrule' in schedule && schedule.rrule) {
      const freqText = getReadableFrequency(schedule.rrule.freq);
      const intervalText = getReadableInterval(schedule.rrule.freq, schedule.rrule.interval);

      this.logger.debug(
        `RRule schedule created for workflow ${workflowId}: ${freqText} every ${schedule.rrule.interval} ${intervalText}`
      );
    }

    const existingTask = await this.getTaskIfExists(taskId);

    // Confirm this save is still the latest *after* reading `existingTask`: any newer save writes
    // the workflow document before touching Task Manager, so if we are still current now,
    // `existingTask` cannot belong to a newer save.
    if (isStillCurrent && !(await isStillCurrent())) {
      this.logger.debug(
        `Skipping schedule update for workflow ${workflowId}: superseded by a newer save`
      );
      return taskId;
    }

    // Removed before anything else can fail on this save's schedule: the next run is calculated
    // below, and a schedule that cannot be calculated must not leave the earlier task behind.
    // Only remove when a task existed at read time, bound to its version so a concurrent newer
    // save's task is never deleted.
    if (existingTask) {
      try {
        await this.removeTaskIfExists(taskId, existingTask.version);
      } catch (err) {
        if (isVersionConflictError(err)) {
          throw new ConcurrentScheduleUpdateError(workflowId);
        }
        throw err;
      }
    }

    const taskInstance = {
      id: taskId,
      taskType: 'workflow:scheduled',
      schedule,
      params: {
        workflowId,
        spaceId,
        triggerType: trigger.type,
        definitionHash,
      },
      state: {
        lastRunAt: null,
        lastRunStatus: null,
        lastRunError: null,
      },
      scope: ['workflows'],
      enabled: true,
      // Keep the cadence of the task being replaced instead of restarting it from now. An idle task
      // with an unchanged schedule keeps its next run. For any other task `runAt` is the occurrence
      // being run, so the next one counts from the last time the task was due.
      ...(existingTask
        ? {
            scheduledAt: existingTask.scheduledAt,
            runAt:
              existingTask.status === TaskStatus.Idle && isEqual(existingTask.schedule, schedule)
                ? existingTask.runAt
                : new Date(
                    calculateNextRunAtFromSchedule({
                      schedule,
                      startDate: existingTask.scheduledAt,
                    })
                  ),
          }
        : {}),
    };

    let scheduledTask;
    try {
      // Use Task Manager's first-class API key support by passing the request.
      // Task Manager will automatically create and manage the API key for user context.
      scheduledTask = await this.taskManager.schedule(taskInstance, { request });
    } catch (err) {
      if (isVersionConflictError(err)) {
        // A concurrent save created the task first. It can stay when it is bound to the same
        // definition. A task bound to another one would be skipped by every run until the next
        // save, so the caller decides whether this save is still the latest and replaces it.
        const winner = await this.getTaskIfExists(taskId);
        if (winner?.params?.definitionHash === definitionHash) {
          this.logger.debug(
            `Scheduled task for workflow ${workflowId} was created by a concurrent save`
          );
          return taskId;
        }
        throw new ConcurrentScheduleUpdateError(workflowId);
      }
      throw err;
    }

    // If a newer save (for example, disabling or deleting the workflow) committed while we were
    // scheduling, remove the task we just created using its exact version so we never touch a
    // newer save's task.
    if (isStillCurrent && !(await isStillCurrent())) {
      await this.removeOwnSupersededTask(taskId, scheduledTask.version);
    }

    return scheduledTask.id;
  }

  /**
   * Converts the schedule of a trigger. A schedule that cannot be converted cannot run, so the task
   * of an earlier save is removed before the error is reported, instead of staying behind.
   */
  private async convertScheduleOrRemoveTask(
    trigger: WorkflowTrigger,
    taskId: string,
    isStillCurrent?: () => Promise<boolean>
  ) {
    try {
      return convertWorkflowScheduleToTaskSchedule(trigger);
    } catch (error) {
      if (!isStillCurrent) {
        await this.taskManager.removeIfExists(taskId);
      } else {
        const existingTask = await this.getTaskIfExists(taskId);
        if (existingTask && (await isStillCurrent())) {
          try {
            await this.removeTaskIfExists(taskId, existingTask.version);
          } catch (removeErr) {
            if (!isVersionConflictError(removeErr)) {
              throw removeErr;
            }
          }
        }
      }
      throw error;
    }
  }

  private async removeTaskIfExists(taskId: string, version?: string): Promise<void> {
    if (version !== undefined) {
      await this.taskManager.removeIfExists(taskId, { version });
    } else {
      await this.taskManager.removeIfExists(taskId);
    }
  }

  private async removeOwnSupersededTask(taskId: string, version?: string): Promise<void> {
    if (version === undefined) {
      return;
    }
    try {
      await this.taskManager.removeIfExists(taskId, { version });
    } catch (err) {
      if (isVersionConflictError(err)) {
        return;
      }
      throw err;
    }
  }

  /** Reads a task, or resolves to `undefined` when there is none. */
  private async getTaskIfExists(taskId: string) {
    // Task Manager throws the saved objects error as it is, so it is told apart the way Task
    // Manager does it. It has no `statusCode` of its own.
    return await this.taskManager.get(taskId).catch((error) => {
      if (SavedObjectsErrorHelpers.isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    });
  }

  /** Unschedules the scheduled workflow task by deterministic task id. */
  async unscheduleWorkflowTasks(
    workflowId: string,
    options?: ScheduleWorkflowTaskOptions
  ): Promise<void> {
    const taskId = getScheduledWorkflowTaskId(workflowId);
    const isStillCurrent = options?.isStillCurrent;

    try {
      if (!isStillCurrent) {
        await this.taskManager.removeIfExists(taskId);
        return;
      }

      const existingTask = await this.getTaskIfExists(taskId);
      if (!existingTask) {
        return;
      }
      if (!(await isStillCurrent())) {
        this.logger.debug(
          `Skipping unschedule for workflow ${workflowId}: superseded by a newer save`
        );
        return;
      }

      try {
        await this.removeTaskIfExists(taskId, existingTask.version);
      } catch (err) {
        if (isVersionConflictError(err)) {
          throw new ConcurrentScheduleUpdateError(workflowId);
        }
        throw err;
      }
    } catch (error) {
      if (!(error instanceof ConcurrentScheduleUpdateError)) {
        this.logger.error(`Failed to unschedule tasks for workflow ${workflowId}: ${error}`);
      }
      throw error;
    }
  }

  /** Unschedules scheduled workflow tasks for multiple workflows via bulkRemove. */
  async bulkUnscheduleWorkflowTasks(workflowIds: string[]): Promise<void> {
    if (workflowIds.length === 0) {
      return;
    }

    const taskIdToWorkflowId = new Map(
      workflowIds.map((workflowId) => [getScheduledWorkflowTaskId(workflowId), workflowId] as const)
    );
    const taskIds = [...taskIdToWorkflowId.keys()];

    try {
      const bulkRemoveResult = await this.taskManager.bulkRemove(taskIds);
      const failedRemovals = bulkRemoveResult.statuses.filter(
        (status) => !status.success && status.error?.statusCode !== NOT_FOUND_STATUS
      );

      for (const status of failedRemovals) {
        const workflowId = taskIdToWorkflowId.get(status.id) ?? status.id;
        this.logger.warn(
          `Failed to unschedule tasks for deleted workflow ${workflowId}: ${
            status.error?.statusCode ?? 'unknown status'
          }: ${status.error?.message ?? 'unknown error'}`
        );
      }
    } catch (error) {
      this.logger.error(`Failed to bulk unschedule workflow tasks: ${error}`);
    }
  }

  /**
   * Replaces the scheduled tasks of a workflow with ones for its stored yaml, created from
   * `request`.
   */
  async updateWorkflowTasks(
    workflow: EsWorkflow,
    spaceId: string,
    request: KibanaRequest,
    options?: ScheduleWorkflowTaskOptions
  ): Promise<void> {
    await this.scheduleWorkflowTasks(workflow, spaceId, request, options);
  }
}
