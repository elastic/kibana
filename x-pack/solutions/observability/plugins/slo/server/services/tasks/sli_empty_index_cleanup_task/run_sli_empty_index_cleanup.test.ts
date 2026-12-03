/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { ElasticsearchClientMock } from '@kbn/core/server/mocks';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { MockedLogger } from '@kbn/logging-mocks';
import { runSliEmptyIndexCleanup } from './run_sli_empty_index_cleanup';

const now = new Date('2026-12-02T00:00:00.000Z');

const emptyDatedIndex = (dayOffset: number) =>
  `.slo-observability.sli-v3.6.${new Date(Date.UTC(2025, 0, 2 + dayOffset))
    .toISOString()
    .slice(0, 10)}`;

const emptyDatedIndices = Array.from({ length: 120 }, (_, i) => emptyDatedIndex(i));

describe('runSliEmptyIndexCleanup', () => {
  let esClient: ElasticsearchClientMock;
  let logger: MockedLogger;
  let abortController: AbortController;

  const run = () =>
    runSliEmptyIndexCleanup({ esClient, logger, signal: abortController.signal, now });

  const mockDocsCounts = (docsCounts: Record<string, number | undefined>) => {
    esClient.indices.stats.mockResolvedValue({
      _shards: { total: 0, successful: 0, failed: 0 },
      _all: {},
      indices: Object.fromEntries(
        Object.entries(docsCounts).map(([index, count]) => [
          index,
          count === undefined ? {} : { primaries: { docs: { count, total_size_in_bytes: 0 } } },
        ])
      ),
    });
  };

  const deletedIndices = () => esClient.indices.delete.mock.calls.flatMap(([{ index }]) => index);

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    logger = loggingSystemMock.createLogger();
    abortController = new AbortController();
  });

  it('reads the docs count of the open SLI indices of every supported major version, hidden included', async () => {
    mockDocsCounts({});

    await run();

    expect(esClient.indices.stats).toHaveBeenCalledWith(
      {
        index: ['.slo-observability.sli-v3*'],
        metric: 'docs',
        expand_wildcards: ['open', 'hidden'],
        filter_path: ['_shards.failed', 'indices.*.primaries.docs.count', 'indices.*.health'],
      },
      { signal: abortController.signal }
    );
  });

  it('deletes nothing when the stats of some shards could not be read', async () => {
    esClient.indices.stats.mockResolvedValue({
      _shards: { total: 2, successful: 1, failed: 1 },
      _all: {},
      indices: {
        [emptyDatedIndex(0)]: { primaries: { docs: { count: 0, total_size_in_bytes: 0 } } },
      },
    });

    await run();

    expect(logger.warn).toHaveBeenCalledWith(
      'Skipping the empty SLI index cleanup: the stats of 1 shards could not be read'
    );
    expect(esClient.indices.delete).not.toHaveBeenCalled();
  });

  it('keeps a red index', async () => {
    esClient.indices.stats.mockResolvedValue({
      _shards: { total: 0, successful: 0, failed: 0 },
      _all: {},
      indices: {
        [emptyDatedIndex(0)]: {
          health: 'red',
          primaries: { docs: { count: 0, total_size_in_bytes: 0 } },
        },
      },
    });

    await run();

    expect(esClient.indices.delete).not.toHaveBeenCalled();
  });

  it('deletes nothing when no SLI index exists', async () => {
    esClient.indices.stats.mockResolvedValue({
      _shards: { total: 0, successful: 0, failed: 0 },
      _all: {},
    });

    await run();

    expect(esClient.indices.delete).not.toHaveBeenCalled();
  });

  it('keeps an index without stats', async () => {
    mockDocsCounts({ [emptyDatedIndex(0)]: undefined });

    await run();

    expect(esClient.indices.delete).not.toHaveBeenCalled();
  });

  it('deletes only the empty dated indices past the lookback, never a base index', async () => {
    mockDocsCounts({
      [emptyDatedIndex(0)]: 0,
      [emptyDatedIndex(1)]: 3,
      '.slo-observability.sli-v3.6': 0,
      '.slo-observability.sli-v3.5': 0,
    });

    await run();

    expect(deletedIndices()).toEqual([emptyDatedIndex(0)]);
    expect(logger.info).toHaveBeenCalledWith('Deleting 1 empty dated SLI indices');
  });

  it('deletes the empty indices in chunks of 50', async () => {
    mockDocsCounts(Object.fromEntries(emptyDatedIndices.map((index) => [index, 0])));

    await run();

    expect(esClient.indices.delete).toHaveBeenCalledTimes(3);
    expect(esClient.indices.delete).toHaveBeenNthCalledWith(
      1,
      { index: emptyDatedIndices.slice(0, 50), ignore_unavailable: true },
      { signal: abortController.signal }
    );
    expect(esClient.indices.delete).toHaveBeenNthCalledWith(
      3,
      { index: emptyDatedIndices.slice(100), ignore_unavailable: true },
      { signal: abortController.signal }
    );
    expect(logger.info).toHaveBeenCalledWith(
      `Deleted SLI indices: [${emptyDatedIndices.slice(100).join(', ')}]`
    );
  });

  it('stops at the abort signal', async () => {
    mockDocsCounts(Object.fromEntries(emptyDatedIndices.map((index) => [index, 0])));
    esClient.indices.delete.mockImplementationOnce(async () => {
      abortController.abort();
      return { acknowledged: true };
    });

    await expect(run()).rejects.toThrow();

    expect(esClient.indices.delete).toHaveBeenCalledTimes(1);
  });

  it('warns about the indices of an aborted delete request', async () => {
    mockDocsCounts({ [emptyDatedIndex(0)]: 0 });
    esClient.indices.delete.mockRejectedValueOnce(
      new errors.RequestAbortedError('Request aborted')
    );

    await expect(run()).rejects.toThrow();

    expect(logger.warn).toHaveBeenCalledWith(
      `Aborted while deleting SLI indices [${emptyDatedIndex(0)}]: these indices may be deleted`
    );
  });
});
