/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { chunk } from 'lodash';
import pMap from 'p-map';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import type { EsWorkflow } from '@kbn/workflows';
import type { ScheduledWorkflowTaskParams } from '@kbn/workflows/server';
import { scheduledWorkflowTaskParamsSchema } from '@kbn/workflows/server';
import { getReadableFrequency, getReadableInterval } from '../lib/rrule_logging_utils';
import type { WorkflowTrigger } from '../lib/schedule_utils';
import { convertWorkflowScheduleToTaskSchedule, getScheduledTriggers } from '../lib/schedule_utils';

const VERSION_CONFLICT_STATUS = 409;
const NOT_FOUND_STATUS = 404;
/** Conditional removal reads and deletes each task, so a large batch is bounded. */
const CONDITIONAL_UNSCHEDULE_CONCURRENCY = 10;
/** Tasks looked up in one request when deciding which ones to remove. */
const TASK_LOOKUP_BATCH_SIZE = 100;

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
   * Uses idempotent scheduling: if a task already exists, its schedule is updated in place.
   */
  async scheduleWorkflowTasks(
    workflow: EsWorkflow,
    spaceId: string,
    request: KibanaRequest,
    shouldUpdate?: () => Promise<boolean>
  ): Promise<string[]> {
    const { scheduledRevision } = workflow;
    if (!scheduledRevision) {
      throw new Error('Cannot schedule a workflow without a saved revision');
    }
    const scheduledTriggers = getScheduledTriggers(workflow.definition?.triggers ?? []);
    const scheduledTaskIds: string[] = [];

    for (const trigger of scheduledTriggers) {
      try {
        const taskId = await this.scheduleWorkflowTask(
          workflow.id,
          spaceId,
          trigger,
          request,
          scheduledRevision,
          shouldUpdate
        );
        scheduledTaskIds.push(taskId);
        this.logger.debug(
          `Scheduled workflow task for workflow ${workflow.id}, trigger ${trigger.type}, task ID: ${taskId}`
        );
      } catch (error) {
        this.logger.error(
          `Failed to schedule workflow task for workflow ${workflow.id}, trigger ${trigger.type}: ${error}`
        );
        throw error;
      }
    }

    return scheduledTaskIds;
  }

  /**
   * Schedules a single workflow task for a specific trigger.
   * Updates the schedule, revision, and credential together when the task already exists.
   */
  async scheduleWorkflowTask(
    workflowId: string,
    spaceId: string,
    trigger: WorkflowTrigger,
    request: KibanaRequest,
    scheduledRevision: string,
    shouldUpdate?: () => Promise<boolean>
  ): Promise<string> {
    const schedule = convertWorkflowScheduleToTaskSchedule(trigger);
    const taskId = `workflow:${workflowId}:${trigger.type}`;

    // Log RRule-specific scheduling details
    if ('rrule' in schedule && schedule.rrule) {
      const freqText = getReadableFrequency(schedule.rrule.freq);
      const intervalText = getReadableInterval(schedule.rrule.freq, schedule.rrule.interval);

      this.logger.debug(
        `RRule schedule created for workflow ${workflowId}: ${freqText} every ${schedule.rrule.interval} ${intervalText}`
      );
    }

    const taskInstance = {
      id: taskId,
      taskType: 'workflow:scheduled',
      schedule,
      params: scheduledWorkflowTaskParamsSchema.validate({
        workflowId,
        spaceId,
        triggerType: 'scheduled',
        scheduledRevision,
      } satisfies ScheduledWorkflowTaskParams),
      state: {
        lastRunAt: null,
        lastRunStatus: null,
        lastRunError: null,
      },
      scope: ['workflows'],
      enabled: true,
    };

    if (shouldUpdate && !(await shouldUpdate())) {
      return taskId;
    }

    try {
      // Use Task Manager's first-class API key support by passing the request.
      // Task Manager will automatically create and manage the API key for user context.
      const scheduledTask = await this.taskManager.schedule(taskInstance, { request });

      return scheduledTask.id;
    } catch (err) {
      if ((err as { statusCode?: number }).statusCode === VERSION_CONFLICT_STATUS) {
        const result = await this.taskManager.bulkUpdateSchedules([taskId], schedule, {
          request,
          regenerateApiKey: true,
          includeRunningTasks: true,
          restartFailedTasks: true,
          taskParams: taskInstance.params,
          ...(shouldUpdate ? { shouldUpdate } : {}),
        });
        if (result.tasks.some((task) => task.id === taskId)) {
          return taskId;
        }
        if (shouldUpdate && !(await shouldUpdate())) {
          return taskId;
        }
        const taskError = result.errors[0]?.error;
        if (taskError?.statusCode === NOT_FOUND_STATUS) {
          const scheduledTask = await this.taskManager.schedule(taskInstance, { request });
          return scheduledTask.id;
        }
        throw new Error(
          `Failed to refresh workflow task "${taskId}": ${
            taskError?.message ?? 'task update skipped'
          }`
        );
      }
      throw err;
    }
  }

  /** Unschedules the scheduled workflow task by deterministic task id. */
  async unscheduleWorkflowTasks(
    workflowId: string,
    shouldRemove?: () => Promise<boolean>
  ): Promise<void> {
    const taskId = getScheduledWorkflowTaskId(workflowId);

    try {
      await (shouldRemove
        ? this.taskManager.removeIfExists(taskId, shouldRemove)
        : this.taskManager.removeIfExists(taskId));
    } catch (error) {
      this.logger.error(`Failed to unschedule tasks for workflow ${workflowId}: ${error}`);
      throw error;
    }
  }

  /**
   * The workflows, out of these, that have a scheduled task. Most workflows of a large page have
   * none, so this is one lookup per batch instead of one per workflow. A batch that cannot be
   * looked up counts as having all its tasks, since removing a task that is not there is harmless.
   */
  private async findWorkflowsWithTasks(workflowIds: string[]): Promise<string[]> {
    const found: string[] = [];
    for (const batch of chunk(workflowIds, TASK_LOOKUP_BATCH_SIZE)) {
      try {
        const results = await this.taskManager.bulkGet(batch.map(getScheduledWorkflowTaskId));
        const existing = new Set(
          results.flatMap((result) => (result.tag === 'ok' ? [result.value.id] : []))
        );
        found.push(...batch.filter((id) => existing.has(getScheduledWorkflowTaskId(id))));
      } catch (error) {
        this.logger.warn(
          `Failed to look up scheduled tasks for ${batch.length} workflows: ${error}`
        );
        found.push(...batch);
      }
    }
    return found;
  }

  /**
   * Unschedules scheduled workflow tasks for multiple workflows via bulkRemove. With
   * `shouldRemove`, each task is instead removed on its own, and only while the condition still
   * holds when Task Manager is about to delete it, so a task refreshed in the meantime survives.
   */
  async bulkUnscheduleWorkflowTasks(
    workflowIds: string[],
    shouldRemove?: (workflowId: string) => Promise<boolean>
  ): Promise<void> {
    if (workflowIds.length === 0) {
      return;
    }

    if (shouldRemove) {
      await pMap(
        await this.findWorkflowsWithTasks(workflowIds),
        async (workflowId) => {
          try {
            await this.taskManager.removeIfExists(getScheduledWorkflowTaskId(workflowId), () =>
              shouldRemove(workflowId)
            );
          } catch (error) {
            this.logger.warn(
              `Failed to unschedule tasks for deleted workflow ${workflowId}: ${error}`
            );
          }
        },
        { concurrency: CONDITIONAL_UNSCHEDULE_CONCURRENCY }
      );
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
   * Updates scheduled tasks when a workflow is updated.
   * Uses idempotent scheduling (create-or-update) instead of a non-atomic delete-then-create
   * pattern. This prevents the task from being permanently lost if the create step fails
   * after the delete step succeeds.
   */
  async updateWorkflowTasks(
    workflow: EsWorkflow,
    spaceId: string,
    request: KibanaRequest,
    shouldUpdate?: () => Promise<boolean>
  ): Promise<void> {
    // Schedule tasks idempotently — creates new tasks or updates existing ones in place.
    // No need to unschedule first since scheduleWorkflowTask handles 409 conflicts gracefully.
    await this.scheduleWorkflowTasks(workflow, spaceId, request, shouldUpdate);
  }
}
