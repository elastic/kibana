/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { errors as esErrors } from '@elastic/elasticsearch';

import { BackfillTaskRunner } from './backfill_task_runner';
import type { ConcreteTaskInstance } from '@kbn/task-manager-plugin/server';
import { isRetryableError } from '@kbn/task-manager-plugin/server/task_running';
import { CAI_CASES_INDEX_SCRIPT_ID } from '../../cases_index/painless_scripts';
import { reindexCasesWithObservables } from '../../cases_index/reindex_with_observables';

jest.mock('../../cases_index/reindex_with_observables');

describe('BackfillTaskRunner', () => {
  const logger = loggingSystemMock.createLogger();
  const sourceIndex = '.source-index';
  const destIndex = '.dest-index';
  const sourceQuery = 'source-query';
  const taskInstance = {
    params: {
      sourceIndex,
      destIndex,
      sourceQuery,
    },
  } as unknown as ConcreteTaskInstance;

  let taskRunner: BackfillTaskRunner;

  const analyticsConfig = {
    index: {
      enabled: true,
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('backfills historical cases with the mixed-store script using existing task parameters', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.indices.getMapping.mockResolvedValue({
      [destIndex]: { mappings: { _meta: { painless_script_id: CAI_CASES_INDEX_SCRIPT_ID } } },
    });
    esClient.getScript.mockResolvedValue({
      found: true,
      _id: CAI_CASES_INDEX_SCRIPT_ID,
      script: { lang: 'painless', source: '' },
    });
    const deps = {
      logger,
      getESClient: async () => esClient,
      taskInstance,
      analyticsConfig,
    };
    const cursor = { pitId: 'snapshot', searchAfter: [499] };
    jest.mocked(reindexCasesWithObservables).mockResolvedValueOnce(cursor);
    const result = await new BackfillTaskRunner(deps).run();
    expect(result).toEqual({ runAt: expect.any(Date), state: { caseReindex: cursor } });
    expect(reindexCasesWithObservables).toHaveBeenCalledWith({
      esClient,
      sourceIndex,
      destIndex,
      sourceQuery,
      scriptId: CAI_CASES_INDEX_SCRIPT_ID,
      signal: expect.any(AbortSignal),
      cursor: undefined,
    });
    const resumed = new BackfillTaskRunner({
      ...deps,
      taskInstance: { ...taskInstance, state: result?.state ?? {} },
    });
    await expect(resumed.run()).resolves.toEqual({ state: {} });
    expect(reindexCasesWithObservables).toHaveBeenLastCalledWith(
      expect.objectContaining({ cursor })
    );
    expect(esClient.reindex).not.toHaveBeenCalled();
  });

  it('reindexes as expected', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    const painlessScriptId = 'painlessScriptId';
    const painlessScript = {
      lang: 'painless',
      source: 'ctx._source.remove("foobar");',
    };

    esClient.indices.getMapping.mockResolvedValue({
      [destIndex]: {
        mappings: {
          _meta: {
            painless_script_id: painlessScriptId,
          },
        },
      },
    });

    esClient.getScript.mockResolvedValueOnce({
      found: true,
      _id: painlessScriptId,
      script: painlessScript,
    });

    const getESClient = async () => esClient;

    taskRunner = new BackfillTaskRunner({
      logger,
      getESClient,
      taskInstance,
      analyticsConfig,
    });

    const result = await taskRunner.run();

    expect(esClient.cluster.health).toHaveBeenCalledWith({
      index: destIndex,
      wait_for_status: 'green',
      timeout: '30s',
    });
    expect(esClient.indices.getMapping).toHaveBeenCalledWith({ index: destIndex });
    expect(esClient.getScript).toHaveBeenCalledWith({ id: painlessScriptId });
    expect(esClient.reindex).toHaveBeenCalledWith({
      source: {
        index: sourceIndex,
        query: sourceQuery,
      },
      dest: { index: destIndex },
      script: {
        id: painlessScriptId,
      },
      refresh: true,
      wait_for_completion: false,
    });
    expect(result).toEqual({ state: {} });
  });

  describe('Error handling', () => {
    it('calls throwRetryableError if the esClient throws a retryable error', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.cluster.health.mockRejectedValueOnce(
        new esErrors.ConnectionError('My retryable error')
      );

      const getESClient = async () => esClient;

      taskRunner = new BackfillTaskRunner({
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

      expect(esClient.cluster.health).toHaveBeenCalledWith({
        index: destIndex,
        wait_for_status: 'green',
        timeout: '30s',
      });

      expect(logger.error).toHaveBeenCalledWith(
        '[.dest-index] Backfill reindex failed. Error: My retryable error',
        { tags: ['cai-backfill', 'cai-backfill-error', '.dest-index'] }
      );
    });

    it('calls throwUnrecoverableError if execution throws a non-retryable error', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.cluster.health.mockRejectedValueOnce(new Error('My unrecoverable error'));

      const getESClient = async () => esClient;

      taskRunner = new BackfillTaskRunner({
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
        '[.dest-index] Backfill reindex failed. Error: My unrecoverable error',
        { tags: ['cai-backfill', 'cai-backfill-error', '.dest-index'] }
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
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      const getESClient = async () => esClient;

      taskRunner = new BackfillTaskRunner({
        logger,
        getESClient,
        taskInstance,
        analyticsConfig: analyticsConfigDisabled,
      });

      await taskRunner.run();

      expect(esClient.cluster.health).not.toHaveBeenCalled();
      expect(esClient.reindex).not.toHaveBeenCalled();
    });
  });
});
