/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import pMap from 'p-map';
import { chunk, flatten, omit } from 'lodash';
import agent from 'elastic-apm-node';
import type { Logger } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { isEqual } from 'lodash';
import type { Middleware } from './lib/middleware';
import { parseIntervalAsMillisecond } from './lib/intervals';
import {
  TaskStatus,
  type TaskPriority,
  type ApiKeyOptions,
  type ConcreteTaskInstance,
  type IntervalSchedule,
  type RruleSchedule,
  type ScheduleOptions,
  type TaskCredential,
  type TaskInstanceWithDeprecatedFields,
  type TaskInstanceWithId,
} from './task';
import type { TaskStore } from './task_store';
import { ensureDeprecatedFieldsAreCorrected } from './lib/correct_deprecated_fields';
import { MAX_RETRIES, retryableBulkUpdate } from './lib/retryable_bulk_update';
import { isErr, isOk } from './lib/result_type';
import type { ErrorOutput } from './lib/bulk_operation_buffer';
import { calculateNextRunAtFromSchedule } from './lib/get_next_run_at';
import { TaskAlreadyRunningError } from './lib/errors';
import type { TaskPollingLifecycle } from './polling_lifecycle';
import type { TaskTypeDictionary } from './task_type_dictionary';
import { getExecutionId } from './lib/get_execution_id';
import { credentialMatchesRunAs } from './lib/service_account_credential';
import type { TaskManagerClaimNudgeService } from './claim_nudge/claim_nudge_service';
import {
  EnsureScheduledOffsetMs,
  EnsureScheduledResetThresholdSecs,
  MaxEnsureScheduledOffsetSecs,
} from './constants';
import {
  taskManagerClaimNudgeTelemetry,
  type ClaimNudgeSource,
} from './otel/claim_nudge_telemetry';

const scheduleOptionsToStoreApiKeyOptions = (
  options?: ScheduleOptions
): ApiKeyOptions | undefined => {
  if (!options) {
    return undefined;
  }
  const storeOpts: ApiKeyOptions = {};
  if (options.request) {
    storeOpts.request = options.request;
  }
  if (options.onEsKey === true) {
    storeOpts.onEsKey = true;
  }
  if (options.cloneApiKey === true) {
    storeOpts.cloneApiKey = true;
  }
  if (options.refreshApiKey !== undefined) {
    storeOpts.refreshApiKey = options.refreshApiKey;
  }
  if (options.regenerateApiKey !== undefined) {
    storeOpts.regenerateApiKey = options.regenerateApiKey;
  }
  return Object.keys(storeOpts).length ? storeOpts : undefined;
};

const VERSION_CONFLICT_STATUS = 409;
const NOT_FOUND_STATUS = 404;
const BULK_ACTION_SIZE = 100;

// A conflict means another writer already updated the task and a missing task was removed in the
// meantime (a one-off task is deleted when its run completes); neither is an error for an
// idempotent "make sure this exists" call. The caller's next interaction with the task (for example
// `runSoon`) surfaces a removed task as not found. Not used for a key replacement, see
// `assertApiKeyReplaced`.
const throwUnlessConflictOrMissing = (result: BulkUpdateTaskResult, action: string): void => {
  const [firstError] = result.errors;
  if (
    firstError &&
    firstError.error.statusCode !== VERSION_CONFLICT_STATUS &&
    firstError.error.statusCode !== NOT_FOUND_STATUS
  ) {
    throw new Error(`Tried to ${action} but failed with error: ${firstError.error.message}`);
  }
};
export interface TaskSchedulingOpts {
  logger: Logger;
  taskStore: TaskStore;
  middleware: Middleware;
  taskManagerId: string;
  definitions: TaskTypeDictionary;
  taskPollingLifecycle?: TaskPollingLifecycle; // subscribe to task lifecycle events
  claimNudgeService?: TaskManagerClaimNudgeService;
  // `ensureScheduled` only offsets `runAt` while this returns true; offsets are never applied without it.
  isStartupWindowOpen?: () => boolean;
}

/**
 * return type of TaskScheduling.bulkUpdateSchedules method
 */
