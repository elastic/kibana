/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import { coreMock, loggingSystemMock, savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core-saved-objects-server';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { BehaviorSubject, EMPTY, Subject } from 'rxjs';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { SliRetention } from '../../../domain/models';
import { SLO_GLOBAL_SETTINGS_ID, SO_SLO_GLOBAL_SETTINGS_TYPE } from '../../../saved_objects';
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
  sliEmptyIndexCleanupTaskEnabled: true,
  enabled: true,
};

const createTaskInstance = (id: string = TASK_ID) =>
  taskManagerMock.createTask({ id, taskType: TYPE, params: {}, state: {} });

const createStartPlugins = () => {
  const taskManager = taskManagerMock.createStart();
  const licensing = licensingMock.createStart();
  const setLicense = (type: 'platinum' | 'basic') => {
    licensing.license$ = new BehaviorSubject(licensingMock.createLicense({ license: { type } }));
  };
  const setLicensePending = () => {
    licensing.license$ = new Subject();
  };
  const setLicenseUnavailable = () => {
    licensing.license$ = EMPTY;
  };
  setLicense('platinum');
  const plugins = { licensing, taskManager } as unknown as SLOPluginStartDependencies;
  return { plugins, taskManager, setLicense, setLicensePending, setLicenseUnavailable };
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
      logFactory: loggingSystem,
      config: { ...baseConfig, ...config },
    });
  };

  const storedRetention = (retention?: SliRetention) => {
    if (!retention) {
      soRepository.get.mockRejectedValue(
        SavedObjectsErrorHelpers.createGenericNotFoundError(SO_SLO_GLOBAL_SETTINGS_TYPE)
      );
      return;
    }
    soRepository.get.mockResolvedValue({
      id: SLO_GLOBAL_SETTINGS_ID,
      type: SO_SLO_GLOBAL_SETTINGS_TYPE,
      references: [],
      attributes: { sliRetention: { ...retention, updatedAt: '2026-11-24T10:00:00.000Z' } },
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    loggingSystem = loggingSystemMock.create();
    soRepository = savedObjectsRepositoryMock.create();
    signal = new AbortController().signal;
    mockRunSliRetention.mockResolvedValue();
  });

  describe('start', () => {
    it('schedules the task every day', async () => {
      const { plugins, taskManager } = createStartPlugins();

      await createTask().start(plugins);

      expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ id: TASK_ID, taskType: TYPE, schedule: { interval: '1d' } })
      );
    });

    it('schedules the task without a platinum license, which is checked on each run', async () => {
      const { plugins, taskManager, setLicense } = createStartPlugins();
      setLicense('basic');

      await createTask().start(plugins);

      expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ id: TASK_ID })
      );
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
      storedRetention({ enabled: true, periodDays: 200 });

      await createTask().runTask(createTaskInstance(), signal);

      expect(mockRunSliRetention).not.toHaveBeenCalled();
    });

    it('deletes an outdated task instance', async () => {
      const { task } = await startTask();

      const result = await task.runTask(createTaskInstance(`${TYPE}:0.0.1`), signal);

      expect(result).toEqual({ state: {}, shouldDeleteTask: true });
      expect(mockRunSliRetention).not.toHaveBeenCalled();
    });

    it('stops waiting for the license when the run is cancelled', async () => {
      storedRetention({ enabled: true, periodDays: 200 });
      const { task, setLicensePending } = await startTask();
      setLicensePending();
      const abortController = new AbortController();

      const run = task.runTask(createTaskInstance(), abortController.signal);
      abortController.abort();

      await expect(run).resolves.toEqual({ state: {} });
      expect(mockRunSliRetention).not.toHaveBeenCalled();
    });

    it('reports a failed run when the license stream ends without a license', async () => {
      storedRetention({ enabled: true, periodDays: 200 });
      const { task, setLicenseUnavailable } = await startTask();
      setLicenseUnavailable();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({
        state: {},
        error: expect.any(Error),
      });
      expect(mockRunSliRetention).not.toHaveBeenCalled();
    });

    it('does nothing when the license is downgraded below platinum', async () => {
      storedRetention({ enabled: true, periodDays: 200 });
      const { task, setLicense } = await startTask();
      setLicense('basic');

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      expect(soRepository.get).not.toHaveBeenCalled();
      expect(mockRunSliRetention).not.toHaveBeenCalled();
    });

    it.each<[string, SliRetention | undefined]>([
      ['SLI retention was never set', undefined],
      ['the stored SLI retention is disabled', { enabled: false, periodDays: 200 }],
    ])('does nothing when %s', async (_, stored) => {
      storedRetention(stored);
      const { task } = await startTask();

      await task.runTask(createTaskInstance(), signal);

      expect(mockRunSliRetention).not.toHaveBeenCalled();
    });

    it('applies the stored SLI retention period', async () => {
      storedRetention({ enabled: true, periodDays: 200 });
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      expect(mockRunSliRetention).toHaveBeenCalledWith(
        expect.objectContaining({ periodDays: 200, signal })
      );
    });

    it('applies the kibana.yml override without reading the stored SLI retention', async () => {
      const { task } = await startTask({ sliRetention: { enabled: true, periodDays: 400 } });

      await task.runTask(createTaskInstance(), signal);

      expect(soRepository.get).not.toHaveBeenCalled();
      expect(mockRunSliRetention).toHaveBeenCalledWith(
        expect.objectContaining({ periodDays: 400 })
      );
    });

    it.each([10, 5000])(
      'refuses to delete with an out-of-bounds period of %s days',
      async (periodDays) => {
        storedRetention({ enabled: true, periodDays });
        const { task } = await startTask();

        await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

        expect(mockRunSliRetention).not.toHaveBeenCalled();
        expect(loggingSystemMock.collect(loggingSystem).warn).toEqual([
          [`Skipping SLI retention: invalid retention period of ${periodDays} days from settings`],
        ]);
      }
    );

    it('reports a failed run when the retention run fails', async () => {
      storedRetention({ enabled: true, periodDays: 200 });
      const error = new Error('forbidden');
      mockRunSliRetention.mockRejectedValue(error);
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({
        state: {},
        error,
      });
    });

    it('reports a successful run when the retention run is cancelled', async () => {
      storedRetention({ enabled: true, periodDays: 200 });
      mockRunSliRetention.mockRejectedValue(new errors.RequestAbortedError('Request aborted'));
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });
    });
  });
});
