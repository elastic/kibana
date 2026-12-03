/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { TaskStatus } from '../task';
import type { ConcreteTaskInstance } from '../task';
import {
  createWaitForTaskCompletion,
  MIN_TASK_COMPLETION_POLL_INTERVAL_MS,
  TASK_COMPLETION_POLL_INTERVAL_MS,
} from './wait_for_task_completion';

describe('createWaitForTaskCompletion', () => {
  const logger = loggingSystemMock.createLogger();
  const get = jest.fn();
  const taskStore = { get } as unknown as { get: typeof get };

  const taskOf = (overrides: Partial<ConcreteTaskInstance> = {}) =>
    ({
      status: TaskStatus.Idle,
      schedule: undefined,
      ...overrides,
    }) as ConcreteTaskInstance;

  const waitForTaskCompletion = createWaitForTaskCompletion({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    taskStore: taskStore as any,
    logger,
  });

  beforeEach(() => {
    jest.useFakeTimers();
    get.mockReset();
    logger.debug.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('resolves true immediately when the task is already gone on the first read', async () => {
    get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'id'));

    const result = await waitForTaskCompletion('id', {
      signal: new AbortController().signal,
      timeoutMs: 10_000,
    });

    expect(result).toBe(true);
    expect(get).toHaveBeenCalledWith('id', { decryptApiKeys: false });
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each([TaskStatus.Failed, TaskStatus.Unrecognized])(
    'resolves true when the task status is %s',
    async (status) => {
      get.mockResolvedValue(taskOf({ status }));

      const result = await waitForTaskCompletion('id', {
        signal: new AbortController().signal,
        timeoutMs: 10_000,
      });

      expect(result).toBe(true);
    }
  );

  it('keeps polling while running, then resolves true once the document is gone', async () => {
    get
      .mockResolvedValueOnce(taskOf({ status: TaskStatus.Running }))
      .mockResolvedValueOnce(taskOf({ status: TaskStatus.Running }))
      .mockRejectedValueOnce(SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'id'));

    const promise = waitForTaskCompletion('id', {
      signal: new AbortController().signal,
      timeoutMs: 10_000,
    });

    await jest.advanceTimersByTimeAsync(0);
    expect(get).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(TASK_COMPLETION_POLL_INTERVAL_MS);
    expect(get).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(TASK_COMPLETION_POLL_INTERVAL_MS);
    expect(get).toHaveBeenCalledTimes(3);

    await expect(promise).resolves.toBe(true);
  });

  it('resolves false on timeout', async () => {
    get.mockResolvedValue(taskOf({ status: TaskStatus.Idle }));

    const promise = waitForTaskCompletion('id', {
      signal: new AbortController().signal,
      timeoutMs: 1_200,
    });

    await jest.advanceTimersByTimeAsync(1_200);

    await expect(promise).resolves.toBe(false);
  });

  it('resolves false on abort, without waiting for the timeout', async () => {
    get.mockResolvedValue(taskOf({ status: TaskStatus.Idle }));
    const controller = new AbortController();

    const promise = waitForTaskCompletion('id', {
      signal: controller.signal,
      timeoutMs: 60_000,
    });

    await jest.advanceTimersByTimeAsync(0);
    controller.abort();
    await jest.advanceTimersByTimeAsync(0);

    await expect(promise).resolves.toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('resolves false at the deadline even if a read never returns', async () => {
    get.mockReturnValue(new Promise(() => {}));

    const promise = waitForTaskCompletion('id', { timeoutMs: 1_000 });

    await jest.advanceTimersByTimeAsync(1_000);

    await expect(promise).resolves.toBe(false);
  });

  it('resolves false on abort even if a read never returns', async () => {
    get.mockReturnValue(new Promise(() => {}));
    const controller = new AbortController();

    const promise = waitForTaskCompletion('id', { signal: controller.signal, timeoutMs: 60_000 });

    await jest.advanceTimersByTimeAsync(0);
    controller.abort();
    await jest.advanceTimersByTimeAsync(0);

    await expect(promise).resolves.toBe(false);
  });

  it('polls at the caller-supplied interval', async () => {
    get.mockResolvedValue(taskOf({ status: TaskStatus.Idle }));

    const promise = waitForTaskCompletion('id', { timeoutMs: 10_000, intervalMs: 2_000 });

    await jest.advanceTimersByTimeAsync(1_999);
    expect(get).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(get).toHaveBeenCalledTimes(2);

    get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'id'));
    await jest.advanceTimersByTimeAsync(2_000);
    await expect(promise).resolves.toBe(true);
  });

  it('raises a tiny interval to the minimum', async () => {
    get.mockResolvedValue(taskOf({ status: TaskStatus.Idle }));

    const promise = waitForTaskCompletion('id', { timeoutMs: 1_000, intervalMs: 0 });

    await jest.advanceTimersByTimeAsync(MIN_TASK_COMPLETION_POLL_INTERVAL_MS - 1);
    expect(get).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(get).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(1_000);
    await expect(promise).resolves.toBe(false);
  });

  it('resolves false immediately for an already-aborted signal', async () => {
    const controller = new AbortController();
    controller.abort();

    const result = await waitForTaskCompletion('id', {
      signal: controller.signal,
      timeoutMs: 60_000,
    });

    expect(result).toBe(false);
    expect(get).not.toHaveBeenCalled();
  });

  it('logs and retries after a read error, instead of resolving', async () => {
    get
      .mockRejectedValueOnce(new Error('ES is down'))
      .mockRejectedValueOnce(SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'id'));

    const promise = waitForTaskCompletion('id', {
      signal: new AbortController().signal,
      timeoutMs: 10_000,
    });

    await jest.advanceTimersByTimeAsync(0);
    expect(get).toHaveBeenCalledTimes(1);
    expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('ES is down'));

    await jest.advanceTimersByTimeAsync(TASK_COMPLETION_POLL_INTERVAL_MS);

    await expect(promise).resolves.toBe(true);
  });

  it('rejects when the task has a schedule', async () => {
    get.mockResolvedValue(taskOf({ schedule: { interval: '1m' } }));

    await expect(
      waitForTaskCompletion('id', { signal: new AbortController().signal, timeoutMs: 10_000 })
    ).rejects.toThrow(/does not support recurring tasks/);
  });

  it('works without a signal, resolving true once the document is gone', async () => {
    get
      .mockResolvedValueOnce(taskOf({ status: TaskStatus.Running }))
      .mockRejectedValueOnce(SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'id'));

    const promise = waitForTaskCompletion('id', { timeoutMs: 10_000 });

    await jest.advanceTimersByTimeAsync(0);
    expect(get).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(TASK_COMPLETION_POLL_INTERVAL_MS);

    await expect(promise).resolves.toBe(true);
  });

  it('resolves false on timeout without a signal', async () => {
    get.mockResolvedValue(taskOf({ status: TaskStatus.Idle }));

    const promise = waitForTaskCompletion('id', { timeoutMs: 1_200 });

    await jest.advanceTimersByTimeAsync(1_200);

    await expect(promise).resolves.toBe(false);
  });

  it('resolves true for a recurring task whose document is already gone', async () => {
    get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'id'));

    await expect(
      waitForTaskCompletion('id', { signal: new AbortController().signal, timeoutMs: 10_000 })
    ).resolves.toBe(true);
  });
});