export interface BulkUpdateTaskResult {
  /**
   * list of successfully updated tasks
   */
  tasks: ConcreteTaskInstance[];

  /**
   * list of failed tasks and errors caused failure
   */
  errors: ErrorOutput[];
}

export interface BulkUpdateParamsResult {
  /** Ids of the tasks whose params were written. */
  updated: string[];
  /** Tasks that could not be read or written. A task that was left alone is in neither list. */
  errors: Array<{ id: string; statusCode: number; message: string }>;
}

export interface BulkUpdateSchedulesOptions extends ApiKeyOptions {
  /** When true, also update tasks that are currently running or claiming, not just idle ones. */
  includeRunningTasks?: boolean;
}

export interface RunSoonOptions {
  /** Run even when the task is already running on another node. */
  force?: boolean;
  /** Overrides the task priority in the same version-checked write as `runAt`. */
  priority?: TaskPriority;
  /**
   * Also requests a best-effort extra claim cycle on background nodes. The cycle may claim other
   * eligible tasks too, so any required delay must be part of a task's eligibility.
   */
  requestImmediateClaim?: boolean;
}

export interface RunSoonResult {
  id: ConcreteTaskInstance['id'];
  forced: boolean;
  /**
   * `true` when the task store update raced with another concurrent update
   * and was rejected with a 409 version conflict. The conflict is otherwise
   * swallowed (the task is not rescheduled), so callers that need to know
   * whether the task was actually rescheduled should inspect this flag and
   * retry as appropriate. Omitted when there was no conflict.
   * See https://github.com/elastic/kibana/issues/259686.
   */
  conflict?: boolean;
}

export interface RunNowResult {
  id: ConcreteTaskInstance['id'];
  state?: ConcreteTaskInstance['state'];
}

export class TaskScheduling {
  private store: TaskStore;
  private logger: Logger;
  private middleware: Middleware;
  private readonly definitions: TaskTypeDictionary;
  private readonly taskPolling: TaskPollingLifecycle | undefined;
  private readonly claimNudgeService: TaskManagerClaimNudgeService | undefined;
  private readonly isStartupWindowOpen: () => boolean;
  private lastEnsureScheduledTime = 0;
  private lastEnsuredScheduledOffset = 0;

  /**
   * Initializes the task manager, preventing any further addition of middleware,
   * enabling the task manipulation methods, and beginning the background polling
   * mechanism.
   */
  constructor(opts: TaskSchedulingOpts) {
    this.logger = opts.logger;
    this.middleware = opts.middleware;
    this.store = opts.taskStore;
    this.definitions = opts.definitions;
    this.taskPolling = opts.taskPollingLifecycle;
    this.claimNudgeService = opts.claimNudgeService;
    this.isStartupWindowOpen = opts.isStartupWindowOpen ?? (() => false);
  }

  private get claimNudgeEnabled(): boolean {
    return this.claimNudgeService !== undefined;
  }

  private async notifyClaimNudge(taskId: string, source: ClaimNudgeSource) {
    if (!this.claimNudgeService) {
      return;
    }
    try {
      taskManagerClaimNudgeTelemetry.recordClaimNudge(source);
      await this.claimNudgeService.notify();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Not "failed": a timed-out write may still have been applied.
      this.logger.warn(
        `Could not confirm the Task Manager claim nudge for task ${taskId}; it will run on the next poll cycle: ${message}`
      );
    }
  }

