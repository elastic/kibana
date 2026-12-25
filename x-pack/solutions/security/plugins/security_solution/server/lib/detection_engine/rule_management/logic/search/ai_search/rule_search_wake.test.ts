/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { ConcreteTaskInstance } from '@kbn/task-manager-plugin/server';
import { TaskAlreadyRunningError, TaskStatus } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { RULE_SEARCH_SYNC_TASK_TYPE, ruleSearchSyncTaskId } from './rule_search_sync_task';
import { RuleSearchWaker } from './rule_search_wake';

const NOW = Date.parse('2026-12-24T10:00:00.000Z');

const buildTask = (
  spaceId: string,
  { status = TaskStatus.Idle, startedAt = null }: Partial<ConcreteTaskInstance> = {}
): ConcreteTaskInstance => ({
  id: ruleSearchSyncTaskId(spaceId),
  taskType: RULE_SEARCH_SYNC_TASK_TYPE,
  params: {},
  state: {},
  status,
  attempts: 0,
  ownerId: null,
  runAt: new Date(NOW + 5 * 60_000),
  scheduledAt: new Date(NOW),
  startedAt,
  retryAt: null,
});

describe('RuleSearchWaker', () => {
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  let waker: RuleSearchWaker;

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    taskManager = taskManagerMock.createStart();
    taskManager.get.mockImplementation(async (id) => buildTask(id.split(':').pop() ?? ''));
    taskManager.runSoon.mockImplementation(async (id) => ({ id, forced: false }));
    waker = new RuleSearchWaker(() => taskManager, loggingSystemMock.createLogger());
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('calls runSoon once for each space for the changes in one 200 ms window', async () => {
    waker.notify('space-a');
    waker.notify('space-b');
    await jest.advanceTimersByTimeAsync(100);
    waker.notify('space-a');

    expect(taskManager.runSoon).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(100);

    expect(taskManager.runSoon).toHaveBeenCalledTimes(2);
    expect(taskManager.runSoon).toHaveBeenCalledWith(ruleSearchSyncTaskId('space-a'), {
      requestImmediateClaim: true,
    });
    expect(taskManager.runSoon).toHaveBeenCalledWith(ruleSearchSyncTaskId('space-b'), {
      requestImmediateClaim: true,
    });
  });

  it('tries again after 500 ms when the task runs a run that started before the change', async () => {
    taskManager.get.mockResolvedValueOnce(
      buildTask('space-a', { status: TaskStatus.Running, startedAt: new Date(NOW - 1_000) })
    );

    waker.notify('space-a');
    await jest.advanceTimersByTimeAsync(200);

    expect(taskManager.get).toHaveBeenCalledTimes(1);
    expect(taskManager.runSoon).not.toHaveBeenCalled();

    // The retry waits 500 ms, then the next window of 200 ms.
    await jest.advanceTimersByTimeAsync(699);
    expect(taskManager.runSoon).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    expect(taskManager.runSoon).toHaveBeenCalledTimes(1);
    expect(taskManager.runSoon).toHaveBeenCalledWith(ruleSearchSyncTaskId('space-a'), {
      requestImmediateClaim: true,
    });
  });

  it('tries again after 500 ms when runSoon finds the task running', async () => {
    taskManager.runSoon.mockRejectedValueOnce(
      new TaskAlreadyRunningError(ruleSearchSyncTaskId('space-a'))
    );

    waker.notify('space-a');
    await jest.advanceTimersByTimeAsync(200);
    expect(taskManager.runSoon).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(700);
    expect(taskManager.runSoon).toHaveBeenCalledTimes(2);
  });

  it('does not try again when the run in progress started after the change', async () => {
    taskManager.get.mockResolvedValue(
      buildTask('space-a', { status: TaskStatus.Running, startedAt: new Date(NOW + 100) })
    );

    waker.notify('space-a');
    await jest.advanceTimersByTimeAsync(2_000);

    expect(taskManager.get).toHaveBeenCalledTimes(1);
    expect(taskManager.runSoon).not.toHaveBeenCalled();
  });

  it('does not call runSoon when the space has no task', async () => {
    taskManager.get.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError('task', ruleSearchSyncTaskId('space-a'))
    );

    waker.notify('space-a');
    await jest.advanceTimersByTimeAsync(2_000);

    expect(taskManager.get).toHaveBeenCalledTimes(1);
    expect(taskManager.runSoon).not.toHaveBeenCalled();
  });
});
