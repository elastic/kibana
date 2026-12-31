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
  type ConcreteTaskInstance,
  type TaskManagerStartContract,
  TaskStatus,
} from '@kbn/task-manager-plugin/server';
import { type EsWorkflow, findRunAsMode } from '@kbn/workflows';
import { computeDefinitionBinding, type OwnerCredentialParams } from '@kbn/workflows/server';
import { ConcurrentScheduleUpdateError } from './concurrent_schedule_update_error';
import { getReadableFrequency, getReadableInterval } from '../lib/rrule_logging_utils';
import type { WorkflowTrigger } from '../lib/schedule_utils';
import { convertWorkflowScheduleToTaskSchedule, getScheduledTriggers } from '../lib/schedule_utils';

const VERSION_CONFLICT_STATUS = 409;
const NOT_FOUND_STATUS = 404;

const getScheduledWorkflowTaskId = (workflowId: string) => `workflow:${workflowId}:scheduled`;

type ScheduleBinding = { definitionHash: string } & (
  | { request: KibanaRequest }
  | Pick<OwnerCredentialParams, 'workflowUid' | 'activationId'>
);

/** Owner schedules pin the activation instead of storing a credential from the editor. */
export const getScheduleBinding = (
  workflow: Pick<EsWorkflow, 'definition' | 'workflowUid' | 'run_as_activation_id'>,
  definitionHash: string,
  request: KibanaRequest
): ScheduleBinding =>
  findRunAsMode(workflow.definition?.settings?.run_as ?? '') === 'owner'
    ? getOwnerScheduleBinding(workflow, definitionHash)
    : { definitionHash, request };

const getOwnerScheduleBinding = (
  {
    workflowUid,
    run_as_activation_id: activationId,
  }: Pick<EsWorkflow, 'workflowUid' | 'run_as_activation_id'>,
  definitionHash: string
): ScheduleBinding => {
  if (!workflowUid || !activationId) {
    throw new Error('Cannot schedule a workflow without its owner activation.');
  }
  return { definitionHash, workflowUid, activationId };
};

const matchesBinding = (workflow: EsWorkflow, binding: ScheduleBinding): boolean => {
  if (computeDefinitionBinding(workflow) !== binding.definitionHash) return false;
  if (findRunAsMode(workflow.definition?.settings?.run_as ?? '') !== 'owner')
    return 'request' in binding;
  return (
    !('request' in binding) &&
    binding.workflowUid === workflow.workflowUid &&
    binding.activationId === workflow.run_as_activation_id
  );
};

const getActiveTrigger = (workflow: EsWorkflow | null): WorkflowTrigger | undefined => {
  if (!workflow?.enabled || !workflow.valid || workflow.deleted_at) return;
  return getScheduledTriggers(workflow.definition?.triggers ?? [])[0];
};

export interface WorkflowTaskSchedulerParams {
  workflowId: string;
  spaceId: string;
  schedule: { interval: string };
}

export class WorkflowTaskScheduler {
  constructor(
    private readonly logger: Logger,
    private readonly taskManager: TaskManagerStartContract,
    private readonly getWorkflow: (id: string, spaceId: string) => Promise<EsWorkflow | null>
  ) {}