  /**
   * Schedules a task.
   *
   * @param task - The task being scheduled.
   * @param options - Set `requestImmediateClaim` to also request a best-effort extra claim cycle
   * for an enabled task; ignored otherwise.
   * @returns {Promise<ConcreteTaskInstance>}
   */
  public async schedule(
    taskInstance: TaskInstanceWithDeprecatedFields,
    options?: ScheduleOptions
  ): Promise<ConcreteTaskInstance> {
    const { runAs, ...taskInstanceWithoutRunAs } = taskInstance;
    const { taskInstance: modifiedTask } = await this.middleware.beforeSave({
      ...omit(options, 'apiKey', 'request', 'requestImmediateClaim'),
      taskInstance: ensureDeprecatedFieldsAreCorrected(taskInstanceWithoutRunAs, this.logger),
    });

    const traceparent =
      agent.currentTransaction && agent.currentTransaction.type !== 'request'
        ? agent.currentTraceparent
        : '';

    const normalTask = {
      ...omit(modifiedTask, 'runAs'),
      ...(runAs ? { runAs } : {}),
      traceparent: traceparent || '',
      enabled: modifiedTask.enabled ?? true,
    };

    // The refresh only serves the nudge, so both are skipped together.
    const nudge =
      options?.requestImmediateClaim === true &&
      this.claimNudgeEnabled &&
      normalTask.enabled !== false;

    const storeOptions = scheduleOptionsToStoreApiKeyOptions(options);
    const saved = await this.store.schedule(
      normalTask,
      nudge ? { ...storeOptions, refresh: true } : storeOptions
    );

    if (nudge) {
      void this.notifyClaimNudge(saved.id, 'schedule');
    }

    return saved;
  }

  /**
   * Bulk schedules a task.
   *
   * @param tasks - The tasks being scheduled.
   * @returns {Promise<ConcreteTaskInstance>}
   */
  public async bulkSchedule(
    taskInstances: TaskInstanceWithDeprecatedFields[],
    options?: ScheduleOptions
  ): Promise<ConcreteTaskInstance[]> {
    const traceparent =
      agent.currentTransaction && agent.currentTransaction.type !== 'request'
        ? agent.currentTraceparent
        : '';
    const modifiedTasks = await Promise.all(
      taskInstances.map(async ({ runAs, ...taskInstance }, i, arr) => {
        const { taskInstance: middlewareTask } = await this.middleware.beforeSave({
          ...omit(options, 'apiKey', 'request'),
          taskInstance: ensureDeprecatedFieldsAreCorrected(taskInstance, this.logger),
        });
        const modifiedTask = { ...omit(middlewareTask, 'runAs'), ...(runAs ? { runAs } : {}) };
        const enabled = modifiedTask.enabled ?? true;
        let scheduling: Partial<{ runAt: Date; scheduledAt: Date }> = {};
        if (enabled) {
          // Run now if there is only a single task.
          // Otherwise add jitter to avoid them firing together.
          scheduling =
            arr.length === 1
              ? { runAt: new Date(), scheduledAt: new Date() }
              : (addJitter(modifiedTask.schedule?.interval) ?? {});
        }
        return {
          ...modifiedTask,
          traceparent: traceparent || '',
          enabled,
          ...scheduling,
        };
      })
    );

    return await this.store.bulkSchedule(
      modifiedTasks,
      scheduleOptionsToStoreApiKeyOptions(options)
    );
  }

  public async bulkDisable(
    taskIds: string[],
    clearStateIdsOrBoolean?: string[] | boolean,
    options?: ApiKeyOptions
  ) {
    return await retryableBulkUpdate({
      taskIds,
      store: this.store,
      getTasks: async (ids) => await this.bulkGetTasksHelper(ids),
      filter: (task) => !!task.enabled,
      map: (task) => ({
        ...task,
        enabled: false,
        ...((Array.isArray(clearStateIdsOrBoolean) && clearStateIdsOrBoolean.includes(task.id)) ||
        clearStateIdsOrBoolean === true
          ? { state: {} }
          : {}),
      }),
      validate: false,
      options,
    });
  }

  public async bulkEnable(taskIds: string[], runSoon: boolean = true, options?: ApiKeyOptions) {
    return await retryableBulkUpdate({
      taskIds,
      store: this.store,
      getTasks: async (ids) => await this.bulkGetTasksHelper(ids),
      filter: (task) => !task.enabled,
      map: (task, i, arr) => {
        if (runSoon) {
          // Run now if there is only a single task.
          // Otherwise add jitter to avoid them firing together.
          return arr.length === 1
            ? { ...task, enabled: true, runAt: new Date(), scheduledAt: new Date() }
            : { ...task, enabled: true, ...addJitter(task.schedule?.interval ?? '0s') };
        }
        return { ...task, enabled: true };
      },
      validate: false,
      options,
    });
  }

