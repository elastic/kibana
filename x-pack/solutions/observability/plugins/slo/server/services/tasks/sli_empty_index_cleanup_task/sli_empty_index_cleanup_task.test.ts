/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { coreMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { TaskCost, TaskPriority } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { SLOConfig } from '../../../types';
import { baseTaskConfig, createLicensedStartPlugins } from '../utils/task_fixtures.mock';
import { runSliEmptyIndexCleanup } from './run_sli_empty_index_cleanup';
import { SliEmptyIndexCleanupTask, TYPE } from './sli_empty_index_cleanup_task';

jest.mock('./run_sli_empty_index_cleanup');

const mockRunSliEmptyIndexCleanup = jest.mocked(runSliEmptyIndexCleanup);

const TASK_ID = `${TYPE}:1.0.0`;

const createTaskInstance = (id: string = TASK_ID) =>
  taskManagerMock.createTask({ id, taskType: TYPE, params: {}, state: {} });

describe('SliEmptyIndexCleanupTask', () => {
  let loggingSystem: ReturnType<typeof loggingSystemMock.create>;
  let taskManagerSetup: ReturnType<typeof taskManagerMock.createSetup>;
  let coreStart: ReturnType<typeof coreMock.createStart>;
  let signal: AbortSignal;

  const createTask = (config: Partial<SLOConfig> = {}) => {
    const core = coreMock.createSetup();
    core.getStartServices.mockResolvedValue([coreStart, {}, {}]);

    return new SliEmptyIndexCleanupTask({
      core,
      taskManager: taskManagerSetup,
      logFactory: loggingSystem,
      config: { ...baseTaskConfig, ...config },
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    loggingSystem = loggingSystemMock.create();
    taskManagerSetup = taskManagerMock.createSetup();
    coreStart = coreMock.createStart();
    signal = new AbortController().signal;
    mockRunSliEmptyIndexCleanup.mockResolvedValue();
  });

  it('registers the task definition', () => {
    createTask();

    expect(taskManagerSetup.registerTaskDefinitions).toHaveBeenCalledWith({
      [TYPE]: expect.objectContaining({
        timeout: '5m',
        maxAttempts: 1,
        cost: TaskCost.Normal,
        priority: TaskPriority.Maintenance,
      }),
    });
  });

  describe('start', () => {
    it('schedules the task every day', async () => {
      const { plugins, taskManager } = createLicensedStartPlugins();

      await createTask().start(plugins);

      expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ id: TASK_ID, taskType: TYPE, schedule: { interval: '1d' } })
      );
    });

    it('schedules the task without a platinum license, which is checked on each run', async () => {
      const { plugins, taskManager, setLicense } = createLicensedStartPlugins();
      setLicense('basic');

      await createTask().start(plugins);

      expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ id: TASK_ID })
      );
    });

    it('unschedules the task when it is disabled', async () => {
      const { plugins, taskManager } = createLicensedStartPlugins();

      await createTask({ sliEmptyIndexCleanupTaskEnabled: false }).start(plugins);

      expect(taskManager.removeIfExists).toHaveBeenCalledWith(TASK_ID);
      expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
    });
  });

  describe('runTask', () => {
    const startTask = async () => {
      const task = createTask();
      const startPlugins = createLicensedStartPlugins();
      await task.start(startPlugins.plugins);
      return { task, ...startPlugins };
    };

    it('does nothing when the task was not started', async () => {
      await createTask().runTask(createTaskInstance(), signal);

      expect(mockRunSliEmptyIndexCleanup).not.toHaveBeenCalled();
    });

    it('does nothing when the task is disabled and unscheduling it failed', async () => {
      const task = createTask({ sliEmptyIndexCleanupTaskEnabled: false });
      const { plugins, taskManager } = createLicensedStartPlugins();
      taskManager.removeIfExists.mockRejectedValue(new Error('unavailable'));
      await expect(task.start(plugins)).rejects.toThrow('unavailable');

      const result = await task.runTask(createTaskInstance(), signal);

      expect(result).toBeUndefined();
      expect(mockRunSliEmptyIndexCleanup).not.toHaveBeenCalled();
    });

    it('deletes an outdated task instance', async () => {
      const { task } = await startTask();

      const result = await task.runTask(createTaskInstance(`${TYPE}:0.0.1`), signal);

      expect(result).toEqual({ state: {}, shouldDeleteTask: true });
      expect(mockRunSliEmptyIndexCleanup).not.toHaveBeenCalled();
    });

    it('stops waiting for the license when the run is cancelled', async () => {
      const { task, setLicensePending } = await startTask();
      setLicensePending();
      const abortController = new AbortController();

      const run = task.runTask(createTaskInstance(), abortController.signal);
      abortController.abort();

      await expect(run).resolves.toEqual({ state: {} });
      expect(mockRunSliEmptyIndexCleanup).not.toHaveBeenCalled();
    });

    it('reports a failed run when the license stream ends without a license', async () => {
      const { task, setLicenseUnavailable } = await startTask();
      setLicenseUnavailable();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({
        state: {},
        error: expect.any(Error),
      });
      expect(mockRunSliEmptyIndexCleanup).not.toHaveBeenCalled();
    });

    it('does nothing when the license is downgraded below platinum', async () => {
      const { task, setLicense } = await startTask();
      setLicense('basic');

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      expect(mockRunSliEmptyIndexCleanup).not.toHaveBeenCalled();
    });

    it('runs the cleanup as the internal user', async () => {
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      expect(mockRunSliEmptyIndexCleanup).toHaveBeenCalledWith(
        expect.objectContaining({
          esClient: coreStart.elasticsearch.client.asInternalUser,
          signal,
          now: expect.any(Date),
        })
      );
    });

    it('reports a failed run when the cleanup fails', async () => {
      const error = new Error('forbidden');
      mockRunSliEmptyIndexCleanup.mockRejectedValue(error);
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({
        state: {},
        error,
      });
    });

    it('reports a successful run when the cleanup is cancelled', async () => {
      mockRunSliEmptyIndexCleanup.mockRejectedValue(
        new errors.RequestAbortedError('Request aborted')
      );
      const { task } = await startTask();
      const abortController = new AbortController();
      abortController.abort();

      await expect(task.runTask(createTaskInstance(), abortController.signal)).resolves.toEqual({
        state: {},
      });
    });

    it('reports a failed run when a request is aborted without the run being cancelled', async () => {
      const error = new errors.RequestAbortedError('Response too large');
      mockRunSliEmptyIndexCleanup.mockRejectedValue(error);
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({
        state: {},
        error,
      });
    });
  });
});
