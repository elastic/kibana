/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LoggerFactory } from '@kbn/core/server';
import { coreMock, loggingSystemMock, savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { StoredSLOGlobalSettings } from '../../../domain/models';
import type { SLOConfig, SLOPluginStartDependencies } from '../../../types';
import { runSliRetention } from './run_sli_retention';
import { SliRetentionTask, TYPE } from './sli_retention_task';

jest.mock('./run_sli_retention');

const mockRunSliRetention = jest.mocked(runSliRetention);

const TASK_ID = `${TYPE}:1.0.0`;

const baseConfig: SLOConfig = {
  sloOrphanSummaryCleanUpTaskEnabled: true,
  tempSummaryCleanupTaskEnabled: true,
  healthScanTaskEnabled: true,
  staleInstancesCleanupTaskEnabled: false,
  compositeSloSummaryTaskEnabled: true,
  enabled: true,
};

const createTaskInstance = (id: string = TASK_ID) =>
  taskManagerMock.createTask({ id, taskType: TYPE, params: {}, state: {} });

const createStartPlugins = () => {
  const taskManager = taskManagerMock.createStart();
  const licensing = licensingMock.createStart();
  const setLicense = (type: 'platinum' | 'basic') =>
    licensing.getLicense.mockResolvedValue(licensingMock.createLicense({ license: { type } }));
  setLicense('platinum');
  const plugins = { licensing, taskManager } as unknown as SLOPluginStartDependencies;
  return { plugins, taskManager, setLicense };
};

describe('SliRetentionTask', () => {
  let loggingSystem: ReturnType<typeof loggingSystemMock.create>;
  let soRepository: ReturnType<typeof savedObjectsRepositoryMock.create>;
  let signal: AbortSignal;

  const createTask = (config: Partial<SLOConfig> = {}) => {
    const core = coreMock.createSetup();
    const coreStart = coreMock.createStart();
    coreStart.savedObjects.createInternalRepository.mockReturnValue(soRepository);
    core.getStartServices.mockResolvedValue([coreStart, {}, {}]);

    return new SliRetentionTask({
      core,
      taskManager: taskManagerMock.createSetup(),
      logFactory: loggingSystem as unknown as LoggerFactory,
      config: { ...baseConfig, ...config },
    });
  };

  const mockStored = (attributes?: StoredSLOGlobalSettings) => {
    if (!attributes) {
      soRepository.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError('slo-global-settings')
      );
      return;
    }
    soRepository.get.mockResolvedValue({
      id: 'slo-global-settings-singleton',
      type: 'slo-global-settings',
      references: [],
      attributes,
    });
  };

  const storedRetention = (enabled: boolean, periodDays: number) =>
    mockStored({
      sliRetention: { enabled, periodDays, updatedAt: '2026-11-24T10:00:00.000Z' },
    });

  beforeEach(() => {
    jest.clearAllMocks();
    loggingSystem = loggingSystemMock.create();
    soRepository = savedObjectsRepositoryMock.create();
    signal = new AbortController().signal;
    mockRunSliRetention.mockResolvedValue([]);
  });

  describe('start', () => {
    it('schedules the task every day', async () => {
      const { plugins, taskManager } = createStartPlugins();

      await createTask().start(plugins);

      expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ id: TASK_ID, taskType: TYPE, schedule: { interval: '1d' } })
      );
    });

    it('does not schedule the task without a platinum license', async () => {
      const { plugins, taskManager, setLicense } = createStartPlugins();
      setLicense('basic');

      await createTask().start(plugins);

      expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
    });
  });

  describe('runTask', () => {
    const startTask = async (config: Partial<SLOConfig> = {}) => {
      const task = createTask(config);
      const startPlugins = createStartPlugins();
      await task.start(startPlugins.plugins);
      return { task, ...startPlugins };
    };

    it('does nothing when the task was not started', async () => {
      storedRetention(true, 200);

      await createTask().runTask(createTaskInstance(), signal);

      expect(mockRunSliRetention).not.toHaveBeenCalled();
    });

    it('deletes an outdated task instance', async () => {
      const { task } = await startTask();

      const result = await task.runTask(createTaskInstance(`${TYPE}:0.0.1`), signal);

      expect(result).toEqual({ state: {}, shouldDeleteTask: true });
      expect(mockRunSliRetention).not.toHaveBeenCalled();
    });

    it('does nothing when the license is downgraded below platinum', async () => {
      storedRetention(true, 200);
      const { task, setLicense } = await startTask();
      setLicense('basic');

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      expect(soRepository.get).not.toHaveBeenCalled();
      expect(mockRunSliRetention).not.toHaveBeenCalled();
    });

    it('does nothing when SLI retention was never set', async () => {
      mockStored();
      const { task } = await startTask();

      await task.runTask(createTaskInstance(), signal);

      expect(mockRunSliRetention).not.toHaveBeenCalled();
    });

    it('does nothing when the stored SLI retention is disabled', async () => {
      storedRetention(false, 200);
      const { task } = await startTask();

      await task.runTask(createTaskInstance(), signal);

      expect(mockRunSliRetention).not.toHaveBeenCalled();
    });

    it('applies the stored SLI retention period', async () => {
      storedRetention(true, 200);
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      expect(mockRunSliRetention).toHaveBeenCalledWith(
        expect.objectContaining({ periodDays: 200, signal })
      );
    });

    it('lets the kibana.yml override disable a stored SLI retention', async () => {
      storedRetention(true, 200);
      const { task } = await startTask({ sliRetention: { enabled: false, periodDays: 365 } });

      await task.runTask(createTaskInstance(), signal);

      expect(mockRunSliRetention).not.toHaveBeenCalled();
    });

    it('applies the kibana.yml override over the stored SLI retention', async () => {
      storedRetention(false, 200);
      const { task } = await startTask({ sliRetention: { enabled: true, periodDays: 400 } });

      await task.runTask(createTaskInstance(), signal);

      expect(mockRunSliRetention).toHaveBeenCalledWith(
        expect.objectContaining({ periodDays: 400 })
      );
    });

    it.each([10, 5000])(
      'refuses to delete with an out-of-bounds period of %s days',
      async (periodDays) => {
        storedRetention(true, periodDays);
        const { task } = await startTask();

        await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

        expect(mockRunSliRetention).not.toHaveBeenCalled();
        expect(loggingSystemMock.collect(loggingSystem).warn).toEqual([
          [`Skipping SLI retention: invalid retention period of ${periodDays} days from settings`],
        ]);
      }
    );

    it('logs an error and completes when the retention run fails', async () => {
      storedRetention(true, 200);
      mockRunSliRetention.mockRejectedValue(new Error('forbidden'));
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      expect(loggingSystemMock.collect(loggingSystem).error).toEqual([
        ['Failed to apply SLI retention: forbidden'],
      ]);
    });
  });
});