  public async bulkUpdateState(
    taskIds: string[],
    stateMapFn: (s: ConcreteTaskInstance['state'], id: string) => ConcreteTaskInstance['state'],
    options?: ApiKeyOptions
  ) {
    return await retryableBulkUpdate({
      taskIds,
      store: this.store,
      getTasks: async (ids) => await this.bulkGetTasksHelper(ids),
      filter: () => true,
      map: (task) => ({
        ...task,
        state: stateMapFn(task.state, task.id),
      }),
      validate: false,
      options,
    });
  }

  /**
   * Bulk updates the params of idle, running and claiming tasks by ids, leaving the rest of each
   * task, including its API key, as it is. The write is a version-checked partial update, so it
   * works for tasks with an API key and does not need a request. A run in progress keeps the params
   * it started with, and the next run uses the new ones.
   * `paramsMapFn` returns the new params, or `undefined` to leave that task untouched. It runs once
   * per task on each read, and the task is read again after a version conflict, so it can check the
   * current params before replacing them.
   * The result lists the ids that were written, and the ids that could not be read or written.
   */
  public async bulkUpdateParams(
    taskIds: string[],
    paramsMapFn: (
      params: ConcreteTaskInstance['params'],
      id: string
    ) => ConcreteTaskInstance['params'] | undefined
  ): Promise<BulkUpdateParamsResult> {
    const updatableStatuses = new Set([TaskStatus.Idle, TaskStatus.Running, TaskStatus.Claiming]);
    const updated = new Set<string>();
    const errors = new Map<string, BulkUpdateParamsResult['errors'][number]>();
    let pending = taskIds;

    for (let attempt = 0; attempt <= MAX_RETRIES && pending.length > 0; attempt++) {
      const writes: Array<{
        id: string;
        version?: string;
        params: ConcreteTaskInstance['params'];
      }> = [];
      for (const result of await this.bulkGetTasksHelper(pending)) {
        if (isErr(result)) {
          const { id, error } = result.error;
          errors.set(id, { id, statusCode: error.statusCode, message: error.message });
          continue;
        }
        const { id, version, params, status } = result.value;
        const nextParams = updatableStatuses.has(status) ? paramsMapFn(params, id) : undefined;
        if (nextParams !== undefined) {
          writes.push({ id, version, params: nextParams });
        }
      }

      const conflicts: string[] = [];
      for (const result of await this.store.bulkPartialUpdate(writes)) {
        if (isOk(result)) {
          updated.add(result.value.id);
          errors.delete(result.value.id);
          continue;
        }
        const { id, status = 500, error } = result.error;
        if (status === 409) {
          conflicts.push(id);
        } else {
          const message = 'message' in error ? error.message : (error.reason ?? error.type);
          errors.set(id, { id, statusCode: status, message });
        }
      }
      pending = conflicts;
    }

    for (const id of pending) {
      errors.set(id, {
        id,
        statusCode: 409,
        message: 'Version conflict while updating the params',
      });
    }
    return { updated: [...updated], errors: [...errors.values()] };
  }

