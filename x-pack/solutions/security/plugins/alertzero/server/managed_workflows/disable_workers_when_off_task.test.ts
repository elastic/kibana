/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { disableWorkersWhenOff } from './disable_workers_when_off';
import {
  DISABLE_WORKERS_WHEN_OFF_TASK_TYPE,
  registerDisableWorkersWhenOffTask,
  scheduleDisableWorkersWhenOffTask,
} from './disable_workers_when_off_task';

jest.mock('./disable_workers_when_off', () => ({
  disableWorkersWhenOff: jest.fn().mockResolvedValue(undefined),
}));

const runTask = async (getDeps: () => Promise<never>) => {
  const taskManager = taskManagerMock.createSetup();
  registerDisableWorkersWhenOffTask({ taskManager, logger: loggerMock.create(), getDeps });
  const definition =
    taskManager.registerTaskDefinitions.mock.calls[0][0][DISABLE_WORKERS_WHEN_OFF_TASK_TYPE];
  const { signal } = new AbortController();
  return definition.createTaskRunner({ signal } as never).run();
};

describe('disable Workers when off task', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('runs the pass with the dependencies resolved at run time', async () => {
    const deps = { managedWorkflows: {} };

    await expect(runTask(async () => deps as never)).resolves.toEqual({ state: {} });

    expect(disableWorkersWhenOff).toHaveBeenCalledWith(expect.objectContaining(deps));
  });

  it('skips the pass when AlertZero did not finish starting', async () => {
    await expect(runTask(async () => undefined as never)).resolves.toEqual({ state: {} });

    expect(disableWorkersWhenOff).not.toHaveBeenCalled();
  });

  it('schedules one task for the whole deployment, every five minutes', async () => {
    const taskManager = taskManagerMock.createStart();

    await scheduleDisableWorkersWhenOffTask(taskManager, loggerMock.create());

    expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'alertzero:disable_workers_when_off:default',
        taskType: DISABLE_WORKERS_WHEN_OFF_TASK_TYPE,
        schedule: { interval: '5m' },
      })
    );
  });

  it('logs a scheduling failure instead of throwing into plugin start', async () => {
    const taskManager = taskManagerMock.createStart();
    taskManager.ensureScheduled.mockRejectedValue(new Error('unavailable'));
    const logger = loggerMock.create();

    await expect(scheduleDisableWorkersWhenOffTask(taskManager, logger)).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});