  /**
   * Schedules tasks for all scheduled triggers in a workflow.
   * A task that already exists is replaced by one for the stored definition.
   */
  async scheduleWorkflowTasks(
    workflow: EsWorkflow,
    spaceId: string,
    request: KibanaRequest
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
          getScheduleBinding(workflow, definitionHash, request)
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

  /** Recreate the task so the definition and its credential or activation always change together. */
  async scheduleWorkflowTask(
    workflowId: string,
    spaceId: string,
    trigger: WorkflowTrigger,
    binding: ScheduleBinding
  ): Promise<string> {
    // Even a successful replacement may have removed a newer save's task. Only an Owner
    // schedule can be reconstructed without that writer's request.
    let target = { trigger, binding };
    for (let attempt = 0; attempt < 3; attempt++) {
      const task = await this.replaceWorkflowTask(
        workflowId,
        spaceId,
        target.trigger,
        target.binding
      );
      const latest = await this.getWorkflow(workflowId, spaceId);
      const scheduled = getActiveTrigger(latest);
      if (!latest || !scheduled) {
        // A disable can finish while schedule() is in flight. Do not clean up a newer writer's task.
        const current = await this.getTaskIfExists(task.id);
        if (current && task.version && current.version === task.version) {
          await this.taskManager.removeIfExists(task.id);
        } else if (current) {
          this.logger.warn(
            `Scheduled task ${task.id} changed while the workflow was unscheduled. Check its current schedule.`
          );
        }
        return task.id;
      }
      if (matchesBinding(latest, target.binding)) return task.id;
      if (findRunAsMode(latest.definition?.settings?.run_as ?? '') !== 'owner') break;
      target = {
        trigger: scheduled,
        binding: getOwnerScheduleBinding(latest, computeDefinitionBinding(latest)),
      };
    }
    this.logger.warn(
      `Scheduled task for workflow ${workflowId} in space ${spaceId} no longer matches the saved workflow. Save the workflow again to refresh its schedule.`
    );
    throw new ConcurrentScheduleUpdateError(workflowId);
  }

  private async assertScheduleCurrent(
    workflowId: string,
    spaceId: string,
    binding: ScheduleBinding
  ) {
    const latest = await this.getWorkflow(workflowId, spaceId);
    if (!latest || !getActiveTrigger(latest) || !matchesBinding(latest, binding)) {
      throw new ConcurrentScheduleUpdateError(workflowId);
    }
  }

  private async replaceWorkflowTask(
    workflowId: string,
    spaceId: string,
    trigger: WorkflowTrigger,
    binding: ScheduleBinding
  ): Promise<ConcreteTaskInstance> {
    const { definitionHash } = binding;
    const owner = 'request' in binding ? undefined : binding;
    const taskId = `workflow:${workflowId}:${trigger.type}`;
    const existingTask = await this.getTaskIfExists(taskId);
    // Read after the task lookup, before either removal path, including invalid schedules.
    await this.assertScheduleCurrent(workflowId, spaceId, binding);
    const schedule = await this.convertScheduleOrRemoveTask(trigger, taskId);

    // Log RRule-specific scheduling details
    if ('rrule' in schedule && schedule.rrule) {
      const freqText = getReadableFrequency(schedule.rrule.freq);
      const intervalText = getReadableInterval(schedule.rrule.freq, schedule.rrule.interval);

      this.logger.debug(
        `RRule schedule created for workflow ${workflowId}: ${freqText} every ${schedule.rrule.interval} ${intervalText}`
      );
    }

    // Removed before anything else can fail on this save's schedule: the next run is calculated
    // below, and a schedule that cannot be calculated must not leave the earlier task behind.
    await this.taskManager.removeIfExists(taskId);

    const taskInstance = {
      id: taskId,
      taskType: 'workflow:scheduled',
      schedule,
      params: {
        workflowId,
        spaceId,
        triggerType: trigger.type,
        definitionHash,
        ...(owner && { workflowUid: owner.workflowUid, activationId: owner.activationId }),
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

    try {
      const scheduledTask = await this.taskManager.schedule(
        taskInstance,
        'request' in binding ? { request: binding.request } : undefined
      );
      return scheduledTask;
    } catch (err) {
      if (
        SavedObjectsErrorHelpers.isConflictError(err) ||
        (err as { statusCode?: number }).statusCode === VERSION_CONFLICT_STATUS
      ) {
        // A concurrent save created the task first. It can stay when it is bound to the same
        // definition. A task bound to another one would be skipped by every run until the next
        // save, so the caller decides whether this save is still the latest and replaces it.
        const winner = await this.getTaskIfExists(taskId);
        if (
          winner?.params?.definitionHash === definitionHash &&
          winner.params.workflowUid === owner?.workflowUid &&
          winner.params.activationId === owner?.activationId
        ) {
          this.logger.debug(
            `Scheduled task for workflow ${workflowId} was created by a concurrent save`
          );
          return winner;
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

  /** Replaces the scheduled tasks of a workflow with ones for its stored YAML. */
  async updateWorkflowTasks(
    workflow: EsWorkflow,
    spaceId: string,
    request: KibanaRequest
  ): Promise<void> {
    await this.scheduleWorkflowTasks(workflow, spaceId, request);
  }
}