  /**
   * Bulk updates schedules for tasks by ids.
   * By default only tasks with `idle` status are updated. Pass `includeRunningTasks: true` to also
   * update running/claiming tasks; for those only `schedule` (and API keys) are written, and the
   * next `runAt` is derived from the new schedule when the current run finishes.
   * @param {string[]} taskIds  - list of task ids
   * @param {IntervalSchedule | RruleSchedule} schedule  - new schedule
   * @param {BulkUpdateSchedulesOptions} options  - API key options and `includeRunningTasks` flag
   * @returns {Promise<BulkUpdateTaskResult>}
   */
  public async bulkUpdateSchedules(
    taskIds: string[],
    schedule: IntervalSchedule | RruleSchedule,
    options?: BulkUpdateSchedulesOptions
  ): Promise<BulkUpdateTaskResult> {
    const { includeRunningTasks = false, ...apiKeyOptions } = options ?? {};
    const shouldRegenerateApiKey = apiKeyOptions.regenerateApiKey === true;
    const updatableStatuses = includeRunningTasks
      ? new Set([TaskStatus.Idle, TaskStatus.Running, TaskStatus.Claiming])
      : new Set([TaskStatus.Idle]);

    return retryableBulkUpdate({
      taskIds,
      store: this.store,
      getTasks: async (ids) => await this.bulkGetTasksHelper(ids),
      filter: (task) =>
        updatableStatuses.has(task.status) &&
        (shouldRegenerateApiKey || !isEqual(task.schedule, schedule)),
      map: (task) => {
        if (isEqual(task.schedule, schedule)) {
          return task;
        }

        // For a running/claiming task `runAt` is the time the current execution was due; the task
        // runner computes the next `runAt` from it and the new schedule once the run completes.
        if (task.status !== TaskStatus.Idle) {
          return { ...task, schedule };
        }

        const newRunAtInMs = calculateNextRunAtFromSchedule({
          schedule,
          startDate: task.scheduledAt,
        });

        return { ...task, schedule, runAt: new Date(newRunAtInMs) };
      },
      validate: false,
      /**
       * Because the schedule can be converted from Interval to Rrule and vice versa we want to a void a situation
       * where both are defined by passing mergeAttributes: false here.
       */
      mergeAttributes: false,
      options: apiKeyOptions,
    });
  }

  private async bulkGetTasksHelper(taskIds: string[]) {
    const batches = await pMap(
      chunk(taskIds, BULK_ACTION_SIZE),
      async (taskIdsChunk) => this.store.bulkGet(taskIdsChunk),
      { concurrency: 10 }
    );
    return flatten(batches);
  }

  /**
   * Makes a task eligible to run now, optionally updating its priority in the same version-checked write.
   *
   * @param taskId - The task being scheduled.
   * @param forceOrOptions - Legacy positional `force`, or the options bag. Set
   * `requestImmediateClaim` to also request a best-effort extra claim cycle.
   */
  public async runSoon(
    taskId: string,
    forceOrOptions?: boolean | RunSoonOptions
  ): Promise<RunSoonResult> {
    const options: RunSoonOptions =
      typeof forceOrOptions === 'boolean' ? { force: forceOrOptions } : (forceOrOptions ?? {});
    const force = options.force === true;
    const { priority } = options;
    // The refresh only serves the nudge, so both are skipped together.
    const nudge = options.requestImmediateClaim === true && this.claimNudgeEnabled;
    let forced: boolean = false;
    let conflict: boolean = false;
    const task = await this.store.get(taskId);

    if (priority !== undefined && !this.definitions.get(task.taskType)?.allowPriorityOverride) {
      throw new Error(`Task type "${task.taskType}" does not allow priority overrides`);
    }

    if (task.status === TaskStatus.Unrecognized) {
      throw new Error(`Failed to run task "${taskId}" with status ${task.status}`);
    }

    if (task.status === TaskStatus.Claiming) {
      throw new TaskAlreadyRunningError(taskId);
    }

    if (task.status === TaskStatus.Running) {
      if (!force) {
        throw new TaskAlreadyRunningError(taskId);
      }

      // check if task is currently running
      const currentTaskIds = this.taskPolling?.getCurrentTasksInPool() || [];
      const currentExecutionIds = currentTaskIds.map((executionId) => getExecutionId(executionId));

      if (currentExecutionIds.includes(taskId)) {
        throw new TaskAlreadyRunningError(taskId, true);
      } else {
        forced = true;
      }
    }

    try {
      await this.store.update(
        {
          ...task,
          status: TaskStatus.Idle,
          scheduledAt: new Date(),
          runAt: new Date(),
          ...(priority !== undefined ? { priority } : {}),
        },
        { validate: false, refresh: nudge }
      );
    } catch (e) {
      if (e.statusCode === 409) {
        this.logger.debug(
          `Failed to update the task (${taskId}) for runSoon due to conflict (409)`
        );
        conflict = true;
      } else {
        this.logger.error(`Failed to update the task (${taskId}) for runSoon`);
        throw e;
      }
    }

    if (!conflict && nudge) {
      void this.notifyClaimNudge(taskId, 'run_soon');
    }

    return conflict ? { id: task.id, forced, conflict: true } : { id: task.id, forced };
  }

