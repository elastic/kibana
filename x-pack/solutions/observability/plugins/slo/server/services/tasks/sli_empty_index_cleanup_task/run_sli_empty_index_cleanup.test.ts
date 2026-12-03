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

const OLD_BASE_INDEX = '.slo-observability.sli-v3.5';

// A full page of transforms writing to the current base index.
const FULL_TRANSFORM_PAGE = Array.from({ length: 1000 }, () => '.slo-observability.sli-v3.6');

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

  const mockTransformPages = (count: number, pages: string[][]): void => {
    for (const page of pages) {
      esClient.transform.getTransform.mockResolvedValueOnce({
        count,
        transforms: page.map((index, i) => ({
          id: `slo-${i}`,
          source: { index: 'source-index' },
          dest: { index },
        })),
      });
    }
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
        [OLD_BASE_INDEX]: { primaries: { docs: { count: 0, total_size_in_bytes: 0 } } },
      },
    });

    await run();

    expect(logger.warn).toHaveBeenCalledWith(
      'Skipping the empty SLI index cleanup: the stats of 1 shards could not be read'
    );
    expect(esClient.transform.getTransform).not.toHaveBeenCalled();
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

    expect(esClient.transform.getTransform).not.toHaveBeenCalled();
    expect(esClient.indices.delete).not.toHaveBeenCalled();
  });

  it('keeps an index without stats', async () => {
    mockDocsCounts({ [emptyDatedIndex(0)]: undefined });

    await run();

    expect(esClient.indices.delete).not.toHaveBeenCalled();
  });

  it('does not list the transforms when no old base index is empty', async () => {
    mockDocsCounts({
      [emptyDatedIndex(0)]: 0,
      '.slo-observability.sli-v3.6': 0,
      [OLD_BASE_INDEX]: 4,
    });

    await run();

    expect(esClient.transform.getTransform).not.toHaveBeenCalled();
    expect(deletedIndices()).toEqual([emptyDatedIndex(0)]);
  });

  it('lists the SLO transforms by pages and keeps the old base indices they write to', async () => {
    mockDocsCounts({
      [OLD_BASE_INDEX]: 0,
      '.slo-observability.sli-v3.4': 0,
      '.slo-observability.sli-v3': 0,
    });
    mockTransformPages(1001, [FULL_TRANSFORM_PAGE, ['.slo-observability.sli-v3.4']]);

    await run();

    expect(esClient.transform.getTransform).toHaveBeenCalledTimes(2);
    expect(esClient.transform.getTransform).toHaveBeenNthCalledWith(
      1,
      {
        transform_id: 'slo-*',
        from: 0,
        size: 1000,
        allow_no_match: true,
        filter_path: 'count,transforms.dest.index',
      },
      { signal: abortController.signal }
    );
    expect(esClient.transform.getTransform).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ from: 1000 }),
      { signal: abortController.signal }
    );
    expect(deletedIndices()).toEqual([OLD_BASE_INDEX, '.slo-observability.sli-v3']);
    expect(logger.info).toHaveBeenCalledWith(
      'Deleting 2 empty SLI indices (dated: 0, old base: 2)'
    );
  });

  it('keeps the old base indices when the transforms cannot all be listed', async () => {
    mockDocsCounts({ [OLD_BASE_INDEX]: 0, [emptyDatedIndex(0)]: 0 });
    mockTransformPages(3, [['.slo-observability.sli-v3.6'], []]);

    await run();

    expect(logger.warn).toHaveBeenCalledWith(
      'Listed 1 of 3 SLO transforms, keeping old SLI base indices'
    );
    expect(deletedIndices()).toEqual([emptyDatedIndex(0)]);
  });

  it('keeps the old base indices when the transforms change between pages', async () => {
    mockDocsCounts({ [OLD_BASE_INDEX]: 0, [emptyDatedIndex(0)]: 0 });
    mockTransformPages(1002, [FULL_TRANSFORM_PAGE]);
    mockTransformPages(1001, [[OLD_BASE_INDEX]]);

    await run();

    expect(logger.warn).toHaveBeenCalledWith(
      'SLO transforms changed while listing them, keeping old SLI base indices'
    );
    expect(deletedIndices()).toEqual([emptyDatedIndex(0)]);
  });

  it('keeps the old base indices when the transform listing fails', async () => {
    mockDocsCounts({ [OLD_BASE_INDEX]: 0, [emptyDatedIndex(0)]: 0 });
    esClient.transform.getTransform.mockRejectedValue(new Error('forbidden'));

    await run();

    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to list SLO transforms, keeping old SLI base indices: forbidden'
    );
    expect(deletedIndices()).toEqual([emptyDatedIndex(0)]);
  });

  it('rethrows an abort of the transform listing', async () => {
    mockDocsCounts({ [OLD_BASE_INDEX]: 0, [emptyDatedIndex(0)]: 0 });
    const abortError = new errors.RequestAbortedError('Request aborted');
    esClient.transform.getTransform.mockRejectedValue(abortError);

    await expect(run()).rejects.toBe(abortError);

    expect(esClient.indices.delete).not.toHaveBeenCalled();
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
