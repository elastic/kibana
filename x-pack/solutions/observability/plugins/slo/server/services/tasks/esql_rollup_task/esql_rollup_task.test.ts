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
import { SO_SLO_ESQL_ROLLUP_STATE_TYPE, SO_SLO_TYPE } from '../../../saved_objects';
import type { SLOConfig } from '../../../types';
import { createESQLCustomIndicator, createSLO } from '../../fixtures/slo';
import type { EsqlRollupState } from '../../esql_rollup/esql_rollup_state_repository';
import { runEsqlRollup } from '../../esql_rollup/run_esql_rollup';
import type { EsqlRollupApiKeyService } from '../../esql_rollup/esql_rollup_api_key';
import { createEsqlRollupApiKeyService } from '../../esql_rollup/esql_rollup_api_key';
import { baseTaskConfig, createLicensedStartPlugins } from '../utils/task_fixtures.mock';
import { EsqlRollupTask, TYPE } from './esql_rollup_task';

jest.mock('../../esql_rollup/run_esql_rollup');
jest.mock('../../esql_rollup/esql_rollup_api_key');

const mockGetDecrypted = jest.fn();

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

  const givenSLOs = (ids: string[], states: Record<string, Partial<EsqlRollupState>> = {}) => {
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
    soRepository.bulkGet.mockImplementation(async (objects) => ({
      saved_objects: (objects ?? []).map(({ id }) => {
        const sloId = id.replace(/-1$/, '');
        return states[sloId]
          ? {
              id,
              type: SO_SLO_ESQL_ROLLUP_STATE_TYPE,
              references: [],
              attributes: { sloId, revision: 1, spaceId: 'space-1', ...states[sloId] },
            }
          : {
              id,
              type: SO_SLO_ESQL_ROLLUP_STATE_TYPE,
              references: [],
              error: { statusCode: 404, error: 'Not Found', message: 'not found' },
            };
      }),
    }));
  };

  const upserted = () =>
    soRepository.create.mock.calls.map(([, attributes]) => attributes as EsqlRollupState);

  const startTask = async (config: Partial<SLOConfig> = {}) => {
    const task = createTask(config);
    const startPlugins = createLicensedStartPlugins();
    await task.start(startPlugins.plugins);
    return { task, ...startPlugins };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(createEsqlRollupApiKeyService).mockReturnValue({
      getDecrypted: mockGetDecrypted,
    } as unknown as EsqlRollupApiKeyService);
    loggingSystem = loggingSystemMock.create();
    soRepository = savedObjectsRepositoryMock.create();
    signal = new AbortController().signal;
    mockGetDecrypted.mockResolvedValue({ id: 'key-id', apiKey: 'secret' });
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
      });
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      expect(mockRunEsqlRollup.mock.calls.map(([{ slo }]) => slo.id)).toEqual([
        'slo-cccc',
        'slo-bbbb',
        'slo-aaaa',
      ]);
      expect(mockRunEsqlRollup).toHaveBeenCalledWith(
        expect.objectContaining({ spaceId: 'space-1' })
      );
      const states = upserted();
      expect(states).toHaveLength(3);
      for (const state of states) {
        expect(state).toEqual({
          sloId: expect.any(String),
          revision: 1,
          spaceId: 'space-1',
          checkpoint: '2026-12-11T11:59:00.000Z',
          lastAttemptAt: expect.any(String),
          lastSuccessAt: state.lastAttemptAt,
        });
      }
    });

    it('records the error of a failed SLO, keeps its checkpoint and processes the others', async () => {
      givenSLOs(['slo-aaaa', 'slo-bbbb'], {
        'slo-aaaa': {
          checkpoint: '2026-12-11T10:00:00.000Z',
          lastAttemptAt: '2026-12-11T09:00:00.000Z',
          lastSuccessAt: '2026-12-11T09:00:00.000Z',
        },
      });
      mockRunEsqlRollup.mockImplementation(async ({ slo }) => {
        if (slo.id === 'slo-aaaa') {
          throw new Error('Unknown index [gone]');
        }
        return { chunks: 1, queries: 1, docs: 1, checkpoint: '2026-12-11T11:59:00.000Z' };
      });
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      const states = upserted();
      expect(states.find(({ sloId }) => sloId === 'slo-aaaa')).toEqual({
        sloId: 'slo-aaaa',
        revision: 1,
        spaceId: 'space-1',
        checkpoint: '2026-12-11T10:00:00.000Z',
        lastAttemptAt: expect.any(String),
        lastSuccessAt: '2026-12-11T09:00:00.000Z',
        lastError: 'Unknown index [gone]',
      });
      expect(states.find(({ sloId }) => sloId === 'slo-bbbb')).toMatchObject({
        lastSuccessAt: expect.any(String),
      });
      expect(loggingSystemMock.collect(loggingSystem).warn).toEqual([
        ['ES|QL rollup of SLO [slo-aaaa] failed: Unknown index [gone]'],
      ]);
    });

    it('records a missing API key as a failure of that SLO only', async () => {
      givenSLOs(['slo-aaaa', 'slo-bbbb']);
      mockGetDecrypted.mockImplementation(async (sloId: string) =>
        sloId === 'slo-aaaa' ? undefined : { id: 'key-id', apiKey: 'secret' }
      );
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });

      expect(mockRunEsqlRollup.mock.calls.map(([{ slo }]) => slo.id)).toEqual(['slo-bbbb']);
      expect(upserted().find(({ sloId }) => sloId === 'slo-aaaa')?.lastError).toMatch(
        /^no API key found for SLO \[slo-aaaa\]/
      );
    });

    it('stops quietly when the run is cancelled', async () => {
      givenSLOs(['slo-aaaa']);
      mockRunEsqlRollup.mockRejectedValue(new errors.RequestAbortedError('Request aborted'));
      const { task } = await startTask();

      await expect(task.runTask(createTaskInstance(), signal)).resolves.toEqual({ state: {} });
      expect(soRepository.create).not.toHaveBeenCalled();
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