  /**
   * Schedules a task with an Id
   *
   * When the task already exists its credential is left as stored, unless `options.regenerateApiKey`
   * is true: then the key of an idle task is replaced with one granted (or cloned) from
   * `options.request`, so the next claim runs as the current caller. Schedule and `runAt` are not
   * changed by that replacement. A claimed task keeps its key; call again once it is idle. Rejects
   * with a conflict error when the key of an idle task could not be replaced because of concurrent
   * updates, so the caller can retry.
   *
   * @param task - The task being scheduled.
   * @returns {Promise<TaskInstanceWithId>}
   */
  public async ensureScheduled(
    taskInstance: TaskInstanceWithId,
    options?: ScheduleOptions
  ): Promise<TaskInstanceWithId> {
    taskInstance = this.applyEnsureScheduledOffset(taskInstance);
    // Scheduling grants the API keys before it writes the task, so scheduling an id that already
    // exists mints a key pair that the version conflict below then throws away. Callers treat this
    // as an idempotent "make sure this exists" and call it on a loop, so check first rather than
    // leaking a key pair per call. Racing callers still land on the conflict path. The store's
    // predicate keeps this guard aligned with the actual grant condition (and skips the lookup
    // when no key would be granted anyway, e.g. security disabled).
    if (this.store.willGrantApiKeys(options) && (await this.store.taskExists(taskInstance.id))) {
      return this.updateScheduleOfExistingTask(taskInstance, options);
    }

    try {
      return await this.schedule(taskInstance, options);
    } catch (err) {
      if (err.statusCode === VERSION_CONFLICT_STATUS) {
        return this.updateScheduleOfExistingTask(taskInstance, options);
      }
      throw err;
    }
  }

  /**
   * Sets `runAt` (unless set explicitly or the task has an rrule schedule) to now plus an offset that
   * grows with each call made within `EnsureScheduledResetThresholdSecs` of the previous one, and
   * resets once calls are further apart. Does nothing once the startup window has closed.
   */
  private applyEnsureScheduledOffset(taskInstance: TaskInstanceWithId): TaskInstanceWithId {
    if (!this.isStartupWindowOpen()) {
      return taskInstance;
    }
    const now = Date.now();
    if (now - this.lastEnsureScheduledTime < EnsureScheduledResetThresholdSecs * 1000) {
      this.lastEnsuredScheduledOffset += EnsureScheduledOffsetMs;
    } else {
      this.lastEnsuredScheduledOffset = 0;
    }
    if (this.lastEnsuredScheduledOffset > MaxEnsureScheduledOffsetSecs * 1000) {
      this.lastEnsuredScheduledOffset = 0; // reset when we exceed the maximum allowed offset
    }
    this.lastEnsureScheduledTime = now;

    // An rrule's first run is derived from the rule itself when `runAt` is not set.
    if (taskInstance.runAt || taskInstance.schedule?.rrule) {
      return taskInstance;
    }
    return { ...taskInstance, runAt: new Date(now + this.lastEnsuredScheduledOffset) };
  }

  private async updateScheduleOfExistingTask(
    taskInstance: TaskInstanceWithId,
    options?: ScheduleOptions
  ): Promise<TaskInstanceWithId> {
    await this.ensureExistingCredentialMatchesRunAs(taskInstance);

    // Without a request (or with security disabled) no key could be granted, so there is nothing to
    // replace; the store would otherwise reject the update of a task that carries a key.
    const regenerateApiKey =
      options?.regenerateApiKey === true && this.store.willGrantApiKeys(options);

    // check if task specifies a schedule interval
    // if so,try to update the just the schedule
    // only works for interval schedule
    if (taskInstance.schedule && taskInstance.schedule.interval) {
      // Also regenerates the API key of an idle task when `options.regenerateApiKey` is set.
      const result = await this.bulkUpdateSchedules(
        [taskInstance.id],
        taskInstance.schedule,
        options
      );
      if (regenerateApiKey) {
        this.assertApiKeyReplaced(result, taskInstance.id);
      } else {
        throwUnlessConflictOrMissing(
          result,
          `update schedule for existing task "${taskInstance.id}"`
        );
      }
    } else if (regenerateApiKey) {
      const result = await this.regenerateApiKeyOfExistingTask(taskInstance.id, options);
      this.assertApiKeyReplaced(result, taskInstance.id);
    }
    return taskInstance;
  }

