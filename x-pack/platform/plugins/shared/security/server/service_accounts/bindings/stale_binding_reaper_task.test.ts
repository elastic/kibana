/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Subject } from 'rxjs';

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
    taskManagerStart.get.mockResolvedValue(
      taskManagerMock.createTask({
        id: SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE,
        schedule: { interval: '3600s' },
      })
    );
    online$ = new Subject();
    reaper = {
      run: jest.fn().mockResolvedValue({ state: { firstSeenRetired: {} } }),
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

  it('schedules the task by ID once Elasticsearch is available, keeping any state it has', async () => {
    start();
    expect(taskManagerStart.ensureScheduled).not.toHaveBeenCalled();

    online$.next({ scheduleRetry: jest.fn() });
    await new Promise(process.nextTick);

    expect(taskManagerStart.ensureScheduled).toHaveBeenCalledWith({
      id: SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE,
      taskType: SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE,
      scope: ['security'],
      schedule: { interval: '3600s' },
      params: {},
      state: { firstSeenRetired: {} },
    });
    expect(taskManagerStart.get).toHaveBeenCalledWith(SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE);
    expect(taskManagerStart.bulkUpdateSchedules).not.toHaveBeenCalled();
  });

  it.each([TaskStatus.Claiming, TaskStatus.Running])(
    'corrects the stored interval of a %s task',
    async (status) => {
      const id = SERVICE_ACCOUNT_BINDING_CLEANUP_TASK_TYPE;
      const stored = taskManagerMock.createTask({ id, status, schedule: { interval: '120s' } });
      const updated = { ...stored, schedule: { interval: '3600s' } };
      taskManagerStart.get.mockResolvedValueOnce(stored).mockResolvedValueOnce(updated);
      taskManagerStart.bulkUpdateSchedules.mockResolvedValue({ tasks: [updated], errors: [] });
      const scheduleRetry = jest.fn();
      start();
      online$.next({ scheduleRetry });
      await new Promise(process.nextTick);

      expect(taskManagerStart.bulkUpdateSchedules).toHaveBeenCalledWith([id], updated.schedule, {
        includeRunningTasks: true,
      });
      expect(scheduleRetry).not.toHaveBeenCalled();
      expect(logger.debug).toHaveBeenCalledWith(
        'Scheduled the stale binding cleanup to run every 3600s.'
      );
    }
  );

  it('retries when the update is filtered and the stored interval is still wrong', async () => {
    taskManagerStart.get.mockResolvedValue(
      taskManagerMock.createTask({ schedule: { interval: '120s' } })
    );
    taskManagerStart.bulkUpdateSchedules.mockResolvedValue({ tasks: [], errors: [] });
    const scheduleRetry = jest.fn();
    start();
    online$.next({ scheduleRetry });
    await new Promise(process.nextTick);

    expect(scheduleRetry).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Expected interval [3600s], found [120s]')
    );
  });

  it('schedules again on the next online retry after a bulk conflict', async () => {
    taskManagerStart.get.mockResolvedValueOnce(
      taskManagerMock.createTask({ schedule: { interval: '120s' } })
    );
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

    online$.next({ scheduleRetry });
    await new Promise(process.nextTick);
    expect(taskManagerStart.ensureScheduled).toHaveBeenCalledTimes(2);
    expect(scheduleRetry).toHaveBeenCalledTimes(1);
    expect(logger.debug).toHaveBeenCalledWith(
      'Scheduled the stale binding cleanup to run every 3600s.'
    );
  });

  it('retries scheduling when it fails', async () => {
    const scheduleRetry = jest.fn();
    taskManagerStart.ensureScheduled.mockRejectedValue(new Error('unavailable'));
    start();

    online$.next({ scheduleRetry });
    await new Promise(process.nextTick);

    expect(scheduleRetry).toHaveBeenCalled();
  });

  it('is not scheduled without a reaper, and a run does nothing', async () => {
    start({ reaper: undefined });
    online$.next({ scheduleRetry: jest.fn() });
    await new Promise(process.nextTick);

    expect(taskManagerStart.ensureScheduled).not.toHaveBeenCalled();
    await expect(runTask({ firstSeenRetired: { a: 'b' } })).resolves.toEqual({
      state: { firstSeenRetired: { a: 'b' } },
    });
  });

  it('runs the reaper with the stored V1 cursor, retry hint and retirement clock', async () => {
    start();
    const signal = new AbortController().signal;
    const firstSeenRetired = {
      '["workflows","workflow"]': '2026-09-01T00:00:00.000Z',
    };
    const next = {
      sweep: { cutoff: '2026-10-25T00:00:00.000Z', afterKey: 'b', retryWithHeadroom: true },
      firstSeenRetired,
    };
    reaper.run.mockResolvedValue({ state: next });

    await expect(
      runTask(
        {
          sweep: { cutoff: '2026-10-25T00:00:00.000Z', afterKey: 'a', retryWithHeadroom: true },
          firstSeenRetired,
        },
        signal
      )
    ).resolves.toEqual({ state: next });
    expect(reaper.run).toHaveBeenCalledWith(
      {
        sweep: { cutoff: '2026-10-25T00:00:00.000Z', afterKey: 'a', retryWithHeadroom: true },
        firstSeenRetired,
      },
      signal
    );
  });

  it('skips a run while security or encryption is unavailable', async () => {
    start({ isAvailable: () => false });

    await expect(runTask({ firstSeenRetired: {} })).resolves.toEqual({
      state: { firstSeenRetired: {} },
    });
    expect(reaper.run).not.toHaveBeenCalled();
  });

  it('reports a transient read failure with its last complete checkpoint to Task Manager', async () => {
    start();
    const state = {
      sweep: { cutoff: '2026-10-25T00:00:00.000Z', afterKey: 'checkpoint' },
      firstSeenRetired: {},
    };
    const error = new Error('unavailable');
    reaper.run.mockResolvedValue({ state, error });
    await expect(runTask({})).resolves.toEqual({ state, error });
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

  it('keeps the state it had when a run fails', async () => {
    start();
    reaper.run.mockRejectedValue(new Error('search failed'));
    const state = { sweep: { cutoff: '2026-10-25T00:00:00.000Z' }, firstSeenRetired: {} };

    await expect(runTask(state)).resolves.toEqual({ state });
    expect(logger.warn).toHaveBeenCalledWith('The stale binding cleanup failed: search failed');
  });
});
