/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Observable, Subscription } from 'rxjs';
import { switchMap } from 'rxjs';

import { schema } from '@kbn/config-schema';
import type { Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type {
  ConcreteTaskInstance,
  IntervalSchedule,
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { TaskCost, TaskPriority, TaskStatus } from '@kbn/task-manager-plugin/server';

import type {
  StaleBindingReaper,
  StaleBindingReaperResult,
  StaleBindingReaperState,
} from './stale_binding_reaper';
import type { OnlineStatusRetryScheduler } from '../../elasticsearch';
import { createOnlineStatusTaskRunner } from '../../elasticsearch';
import { getDetailedErrorMessage } from '../../errors';

export const SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE = 'service_account_binding_cleanup';

/** The task's ID. There is one task per cluster. */
const TASK_ID = SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE;

/** The sort key to resume the pass in progress after. See {@link StaleBindingReaperState}. */
const stateSchemaV1 = schema.object({
  afterKey: schema.maybe(schema.string()),
});

const EMPTY_STATE: StaleBindingReaperState = {};

/**
 * The statuses `bulkUpdateSchedules` updates with `includeRunningTasks`. Task Manager does not
 * claim a task with any other status.
 */
const UPDATABLE_STATUSES: ReadonlySet<TaskStatus> = new Set([
  TaskStatus.Idle,
  TaskStatus.Claiming,
  TaskStatus.Running,
]);

/**
 * The Task Manager task that runs the {@link StaleBindingReaper} on a schedule. It is registered
 * whether or not service accounts are enabled, so a task left from a deployment that once enabled
 * them still has a definition to run. It is only scheduled when they are enabled, and a run does
 * nothing while they are not.
 */
export class StaleBindingCleanupTask {
  private readonly logger: Logger;
  private reaper?: StaleBindingReaper;
  private isAvailable: () => boolean = () => false;
  private statusSubscription?: Subscription;

  constructor(logger: Logger) {
    this.logger = logger;
  }

  setup({ taskManager }: { taskManager: TaskManagerSetupContract }): void {
    taskManager.registerTaskDefinitions({
      [SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE]: {
        title: 'Remove stale service account workload bindings',
        description:
          'Removes workload bindings whose service account or workload no longer exists.',
        // A run stops starting work after two minutes, then waits for the deletes it already sent.
        timeout: '5m',
        cost: TaskCost.Normal,
        priority: TaskPriority.Maintenance,
        stateSchemaByVersion: {
          1: {
            schema: stateSchemaV1,
            up: (state: Record<string, unknown>) => ({ afterKey: state.afterKey }),
          },
        },
        createTaskRunner: ({ taskInstance, signal }) => ({
          run: async () => {
            const state = stateSchemaV1.validate(taskInstance.state ?? {});
            const result = await this.runOnce(state, signal);
            return { ...result, state: { ...result.state } };
          },
        }),
      },
    });
  }

  /**
   * Hands the task its reaper and schedules it once Elasticsearch is available. Pass no reaper
   * when service accounts are disabled: the task is then not scheduled, and a run already
   * scheduled does nothing. `isAvailable` is checked before every run, since the license and the
   * encryption key decide whether bindings can be read at all.
   */
  start({
    taskManager,
    reaper,
    isAvailable,
    interval,
    online$,
  }: {
    taskManager: TaskManagerStartContract;
    reaper?: StaleBindingReaper;
    isAvailable: () => boolean;
    interval: string;
    online$: Observable<OnlineStatusRetryScheduler>;
  }): void {
    this.reaper = reaper;
    this.isAvailable = isAvailable;
    if (!reaper) {
      return;
    }

    this.statusSubscription = online$
      .pipe(switchMap(createOnlineStatusTaskRunner(() => this.schedule(taskManager, interval))))
      .subscribe();
  }

  async stop(): Promise<void> {
    this.statusSubscription?.unsubscribe();
    this.statusSubscription = undefined;
    await this.reaper?.stop();
  }

  /**
   * Returns the reaper's checkpoint, with the error of a retryable failure. Any other error is
   * thrown to Task Manager, which records a failed run and keeps the stored state.
   */
  private async runOnce(
    state: StaleBindingReaperState,
    signal: AbortSignal
  ): Promise<StaleBindingReaperResult> {
    if (!this.reaper) {
      this.logger.debug('Service accounts are not enabled, skipping the stale binding cleanup.');
      return { state };
    }
    if (!this.isAvailable()) {
      this.logger.debug(
        'Security is disabled or saved object encryption is not available, skipping the stale binding cleanup.'
      );
      return { state };
    }

    const result = await this.reaper.run(state, signal);
    if (result.error) {
      // Task Manager records the failed run but does not log it.
      this.logger.warn(
        `The stale binding cleanup run failed and continues from its last checkpoint on the next run: ${getDetailedErrorMessage(
          result.error
        )}`
      );
    }
    return result;
  }

  /**
   * Makes sure the task exists and has the configured interval, without recreating it. Rejects so
   * the online status retry tries again, unless the task has a status a retry cannot change.
   */
  private async schedule(taskManager: TaskManagerStartContract, interval: string): Promise<void> {
    try {
      const schedule = { interval };
      const task =
        (await this.findTask(taskManager)) ?? (await this.createTask(taskManager, schedule));

      if (!UPDATABLE_STATUSES.has(task.status)) {
        // Task Manager neither runs nor updates a task with this status, so a retry would fail the
        // same way every few seconds.
        this.logger.error(
          `The stale binding cleanup will not run, because its task has status [${task.status}].`
        );
        return;
      }

      if (task.schedule?.interval !== interval) {
        // Unlike `ensureScheduled`, this also updates a claimed or running task. Task Manager then
        // computes the next run from the new interval when the current run ends.
        const { tasks, errors } = await taskManager.bulkUpdateSchedules([TASK_ID], schedule, {
          includeRunningTasks: true,
        });
        // Task Manager returns nothing, or a conflict, when the task changed after we read it. The
        // usual cause is another node applying the same interval first, so read it again before
        // calling this a failure.
        if (!tasks.some(({ id }) => id === TASK_ID)) {
          const current = await this.findTask(taskManager);
          if (current?.schedule?.interval !== interval) {
            throw new Error(
              errors.length > 0
                ? `Task Manager refused the schedule update: ${JSON.stringify(errors[0].error)}`
                : `Task Manager skipped the schedule update from interval [${task.schedule?.interval}].`
            );
          }
        }
      }
      this.logger.debug(`Scheduled the stale binding cleanup to run every ${interval}.`);
    } catch (e) {
      this.logger.error(
        `Failed to schedule the stale binding cleanup: ${getDetailedErrorMessage(e)}`
      );
      throw e;
    }
  }

  private async findTask(
    taskManager: TaskManagerStartContract
  ): Promise<ConcreteTaskInstance | undefined> {
    try {
      return await taskManager.get(TASK_ID);
    } catch (e) {
      if (SavedObjectsErrorHelpers.isNotFoundError(e)) {
        return undefined;
      }
      throw e;
    }
  }

  /** Creates the task and reads it back, since another node may have created it first. */
  private async createTask(
    taskManager: TaskManagerStartContract,
    schedule: IntervalSchedule
  ): Promise<ConcreteTaskInstance> {
    await taskManager.ensureScheduled({
      id: TASK_ID,
      taskType: SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE,
      scope: ['security'],
      schedule,
      params: {},
      state: EMPTY_STATE,
    });
    return await taskManager.get(TASK_ID);
  }
}
