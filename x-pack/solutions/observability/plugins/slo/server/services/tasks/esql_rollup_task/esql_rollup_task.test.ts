/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { SavedObjectsFindResult } from '@kbn/core/server';
import { coreMock, loggingSystemMock, savedObjectsRepositoryMock } from '@kbn/core/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { storedSloDefinitionSchema } from '@kbn/slo-schema';
import { omit } from 'lodash';
import type { StoredSLODefinition } from '../../../domain/models';
import { SO_SLO_TYPE } from '../../../saved_objects';
import type { SLOConfig } from '../../../types';
import { createESQLCustomIndicator, createSLO } from '../../fixtures/slo';
import type { EsqlExecution } from '../../esql_rollup/esql_execution_repository';
import { createEsqlExecutionRepository } from '../../esql_rollup/esql_execution_repository';
import { createEsqlExecutionRepositoryMock } from '../../esql_rollup/esql_execution_repository.mock';
import { runEsqlRollup } from '../../esql_rollup/run_esql_rollup';
import { baseTaskConfig, createLicensedStartPlugins } from '../utils/task_fixtures.mock';
import { EsqlRollupTask, TYPE } from './esql_rollup_task';

jest.mock('../../esql_rollup/run_esql_rollup');
jest.mock('../../esql_rollup/esql_execution_repository');

const mockRunEsqlRollup = jest.mocked(runEsqlRollup);

const TASK_ID = `${TYPE}:1.0.0`;

const createTaskInstance = (id: string = TASK_ID) =>
  taskManagerMock.createTask({ id, taskType: TYPE, params: {}, state: {} });

const storedEsqlSLO = (id: string): SavedObjectsFindResult<StoredSLODefinition> => {
  const slo = createSLO({ id, indicator: createESQLCustomIndicator() });
  return {
    id,
    type: SO_SLO_TYPE,
    references: [],
    score: 1,
    namespaces: ['space-1'],
    attributes: storedSloDefinitionSchema.encode(omit(slo, 'artifacts')),
  };
};

