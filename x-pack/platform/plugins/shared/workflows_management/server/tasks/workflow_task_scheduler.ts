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
} from '@kbn/task-manager-plugin/server';
import type { EsWorkflow } from '@kbn/workflows';
import { computeDefinitionHash } from '@kbn/workflows/server';
import { ConcurrentScheduleUpdateError } from './concurrent_schedule_update_error';
import { getReadableFrequency, getReadableInterval } from '../lib/rrule_logging_utils';
import type { WorkflowTrigger } from '../lib/schedule_utils';
import { convertWorkflowScheduleToTaskSchedule, getScheduledTriggers } from '../lib/schedule_utils';

const VERSION_CONFLICT_STATUS = 409;
const NOT_FOUND_STATUS = 404;

const getScheduledWorkflowTaskId = (workflowId: string) => `workflow:${workflowId}:scheduled`;

export interface WorkflowTaskSchedulerParams {
  workflowId: string;
  spaceId: string;
  schedule: { interval: string };
}

export class WorkflowTaskScheduler {
  constructor(
    private readonly logger: Logger,
    private readonly taskManager: TaskManagerStartContract
  ) {}

  /**
   * Schedules tasks for all scheduled triggers in a workflow.
   * A task that already exists is replaced by one for the stored yaml.
   */
  async scheduleWorkflowTasks(
    workflow: EsWorkflow,
    spaceId: string,
    request: KibanaRequest
  ): Promise<string[]> {
    const scheduledTriggers = getScheduledTriggers(workflow.definition?.triggers ?? []);
    const scheduledTaskIds: string[] = [];

    for (const trigger of scheduledTriggers) {
      try {
        const taskId = await this.scheduleWorkflowTask(
          workflow.id,
          spaceId,
          trigger,
          request,
          workflow.yaml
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
   * Schedules a single workflow task for a specific trigger, for `yaml`.
   * The task is recreated on every call: Task Manager writes the params, which carry the hash of
   * `yaml`, and the API key granted from `request` in one create, so the two always belong
   * together.
   */
  async scheduleWorkflowTask(
    workflowId: string,
    spaceId: string,
    trigger: WorkflowTrigger,
    request: KibanaRequest,
    yaml: string
  ): Promise<string> {
    const taskId = `workflow:${workflowId}:${trigger.type}`;
    const schedule = await this.convertScheduleOrRemoveTask(trigger, taskId);

    // Log RRule-specific scheduling details
    if ('rrule' in schedule && schedule.rrule) {
      const freqText = getReadableFrequency(schedule.rrule.freq);
      const intervalText = getReadableInterval(schedule.rrule.freq, schedule.rrule.interval);

      this.logger.debug(
        `RRule schedule created for workflow ${workflowId}: ${freqText} every ${schedule.rrule.interval} ${intervalText}`
      );
    }

    const existingTask = await this.getTaskIfExists(taskId);

    const taskInstance = {
      id: taskId,
      taskType: 'workflow:scheduled',
      schedule,
      params: {
        workflowId,
        spaceId,
        triggerType: trigger.type,
        definitionHash: computeDefinitionHash(yaml),
      },
      state: {
        lastRunAt: null,
        lastRunStatus: null,
        lastRunError: null,
      },
      scope: ['workflows'],
      enabled: true,
      // Keep the cadence of the task being replaced instead of restarting it from now. An unchanged
      // schedule keeps its next run, and a changed one counts from the last time the task was due.
      ...(existingTask
        ? {
            scheduledAt: existingTask.scheduledAt,
            runAt: isEqual(existingTask.schedule, schedule)
              ? existingTask.runAt
              : new Date(
                  calculateNextRunAtFromSchedule({ schedule, startDate: existingTask.scheduledAt })
                ),
          }
        : {}),
    };

    await this.taskManager.removeIfExists(taskId);
    try {
      // Use Task Manager's first-class API key support by passing the request.
      // Task Manager will automatically create and manage the API key for user context.
      const scheduledTask = await this.taskManager.schedule(taskInstance, { request });
      return scheduledTask.id;
    } catch (err) {
      if (
        SavedObjectsErrorHelpers.isConflictError(err) ||
        (err as { statusCode?: number }).statusCode === VERSION_CONFLICT_STATUS
      ) {
        // A concurrent save created the task first. It can stay when it is for the same yaml. A
        // task for another yaml would be skipped by every run until the next save, so the caller
        // decides whether this save is still the latest and replaces it.
        const winner = await this.getTaskIfExists(taskId);
        if (winner?.params?.definitionHash === computeDefinitionHash(yaml)) {
          this.logger.debug(
            `Scheduled task for workflow ${workflowId} was created by a concurrent save`
          );
          return taskId;
        }
        throw new ConcurrentScheduleUpdateError(workflowId);
      }
      throw err;
    }
  }

  /**
   * Converts the schedule of a trigger. A schedule that cannot be converted cannot run, so the task
   * of an earlier save is removed before the error is reported, instead of staying behind.
   */
  private async convertScheduleOrRemoveTask(trigger: WorkflowTrigger, taskId: string) {
    try {
      return convertWorkflowScheduleToTaskSchedule(trigger);
    } catch (error) {
      await this.taskManager.removeIfExists(taskId);
      throw error;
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

  /**
   * Moves a task from the hash of `previousYaml` to that of `nextYaml`, keeping its API key. For a
   * definition written by registered code, which has no request to refresh the task from. A task
   * whose hash is not that of `previousYaml` stays as it is. With `adoptUnbound` a task without a
   * hash is moved over too, which is only meant for definitions registered code writes entirely.
   */
  async rebindWorkflowTask(
    workflowId: string,
    previousYaml: string,
    nextYaml: string,
    { adoptUnbound = false }: { adoptUnbound?: boolean } = {}
  ): Promise<void> {
    const previousHash = computeDefinitionHash(previousYaml);
    const definitionHash = computeDefinitionHash(nextYaml);
    const { errors } = await this.taskManager.bulkUpdateParams(
      [getScheduledWorkflowTaskId(workflowId)],
      (params) =>
        params.definitionHash === previousHash ||
        (adoptUnbound && params.definitionHash === undefined)
          ? { ...params, definitionHash }
          : undefined
    );
    const failure = errors.find(({ statusCode }) => statusCode !== NOT_FOUND_STATUS);
    if (failure) {
      this.logger.warn(
        `Failed to rebind scheduled task for workflow ${workflowId}: ${failure.message}`
      );
    }
  }

  /** Unschedules the scheduled workflow task by deterministic task id. */
  async unscheduleWorkflowTasks(workflowId: string): Promise<void> {
    const taskId = getScheduledWorkflowTaskId(workflowId);

    try {
      await this.taskManager.removeIfExists(taskId);
    } catch (error) {
      this.logger.error(`Failed to unschedule tasks for workflow ${workflowId}: ${error}`);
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
    request: KibanaRequest
  ): Promise<void> {
    await this.scheduleWorkflowTasks(workflow, spaceId, request);
  }
}
