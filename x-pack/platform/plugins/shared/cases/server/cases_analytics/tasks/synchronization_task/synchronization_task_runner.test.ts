/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type {
  IndicesGetMappingResponse,
  TasksTaskInfo,
} from '@elastic/elasticsearch/lib/api/types';
import { errors as esErrors } from '@elastic/elasticsearch';

import { SynchronizationTaskRunner } from './synchronization_task_runner';
import type { ConcreteTaskInstance } from '@kbn/task-manager-plugin/server';
import { isRetryableError } from '@kbn/task-manager-plugin/server/task_running';
import { getCasesDestinationIndexName } from '../../cases_index/constants';
import { CAISyncTypes, destinationIndexBySyncType } from '../../constants';
import { CAI_CASES_INDEX_SCRIPT_ID } from '../../cases_index/painless_scripts';
import { reindexCasesWithObservables } from '../../cases_index/reindex_with_observables';
import { repairObservablePreviews } from '../../cases_index/repair_observable_previews';

jest.mock('../../cases_index/reindex_with_observables');
jest.mock('../../cases_index/repair_observable_previews');

describe('SynchronizationTaskRunner', () => {
  const logger = loggingSystemMock.createLogger();
  const esClient = elasticsearchServiceMock.createElasticsearchClient();

  const destIndex = getCasesDestinationIndexName('default', 'securitySolution');

  const painlessScriptId = 'painlessScriptId';
  const painlessScript = {
    lang: 'painless',
    source: 'ctx._source.remove("foobar");',
  };

  const lastSyncSuccess = new Date('2025-06-10T09:25:00.000Z');
  const lastSyncAttempt = new Date('2025-06-10T09:30:00.000Z');
  const newAttemptTime = new Date('2025-06-10T09:40:00.000Z');

  const esReindexTaskId = 'foobar';

  const taskInstance = {
    params: {
      owner: 'securitySolution',
      spaceId: 'default',
    },
    state: CAISyncTypes.reduce(
      (acc, syncType) => {
        acc[syncType] = {
          lastSyncSuccess,
          lastSyncAttempt,
          esReindexTaskId,
          syncType,
        };
        return acc;
      },
      {} as Record<string, unknown>
    ),
  } as unknown as ConcreteTaskInstance;

  let taskRunner: SynchronizationTaskRunner;

  const analyticsConfig = {
    index: {
      enabled: true,
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(newAttemptTime);
    esClient.indices.getMapping.mockResolvedValue({
      ...(CAISyncTypes.reduce(
        (acc, syncType) => {
          acc[destinationIndexBySyncType(syncType, 'default', 'securitySolution')] = {
            mappings: {
              _meta: {
                painless_script_id: painlessScriptId,
              },
            },
          };
          return acc;
        },
        {} as Record<string, unknown>
      ) as IndicesGetMappingResponse),
    });

    esClient.getScript.mockResolvedValue({
      found: true,
      _id: painlessScriptId,
      script: painlessScript,
    });

    esClient.reindex.mockResolvedValue({
      task: esReindexTaskId,
    });

    esClient.indices.exists.mockResolvedValue(true);
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  it('only advances the case cursor after indexing and repairing standalone previews', async () => {
    const mixedStoreScript = {
      found: true,
      _id: CAI_CASES_INDEX_SCRIPT_ID,
      script: painlessScript,
    };
    esClient.getScript.mockResolvedValueOnce(mixedStoreScript);
    const cursor = { pitId: 'snapshot', searchAfter: [499] };
    jest.mocked(reindexCasesWithObservables).mockResolvedValueOnce(cursor);
    jest.mocked(repairObservablePreviews).mockResolvedValueOnce('next');
    const deps = {
      logger,
      getESClient: async () => esClient,
      taskInstance: {
        ...taskInstance,
        state: { cai_cases_sync: { lastSyncSuccess, observablePreviewAfter: 'previous' } },
      },
      analyticsConfig,
    };
    const paused = await new SynchronizationTaskRunner(deps).run();
    expect(paused?.runAt).toEqual(newAttemptTime);
    expect(paused?.state.cai_cases_sync).toEqual({
      syncType: 'cai_cases_sync',
      lastSyncSuccess,
      lastSyncAttempt: newAttemptTime,
      observablePreviewAfter: 'previous',
      caseReindex: cursor,
    });
    expect(repairObservablePreviews).not.toHaveBeenCalled();
    esClient.getScript.mockResolvedValueOnce(mixedStoreScript);
    jest.setSystemTime(newAttemptTime.getTime() + 30_000);
    const result = await new SynchronizationTaskRunner({
      ...deps,
      taskInstance: { ...taskInstance, state: paused?.state ?? {} },
    }).run();
    expect(reindexCasesWithObservables).toHaveBeenCalledWith(
      expect.objectContaining({ esClient, destIndex, scriptId: CAI_CASES_INDEX_SCRIPT_ID })
    );
    expect(repairObservablePreviews).toHaveBeenCalledWith(
      expect.objectContaining({
        esClient,
        destIndex,
        spaceId: 'default',
        owner: 'securitySolution',
        after: 'previous',
      })
    );
    expect(result?.state.cai_cases_sync).toEqual({
      syncType: 'cai_cases_sync',
      lastSyncSuccess: newAttemptTime,
      lastSyncAttempt: newAttemptTime,
      observablePreviewAfter: 'next',
    });
  });

  it('reindexes when the previous sync task is completed and the index is available', async () => {
    esClient.tasks.get.mockResolvedValueOnce({
      completed: true,
      task: {} as TasksTaskInfo,
    });

    const getESClient = async () => esClient;

    taskRunner = new SynchronizationTaskRunner({
      logger,
      getESClient,
      taskInstance,
      analyticsConfig,
    });

    const result = await taskRunner.run();

    expect(esClient.tasks.get).toHaveBeenCalledWith({ task_id: esReindexTaskId });
    expect(esClient.cluster.health).toHaveBeenCalledWith({
      index: destIndex,
      wait_for_status: 'green',
      timeout: '30s',
    });
    expect(esClient.indices.getMapping).toHaveBeenCalledWith({ index: destIndex });
    expect(esClient.getScript).toHaveBeenCalledWith({ id: painlessScriptId });
    expect(esClient.reindex).toHaveBeenCalledWith({
      source: {
        index: '.kibana_alerting_cases',
        /*
         * The previous attempt was successful so we will reindex with
         * a new time.
         *
         * SYNCHRONIZATION_QUERIES_DICTIONARY[syncType](lastSyncAttempt)
         */
        query: {
          bool: {
            filter: [
              {
                term: {
                  type: 'cases',
                },
              },
              {
                term: {
                  namespaces: 'default',
                },
              },
              {
                term: {
                  'cases.owner': 'securitySolution',
                },
              },
            ],
            must: [
              {
                bool: {
                  should: [
                    { range: { updated_at: { gte: `${lastSyncAttempt.toISOString()}||-30s` } } },
                    {
                      range: {
                        'cases.created_at': {
                          gte: lastSyncAttempt.toISOString(),
                        },
                      },
                    },
                    {
                      range: {
                        'cases.updated_at': {
                          gte: lastSyncAttempt.toISOString(),
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
      dest: { index: destIndex },
      script: {
        id: painlessScriptId,
      },
      refresh: true,
      wait_for_completion: false,
    });

    expect(result?.state.cai_cases_sync).toEqual({
      // because the previous sync task was completed lastSyncSuccess is now lastSyncAttempt
      lastSyncSuccess: lastSyncAttempt,
      // we set a new value for lastSyncAttempt
      lastSyncAttempt: newAttemptTime,
      esReindexTaskId,
      syncType: 'cai_cases_sync',
    });
  });

  it('reindexes using the lookback window when there is no previous sync task and the index is available', async () => {
    /*
     * If lastSyncSuccess is missing we reindex only SOs that were
     * created/updated in the last 5 minutes.
     */
    const expectedSyncTime = new Date(newAttemptTime.getTime() - 5 * 60 * 1000);

    const getESClient = async () => esClient;

    taskRunner = new SynchronizationTaskRunner({
      logger,
      getESClient,
      taskInstance: {
        ...taskInstance,
        state: {},
      },
      analyticsConfig,
    });

    const result = await taskRunner.run();

    expect(esClient.reindex).toHaveBeenCalledWith({
      source: {
        index: '.kibana_alerting_cases',
        /*
         * The previous attempt was successful so we will reindex with
         * a new time.
         *
         * SYNCHRONIZATION_QUERIES_DICTIONARY[syncType](lastSyncAttempt)
         */
        query: {
          bool: {
            filter: [
              {
                term: {
                  type: 'cases',
                },
              },
              {
                term: {
                  namespaces: 'default',
                },
              },
              {
                term: {
                  'cases.owner': 'securitySolution',
                },
              },
            ],
            must: [
              {
                bool: {
                  should: [
                    { range: { updated_at: { gte: `${expectedSyncTime.toISOString()}||-30s` } } },
                    {
                      range: {
                        'cases.created_at': {
                          gte: expectedSyncTime.toISOString(),
                        },
                      },
                    },
                    {
                      range: {
                        'cases.updated_at': {
                          gte: expectedSyncTime.toISOString(),
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
      dest: { index: destIndex },
      script: {
        id: painlessScriptId,
      },
      refresh: true,
      wait_for_completion: false,
    });

    expect(result?.state.cai_cases_sync).toEqual({
      lastSyncSuccess: undefined,
      lastSyncAttempt: newAttemptTime,
      esReindexTaskId,
      syncType: 'cai_cases_sync',
    });
  });

  it('reindexes when the previous sync task failed', async () => {
    esClient.tasks.get.mockResolvedValueOnce({
      completed: true,
      task: {} as TasksTaskInfo,
      error: { type: 'reindex_error', reason: 'Reindex failed' },
    });

    const getESClient = async () => esClient;

    taskRunner = new SynchronizationTaskRunner({
      logger,
      getESClient,
      taskInstance,
      analyticsConfig,
    });

    const result = await taskRunner.run();

    expect(esClient.reindex).toHaveBeenCalledWith({
      source: {
        index: '.kibana_alerting_cases',
        /*
         * The previous attempt was unsuccessful so we will reindex with
         * the old lastSyncSuccess. And updated the attempt time.
         *
         * SYNCHRONIZATION_QUERIES_DICTIONARY[syncType](lastSyncSuccess)
         */
        query: {
          bool: {
            filter: [
              {
                term: {
                  type: 'cases',
                },
              },
              {
                term: {
                  namespaces: 'default',
                },
              },
              {
                term: {
                  'cases.owner': 'securitySolution',
                },
              },
            ],
            must: [
              {
                bool: {
                  should: [
                    { range: { updated_at: { gte: `${lastSyncSuccess.toISOString()}||-30s` } } },
                    {
                      range: {
                        'cases.created_at': {
                          gte: lastSyncSuccess.toISOString(),
                        },
                      },
                    },
                    {
                      range: {
                        'cases.updated_at': {
                          gte: lastSyncSuccess.toISOString(),
                        },
                      },
                    },
                  ],
                },
              },
            ],
          },
        },
      },
      dest: { index: destIndex },
      script: {
        id: painlessScriptId,
      },
      refresh: true,
      wait_for_completion: false,
    });

    expect(result?.state.cai_cases_sync).toEqual({
      // because the previous sync task failed we do not update this value
      lastSyncSuccess,
      // we set a new value for lastSyncAttempt
      lastSyncAttempt: newAttemptTime,
      esReindexTaskId,
      syncType: 'cai_cases_sync',
    });
  });

  it('returns the previous state if the previous task is still running', async () => {
    esClient.tasks.get.mockResolvedValueOnce({
      completed: false,
      task: {} as TasksTaskInfo,
    });

    const getESClient = async () => esClient;

    taskRunner = new SynchronizationTaskRunner({
      logger,
      getESClient,
      taskInstance,
      analyticsConfig,
    });

    const result = await taskRunner.run();

    expect(esClient.reindex).not.toHaveBeenCalled();
    expect(result).toEqual({
      state: taskInstance.state,
    });
  });

  it('skips execution if the index does not exist', async () => {
    esClient.indices.exists.mockResolvedValueOnce(false);

    const getESClient = async () => esClient;

    taskRunner = new SynchronizationTaskRunner({
      logger,
      getESClient,
      taskInstance,
      analyticsConfig,
    });

    await taskRunner.run();

    expect(esClient.cluster.health).not.toHaveBeenCalled();
    expect(esClient.reindex).not.toHaveBeenCalled();

    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.debug).toHaveBeenCalledWith(
      '[.internal.cases.securitysolution-default] Destination index does not exist, skipping synchronization task.',
      { tags: ['cai-synchronization', '.internal.cases.securitysolution-default'] }
    );
  });

  describe('Error handling', () => {
    it('calls throwRetryableError if the esClient throws a retryable error', async () => {
      esClient.tasks.get.mockRejectedValueOnce(new esErrors.ConnectionError('My retryable error'));

      const getESClient = async () => esClient;

      taskRunner = new SynchronizationTaskRunner({
        logger,
        getESClient,
        taskInstance,
        analyticsConfig,
      });

      try {
        await taskRunner.run();
      } catch (e) {
        expect(isRetryableError(e)).toBe(true);
      }

      expect(logger.error).toHaveBeenCalledWith(
        '[.internal.cases.securitysolution-default] Synchronization reindex failed. Error: My retryable error',
        {
          tags: [
            'cai-synchronization',
            'cai-synchronization-error',
            '.internal.cases.securitysolution-default',
          ],
        }
      );
    });

    it('calls throwUnrecoverableError if execution throws a non-retryable error', async () => {
      esClient.tasks.get.mockRejectedValueOnce(new Error('My unrecoverable error'));

      const getESClient = async () => esClient;

      taskRunner = new SynchronizationTaskRunner({
        logger,
        getESClient,
        taskInstance,
        analyticsConfig,
      });

      try {
        await taskRunner.run();
      } catch (e) {
        expect(isRetryableError(e)).toBe(null);
      }

      expect(logger.error).toHaveBeenCalledWith(
        '[.internal.cases.securitysolution-default] Synchronization reindex failed. Error: My unrecoverable error',
        {
          tags: [
            'cai-synchronization',
            'cai-synchronization-error',
            '.internal.cases.securitysolution-default',
          ],
        }
      );
    });
  });

  describe('Analytics index disabled', () => {
    const analyticsConfigDisabled = {
      index: {
        enabled: false,
      },
    };

    it('does not call the reindex API if analytics is disabled', async () => {
      const getESClient = async () => esClient;

      taskRunner = new SynchronizationTaskRunner({
        logger,
        getESClient,
        taskInstance,
        analyticsConfig: analyticsConfigDisabled,
      });

      await taskRunner.run();

      expect(esClient.tasks.get).not.toHaveBeenCalled();
      expect(esClient.cluster.health).not.toHaveBeenCalled();
      expect(esClient.reindex).not.toHaveBeenCalled();
    });
  });
});
