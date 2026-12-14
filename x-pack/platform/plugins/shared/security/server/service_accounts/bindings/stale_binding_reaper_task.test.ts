/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { MockedLogger } from '@kbn/logging-mocks';
import type { ConcreteTaskInstance, RunContext } from '@kbn/task-manager-plugin/server';
import { TaskCost, TaskPriority, TaskStatus } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';

import type { StaleBindingReaper } from './stale_binding_reaper';
import {
  SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE,
  StaleBindingCleanupTask,
} from './stale_binding_reaper_task';
import type { OnlineStatusRetryScheduler } from '../../elasticsearch';

describe('StaleBindingCleanupTask', () => {
  let logger: MockedLogger;
  let task: StaleBindingCleanupTask;
  let taskManagerSetup: ReturnType<typeof taskManagerMock.createSetup>;
  let taskManagerStart: ReturnType<typeof taskManagerMock.createStart>;
  let online$: Subject<OnlineStatusRetryScheduler>;
  let reaper: jest.Mocked<Pick<StaleBindingReaper, 'run' | 'stop'>>;

  const definition = () =>
    taskManagerSetup.registerTaskDefinitions.mock.calls[0][0][
      SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE
    ];

  const runTask = async (state: Record<string, unknown>, signal = new AbortController().signal) =>
    await definition()
      .createTaskRunner({
        taskInstance: { state } as unknown as ConcreteTaskInstance,
        signal,
      } as RunContext)
      .run();

  const SCHEDULED = 'Scheduled the stale binding cleanup to run every 3600s.';

  const notFound = () =>
    SavedObjectsErrorHelpers.createGenericNotFoundError(
      'task',
      SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE
    );

  const storedTask = ({
    status = TaskStatus.Idle,
    interval,
  }: {
    status?: TaskStatus;
    interval: string;
  }): ConcreteTaskInstance =>
    taskManagerMock.createTask({
      id: SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE,
      status,
      schedule: { interval },
    });

  const start = (overrides: { reaper?: unknown; isAvailable?: () => boolean } = {}) =>
    task.start({
      taskManager: taskManagerStart,
      reaper: ('reaper' in overrides ? overrides.reaper : reaper) as StaleBindingReaper,
      isAvailable: overrides.isAvailable ?? (() => true),
      interval: '3600s',
      online$,
    });

  beforeEach(() => {
    logger = loggingSystemMock.createLogger();
    task = new StaleBindingCleanupTask(logger);
    taskManagerSetup = taskManagerMock.createSetup();
    taskManagerStart = taskManagerMock.createStart();
    taskManagerStart.get.mockResolvedValue(storedTask({ interval: '3600s' }));
    online$ = new Subject();
    reaper = {
      run: jest.fn().mockResolvedValue({ state: {} }),
      stop: jest.fn().mockResolvedValue(undefined),
    };
    task.setup({ taskManager: taskManagerSetup });
  });

  afterEach(() => task.stop());

  it('registers a bounded maintenance task', () => {
    expect(definition()).toMatchObject({
      timeout: '5m',
      cost: TaskCost.Normal,
      priority: TaskPriority.Maintenance,
      stateSchemaByVersion: { 1: expect.any(Object) },
    });
  });

  it('creates the task by ID once Elasticsearch is available', async () => {
    taskManagerStart.get.mockRejectedValueOnce(notFound());
    const scheduleRetry = jest.fn();
    start();
    expect(taskManagerStart.get).not.toHaveBeenCalled();

    online$.next({ scheduleRetry });
    await new Promise(process.nextTick);

    expect(taskManagerStart.ensureScheduled).toHaveBeenCalledWith({
      id: SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE,
      taskType: SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE,
      scope: ['security'],
      schedule: { interval: '3600s' },
      params: {},
      state: {},
    });
    // Read again after creating it, since another node may have created it first.
    expect(taskManagerStart.get).toHaveBeenCalledTimes(2);
    expect(taskManagerStart.bulkUpdateSchedules).not.toHaveBeenCalled();
    expect(scheduleRetry).not.toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalledWith(SCHEDULED);
  });

  it('only reads an existing task whose interval already matches', async () => {
    const scheduleRetry = jest.fn();
    start();
    online$.next({ scheduleRetry });
    await new Promise(process.nextTick);

    expect(taskManagerStart.get).toHaveBeenCalledTimes(1);
    expect(taskManagerStart.get).toHaveBeenCalledWith(SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE);
    expect(taskManagerStart.ensureScheduled).not.toHaveBeenCalled();
    expect(taskManagerStart.bulkUpdateSchedules).not.toHaveBeenCalled();
    expect(scheduleRetry).not.toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalledWith(SCHEDULED);
  });

  it('checks a task that another node created first', async () => {
    taskManagerStart.get
      .mockRejectedValueOnce(notFound())
      .mockResolvedValueOnce(storedTask({ status: TaskStatus.Running, interval: '120s' }));
    taskManagerStart.bulkUpdateSchedules.mockResolvedValue({
      tasks: [storedTask({ status: TaskStatus.Running, interval: '3600s' })],
      errors: [],
    });
    const scheduleRetry = jest.fn();
    start();
    online$.next({ scheduleRetry });
    await new Promise(process.nextTick);

    expect(taskManagerStart.ensureScheduled).toHaveBeenCalledTimes(1);
    expect(taskManagerStart.bulkUpdateSchedules).toHaveBeenCalledTimes(1);
    expect(scheduleRetry).not.toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalledWith(SCHEDULED);
  });

  it.each([TaskStatus.Idle, TaskStatus.Claiming, TaskStatus.Running])(
    'corrects the stored interval of a %s task without recreating it',
    async (status) => {
      const id = SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE;
      taskManagerStart.get.mockResolvedValue(storedTask({ status, interval: '120s' }));
      taskManagerStart.bulkUpdateSchedules.mockResolvedValue({
        tasks: [storedTask({ status, interval: '3600s' })],
        errors: [],
      });
      const scheduleRetry = jest.fn();
      start();
      online$.next({ scheduleRetry });
      await new Promise(process.nextTick);

      expect(taskManagerStart.bulkUpdateSchedules).toHaveBeenCalledWith(
        [id],
        { interval: '3600s' },
        { includeRunningTasks: true }
      );
      expect(taskManagerStart.get).toHaveBeenCalledTimes(1);
      expect(taskManagerStart.ensureScheduled).not.toHaveBeenCalled();
      expect(taskManagerStart.remove).not.toHaveBeenCalled();
      expect(scheduleRetry).not.toHaveBeenCalled();
      expect(logger.debug).toHaveBeenCalledWith(SCHEDULED);
    }
  );

  it('retries when the task changes before the schedule update', async () => {
    taskManagerStart.get.mockResolvedValue(storedTask({ interval: '120s' }));
    taskManagerStart.bulkUpdateSchedules.mockResolvedValue({ tasks: [], errors: [] });
    const scheduleRetry = jest.fn();
    start();
    online$.next({ scheduleRetry });
    await new Promise(process.nextTick);

    expect(scheduleRetry).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      'Failed to schedule the stale binding cleanup: Task Manager skipped the schedule update from interval [120s].'
    );
    expect(logger.debug).not.toHaveBeenCalledWith(SCHEDULED);
  });

  it.each([
    ['nothing', []],
    [
      'a conflict',
      [
        {
          id: SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE,
          type: 'task',
          error: { statusCode: 409, message: 'version conflict', error: 'Conflict' },
        },
      ],
    ],
  ])(
    'accepts an update that returns %s when another node already applied the interval',
    async (_, errors) => {
      taskManagerStart.get.mockResolvedValueOnce(storedTask({ interval: '120s' }));
      taskManagerStart.bulkUpdateSchedules.mockResolvedValueOnce({ tasks: [], errors });
      const scheduleRetry = jest.fn();
      start();
      online$.next({ scheduleRetry });
      await new Promise(process.nextTick);

      expect(taskManagerStart.get).toHaveBeenCalledTimes(2);
      expect(taskManagerStart.bulkUpdateSchedules).toHaveBeenCalledTimes(1);
      expect(scheduleRetry).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
      expect(logger.debug).toHaveBeenCalledWith(SCHEDULED);
    }
  );

  it('schedules again on the next online retry after a bulk conflict', async () => {
    // The second read still shows an interval other than ours.
    taskManagerStart.get
      .mockResolvedValueOnce(storedTask({ interval: '120s' }))
      .mockResolvedValueOnce(storedTask({ interval: '60s' }));
    taskManagerStart.bulkUpdateSchedules.mockResolvedValueOnce({
      tasks: [],
      errors: [
        {
          id: SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE,
          type: 'task',
          error: { statusCode: 409, message: 'version conflict', error: 'Conflict' },
        },
      ],
    });
    const scheduleRetry = jest.fn();
    start();
    online$.next({ scheduleRetry });
    await new Promise(process.nextTick);
    expect(scheduleRetry).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('version conflict'));
    expect(logger.debug).not.toHaveBeenCalledWith(SCHEDULED);

    online$.next({ scheduleRetry });
    await new Promise(process.nextTick);
    expect(taskManagerStart.get).toHaveBeenCalledTimes(3);
    expect(taskManagerStart.bulkUpdateSchedules).toHaveBeenCalledTimes(1);
    expect(scheduleRetry).toHaveBeenCalledTimes(1);
    expect(logger.debug).toHaveBeenCalledWith(SCHEDULED);
  });

  it('creates the task again on the next online retry after it disappears', async () => {
    taskManagerStart.get
      .mockResolvedValueOnce(storedTask({ interval: '120s' }))
      .mockRejectedValueOnce(notFound());
    taskManagerStart.bulkUpdateSchedules.mockResolvedValueOnce({
      tasks: [],
      errors: [
        {
          id: SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE,
          type: 'task',
          error: { statusCode: 404, message: 'Not Found', error: 'Not Found' },
        },
      ],
    });
    const scheduleRetry = jest.fn();
    start();
    online$.next({ scheduleRetry });
    await new Promise(process.nextTick);
    expect(scheduleRetry).toHaveBeenCalledTimes(1);

    taskManagerStart.get.mockRejectedValueOnce(notFound());
    online$.next({ scheduleRetry });
    await new Promise(process.nextTick);
    expect(taskManagerStart.ensureScheduled).toHaveBeenCalledTimes(1);
    expect(scheduleRetry).toHaveBeenCalledTimes(1);
    expect(logger.debug).toHaveBeenCalledWith(SCHEDULED);
  });

  it.each([
    [TaskStatus.Failed, '120s'],
    [TaskStatus.Failed, '3600s'],
    [TaskStatus.Unrecognized, '120s'],
  ])('logs a %s task with interval %s once and does not retry', async (status, interval) => {
    taskManagerStart.get.mockResolvedValue(storedTask({ status, interval }));
    const scheduleRetry = jest.fn();
    start();
    online$.next({ scheduleRetry });
    await new Promise(process.nextTick);

    expect(taskManagerStart.bulkUpdateSchedules).not.toHaveBeenCalled();
    expect(taskManagerStart.ensureScheduled).not.toHaveBeenCalled();
    expect(scheduleRetry).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      `The stale binding cleanup will not run, because its task has status [${status}].`
    );
    expect(logger.debug).not.toHaveBeenCalledWith(SCHEDULED);
  });

  it('retries when the task cannot be read', async () => {
    const scheduleRetry = jest.fn();
    taskManagerStart.get.mockRejectedValue(new Error('unavailable'));
    start();

    online$.next({ scheduleRetry });
    await new Promise(process.nextTick);

    expect(scheduleRetry).toHaveBeenCalledTimes(1);
    expect(taskManagerStart.ensureScheduled).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledWith(
      'Failed to schedule the stale binding cleanup: unavailable'
    );
  });

  it('retries when the task cannot be created', async () => {
    const scheduleRetry = jest.fn();
    taskManagerStart.get.mockRejectedValue(notFound());
    taskManagerStart.ensureScheduled.mockRejectedValue(new Error('unavailable'));
    start();

    online$.next({ scheduleRetry });
    await new Promise(process.nextTick);

    expect(scheduleRetry).toHaveBeenCalledTimes(1);
    expect(logger.debug).not.toHaveBeenCalledWith(SCHEDULED);
  });

  it('is not scheduled without a reaper, and a run does nothing', async () => {
    start({ reaper: undefined });
    online$.next({ scheduleRetry: jest.fn() });
    await new Promise(process.nextTick);

    expect(taskManagerStart.ensureScheduled).not.toHaveBeenCalled();
    const state = { afterKey: 'a' };
    await expect(runTask(state)).resolves.toEqual({ state });
  });

  it('runs the reaper with the stored V1 cursor', async () => {
    start();
    const signal = new AbortController().signal;
    const next = { afterKey: 'b' };
    reaper.run.mockResolvedValue({ state: next });
    const stored = { afterKey: 'a' };

    await expect(runTask(stored, signal)).resolves.toEqual({ state: next });
    expect(reaper.run).toHaveBeenCalledWith(stored, signal);
  });

  it('reads the state an earlier build wrote as the start of a new pass', () => {
    // Task Manager validates stored state against the latest schema, ignoring unknown keys.
    const schema = definition().stateSchemaByVersion?.[1]?.schema;
    const stored = {
      sweep: { cutoff: '2026-10-25T00:00:00.000Z', afterKey: 'a', retryWithHeadroom: true },
    };

    expect(schema?.extendsDeep({ unknowns: 'ignore' }).validate(stored)).toEqual({});
  });

  it('skips a run while security or encryption is unavailable', async () => {
    start({ isAvailable: () => false });

    await expect(runTask({})).resolves.toEqual({ state: {} });
    expect(reaper.run).not.toHaveBeenCalled();
  });

  it('reports a transient read failure with its last complete checkpoint to Task Manager', async () => {
    start();
    const state = { afterKey: 'checkpoint' };
    const error = new Error('unavailable');
    reaper.run.mockResolvedValue({ state, error });

    const result = await runTask({});
    expect(result).toEqual({ state, error });
    expect(result).toHaveProperty('error', error);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'The stale binding cleanup run failed and continues from its last checkpoint on the next run: unavailable'
    );
  });

  it('does not warn when a run finishes without an error', async () => {
    start();
    reaper.run.mockResolvedValue({ state: { afterKey: 'b' } });

    await expect(runTask({ afterKey: 'a' })).resolves.toEqual({ state: { afterKey: 'b' } });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('waits for reaper shutdown', async () => {
    start();
    const drain = Promise.withResolvers<void>();
    reaper.stop.mockReturnValueOnce(drain.promise);
    const stopped = task.stop();
    expect(reaper.stop).toHaveBeenCalledTimes(1);
    drain.resolve();
    await stopped;
  });

  it('passes an unexpected error to Task Manager without logging it', async () => {
    start();
    const error = new Error('search failed');
    reaper.run.mockRejectedValue(error);

    await expect(runTask({ afterKey: 'a' })).rejects.toBe(error);
    // Task Manager logs the failure itself.
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });
});