describe('EsqlRollupTask', () => {
  let loggingSystem: ReturnType<typeof loggingSystemMock.create>;
  let soRepository: ReturnType<typeof savedObjectsRepositoryMock.create>;
  let signal: AbortSignal;
  let executionRepository: ReturnType<typeof createEsqlExecutionRepositoryMock>;

  const createTask = (config: Partial<SLOConfig> = {}) => {
    const core = coreMock.createSetup();
    const coreStart = coreMock.createStart();
    coreStart.savedObjects.createInternalRepository.mockReturnValue(soRepository);
    core.getStartServices.mockResolvedValue([coreStart, {}, {}]);

    return new EsqlRollupTask({
      core,
      taskManager: taskManagerMock.createSetup(),
      logFactory: loggingSystem,
      config: { ...baseTaskConfig, ...config },
    });
  };

  const givenSLOs = (
    ids: string[],
    executions: Record<string, Partial<EsqlExecution>> = Object.fromEntries(
      ids.map((id) => [id, {}])
    )
  ) => {
    soRepository.createPointInTimeFinder.mockReturnValue({
      close: jest.fn(),
      async *find() {
        yield {
          saved_objects: ids.map(storedEsqlSLO),
          total: ids.length,
          per_page: 500,
          page: 1,
        };
      },
    });
    executionRepository.bulkGet.mockResolvedValue(
      new Map(
        Object.entries(executions).map(([sloId, execution]) => [
          `${sloId}-1`,
          { sloId, revision: 1, spaceId: 'space-1', apiKeyId: 'key-id', ...execution },
        ])
      )
    );
  };

  const progressOf = (sloId: string) =>
    executionRepository.updateProgress.mock.calls
      .filter(([id]) => id === sloId)
      .map(([, , progress]) => progress);

  const startTask = async (config: Partial<SLOConfig> = {}) => {
    const task = createTask(config);
    const startPlugins = createLicensedStartPlugins();
    await task.start(startPlugins.plugins);
    return { task, ...startPlugins };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    executionRepository = createEsqlExecutionRepositoryMock();
    executionRepository.getDecryptedApiKey.mockResolvedValue({ id: 'key-id', apiKey: 'secret' });
    jest.mocked(createEsqlExecutionRepository).mockReturnValue(executionRepository);
    loggingSystem = loggingSystemMock.create();
    soRepository = savedObjectsRepositoryMock.create();
    signal = new AbortController().signal;
    mockRunEsqlRollup.mockResolvedValue({
      chunks: 1,
      queries: 1,
      docs: 3,
      checkpoint: '2026-12-11T11:59:00.000Z',
    });
  });

  describe('start', () => {
    it('schedules the task every minute', async () => {
      const { taskManager } = await startTask();

      expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ id: TASK_ID, taskType: TYPE, schedule: { interval: '1m' } })
      );
    });

    it('unschedules the task when disabled', async () => {
      const { taskManager } = await startTask({ esqlRollupTaskEnabled: false });

      expect(taskManager.removeIfExists).toHaveBeenCalledWith(TASK_ID);
      expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
    });
  });

  describe('runTask', () => {
    it('does nothing when the task was not started', async () => {
      givenSLOs(['slo-aaaa']);

      await createTask().runTask(createTaskInstance(), signal);

      expect(mockRunEsqlRollup).not.toHaveBeenCalled();
    });

    it('deletes an outdated task instance', async () => {
      const { task } = await startTask();

      const result = await task.runTask(createTaskInstance(`${TYPE}:0.0.1`), signal);

      expect(result).toEqual({ state: {}, shouldDeleteTask: true });
    });

    it('does nothing when the license is downgraded below platinum', async () => {
      givenSLOs(['slo-aaaa']);
      const { task, setLicense } = await startTask();
      setLicense('basic');

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });
      expect(mockRunEsqlRollup).not.toHaveBeenCalled();
    });

    it('finds the enabled ES|QL SLOs across all spaces', async () => {
      givenSLOs([]);
      const { task } = await startTask();

      await task.runTask(createTaskInstance(), signal);

      expect(soRepository.createPointInTimeFinder).toHaveBeenCalledWith(
        expect.objectContaining({
          type: SO_SLO_TYPE,
          namespaces: ['*'],
          filter:
            'slo.attributes.indicator.type: "sli.esql.custom" and slo.attributes.enabled: true',
        }),
        expect.anything()
      );
      expect(mockRunEsqlRollup).not.toHaveBeenCalled();
    });

    it('processes the least recently attempted SLOs first and records the success', async () => {
      givenSLOs(['slo-aaaa', 'slo-bbbb', 'slo-cccc'], {
        'slo-aaaa': { lastAttemptAt: '2026-12-11T11:00:00.000Z', lastError: 'old' },
        'slo-bbbb': { lastAttemptAt: '2026-12-11T10:00:00.000Z' },
        'slo-cccc': {},
      });
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      expect(mockRunEsqlRollup.mock.calls.map(([{ slo }]) => slo.id)).toEqual([
        'slo-cccc',
        'slo-bbbb',
        'slo-aaaa',
      ]);
      expect(executionRepository.updateProgress).toHaveBeenCalledTimes(3);
      for (const sloId of ['slo-aaaa', 'slo-bbbb', 'slo-cccc']) {
        const [progress] = progressOf(sloId);
        expect(progress).toEqual({
          checkpoint: '2026-12-11T11:59:00.000Z',
          lastAttemptAt: expect.any(String),
          lastSuccessAt: progress.lastAttemptAt,
          lastError: null,
        });
      }
      expect(executionRepository.getDecryptedApiKey).toHaveBeenCalledWith('slo-aaaa', 1);
      expect(executionRepository.create).not.toHaveBeenCalled();
    });

    it('runs the first rollup of a revision from no checkpoint', async () => {
      givenSLOs(['slo-aaaa', 'slo-bbbb'], {
        'slo-aaaa': {},
        'slo-bbbb': { checkpoint: '2026-12-11T10:00:00.000Z' },
      });
      const { task } = await startTask();

      await task.runTask(createTaskInstance(), signal);

      const checkpoints = Object.fromEntries(
        mockRunEsqlRollup.mock.calls.map(([{ slo, checkpoint }]) => [slo.id, checkpoint])
      );
      expect(checkpoints).toEqual({
        'slo-aaaa': undefined,
        'slo-bbbb': '2026-12-11T10:00:00.000Z',
      });
    });

    it('skips an SLO without execution document and never creates one', async () => {
      givenSLOs(['slo-aaaa', 'slo-bbbb'], { 'slo-bbbb': {} });
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      expect(mockRunEsqlRollup.mock.calls.map(([{ slo }]) => slo.id)).toEqual(['slo-bbbb']);
      expect(progressOf('slo-aaaa')).toEqual([]);
      expect(executionRepository.create).not.toHaveBeenCalled();
      expect(soRepository.create).not.toHaveBeenCalled();
      expect(loggingSystemMock.collect(loggingSystem).warn).toEqual([
        [
          'ES|QL SLO [slo-aaaa] revision [1] has no execution document: reset the SLO to resume its rollups',
        ],
      ]);
    });

    it('records the error of a failed SLO, keeps its checkpoint and processes the others', async () => {
      givenSLOs(['slo-aaaa', 'slo-bbbb'], {
        'slo-aaaa': {
          checkpoint: '2026-12-11T10:00:00.000Z',
          lastAttemptAt: '2026-12-11T09:00:00.000Z',
          lastSuccessAt: '2026-12-11T09:00:00.000Z',
        },
        'slo-bbbb': {},
      });
      mockRunEsqlRollup.mockImplementation(async ({ slo }) => {
        if (slo.id === 'slo-aaaa') {
          throw new Error('Unknown index [gone]');
        }
        return { chunks: 1, queries: 1, docs: 1, checkpoint: '2026-12-11T11:59:00.000Z' };
      });
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      expect(progressOf('slo-aaaa')).toEqual([
        { lastAttemptAt: expect.any(String), lastError: 'Unknown index [gone]' },
      ]);
      expect(progressOf('slo-bbbb')).toEqual([
        expect.objectContaining({ lastSuccessAt: expect.any(String), lastError: null }),
      ]);
      expect(loggingSystemMock.collect(loggingSystem).warn).toEqual([
        ['ES|QL rollup of SLO [slo-aaaa] failed: Unknown index [gone]'],
      ]);
    });

    it('does not fail the run when the progress of an SLO cannot be saved', async () => {
      givenSLOs(['slo-aaaa', 'slo-bbbb']);
      executionRepository.updateProgress.mockImplementation(async (sloId: string) => {
        if (sloId === 'slo-aaaa') {
          throw new Error('conflict');
        }
      });
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      expect(progressOf('slo-bbbb')).toEqual([
        expect.objectContaining({ lastSuccessAt: expect.any(String), lastError: null }),
      ]);
      expect(loggingSystemMock.collect(loggingSystem).warn).toEqual([
        ['ES|QL rollup of SLO [slo-aaaa] failed: conflict'],
        ['Failed to record the ES|QL rollup attempt of SLO [slo-aaaa]: conflict'],
      ]);
    });

    it('skips an SLO whose execution document was deleted since the run started', async () => {
      givenSLOs(['slo-aaaa', 'slo-bbbb']);
      executionRepository.getDecryptedApiKey.mockImplementation(async (sloId: string) =>
        sloId === 'slo-aaaa' ? undefined : { id: 'key-id', apiKey: 'secret' }
      );
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      expect(mockRunEsqlRollup.mock.calls.map(([{ slo }]) => slo.id)).toEqual(['slo-bbbb']);
      expect(progressOf('slo-aaaa')).toEqual([]);
    });

    it('records the attempt of a cancelled SLO without an error, so it is not picked first again', async () => {
      givenSLOs(['slo-aaaa']);
      mockRunEsqlRollup.mockRejectedValue(new errors.RequestAbortedError('Request aborted'));
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      expect(progressOf('slo-aaaa')).toEqual([{ lastAttemptAt: expect.any(String) }]);
      expect(loggingSystemMock.collect(loggingSystem).warn).toEqual([]);
    });

    it('does not start the SLOs still queued when the run is cancelled', async () => {
      givenSLOs(['slo-aaaa']);
      const controller = new AbortController();
      controller.abort();
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), controller.signal)).resolves.toEqual({
        state: {},
      });

      expect(mockRunEsqlRollup).not.toHaveBeenCalled();
      expect(executionRepository.updateProgress).not.toHaveBeenCalled();
    });

    it('reports a failed run when the SLOs cannot be listed', async () => {
      const error = new Error('unavailable');
      soRepository.createPointInTimeFinder.mockImplementation(() => {
        throw error;
      });
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({
        state: {},
        error,
      });
    });
  });
});