  /**
   * A version conflict on every attempt is tolerable for a plain schedule update, but a key
   * replacement that never landed would leave the previous caller's key on the task while this call
   * reports success, so the conflict is surfaced for the caller to retry. A removed task is not an
   * error: a one-off task is deleted when its run completes.
   */
  private assertApiKeyReplaced(result: BulkUpdateTaskResult, taskId: string): void {
    const [firstError] = result.errors;
    if (!firstError || firstError.error.statusCode === NOT_FOUND_STATUS) {
      return;
    }
    if (firstError.error.statusCode === VERSION_CONFLICT_STATUS) {
      throw SavedObjectsErrorHelpers.decorateConflictError(
        new Error(
          `The API key of task "${taskId}" could not be regenerated because the task was updated concurrently; retry`
        )
      );
    }
    throw new Error(
      `Tried to regenerate API key of existing task "${taskId}" but failed with error: ${firstError.error.message}`
    );
  }

  /**
   * Replaces the stored API key of an idle one-off task, leaving every other attribute as stored.
   * The store queues the previous key for invalidation. A claimed task is skipped: a one-off task
   * is deleted once its run completes, so a new key would be thrown away with it. Version conflicts
   * are retried by `retryableBulkUpdate`.
   */
  private async regenerateApiKeyOfExistingTask(
    taskId: string,
    options?: ScheduleOptions
  ): Promise<BulkUpdateTaskResult> {
    return retryableBulkUpdate({
      taskIds: [taskId],
      store: this.store,
      getTasks: async (ids) => await this.bulkGetTasksHelper(ids),
      filter: (task) => task.status === TaskStatus.Idle,
      map: (task) => task,
      validate: false,
      options: scheduleOptionsToStoreApiKeyOptions(options),
    });
  }

  // A task's identity is only set when it is created, so a different `runAs` can't be applied to an
  // existing task, and keeping the old identity would run it as an account the caller didn't ask for.
  // The schedule update reads the task again, so a task removed and scheduled again with another
  // `runAs` in between gets this schedule. That's accepted: the update keeps the task's credential.
  private async ensureExistingCredentialMatchesRunAs({ id, runAs }: TaskInstanceWithId) {
    let credential: TaskCredential | undefined;
    try {
      credential = await this.store.getCredential(id);
    } catch (e) {
      if (SavedObjectsErrorHelpers.isNotFoundError(e)) {
        return;
      }
      throw e;
    }

    if (!credentialMatchesRunAs(credential, runAs)) {
      const error = SavedObjectsErrorHelpers.decorateConflictError(
        new Error(`Task "${id}" exists with a different runAs. Remove it and schedule it again.`)
      );
      // `bulkSchedule`'s conflict only has a top-level `statusCode`, so set it here too.
      throw Object.assign(error, { statusCode: VERSION_CONFLICT_STATUS });
    }
  }
}

const addJitter = (interval?: string): { runAt: Date; scheduledAt: Date } | undefined => {
  // Adhoc tasks run immediately.
  if (!interval) return { runAt: new Date(), scheduledAt: new Date() };

  const now = Date.now();
  const maximumOffsetTimestamp = now + 1000 * 60 * 5; // now + 5 minutes
  const taskIntervalInMs = parseIntervalAsMillisecond(interval);
  const maximumRunAt = Math.min(now + taskIntervalInMs, maximumOffsetTimestamp);

  // Offset between 1 and maximumRunAt ms
  const runAt = new Date(now + Math.floor(Math.random() * (maximumRunAt - now) + 1));
  return { runAt, scheduledAt: runAt };
};
