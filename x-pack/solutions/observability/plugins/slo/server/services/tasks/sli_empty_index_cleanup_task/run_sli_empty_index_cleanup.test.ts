/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClientMock } from '@kbn/core/server/mocks';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import type { MockedLogger } from '@kbn/logging-mocks';
import { runSliEmptyIndexCleanup } from './run_sli_empty_index_cleanup';

// Cutoff with the 91-day lookback: 2026-09-02T00:00:00.000Z
const now = new Date('2026-12-02T00:00:00.000Z');

const OLD_DATED_INDEX = '.slo-observability.sli-v3.6.2025-01-02';

describe('runSliEmptyIndexCleanup', () => {
  let esClient: ElasticsearchClientMock;
  let logger: MockedLogger;
  let abortController: AbortController;

  const run = () =>
    runSliEmptyIndexCleanup({ esClient, logger, signal: abortController.signal, now });

  const mockDocsCounts = (
    docsCounts: Record<string, number | undefined>,
    {
      failedShards = 0,
      health = 'green',
    }: {
      failedShards?: number;
      // null leaves the health field out of the response.
      health?: estypes.HealthStatus | null;
    } = {}
  ) => {
    esClient.indices.stats.mockResolvedValue({
      _shards: { total: 0, successful: 0, failed: failedShards },
      _all: {},
      indices: Object.fromEntries(
        Object.entries(docsCounts).map(([index, count]) => [
          index,
          {
            ...(health === null ? {} : { health }),
            ...(count === undefined
              ? {}
              : { primaries: { docs: { count, total_size_in_bytes: 0 } } }),
          },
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
    mockDocsCounts({ [OLD_DATED_INDEX]: 0 }, { failedShards: 1 });

    await run();

    expect(logger.warn).toHaveBeenCalledWith(
      'Skipping the empty SLI index cleanup: the shard stats could not all be read (failed shards: 1)'
    );
    expect(esClient.indices.delete).not.toHaveBeenCalled();
  });

  it.each(['green', 'yellow'] as const)('deletes an empty %s index', async (health) => {
    mockDocsCounts({ [OLD_DATED_INDEX]: 0 }, { health });

    await run();

    expect(deletedIndices()).toEqual([OLD_DATED_INDEX]);
  });

  it.each([
    ['red', 'red'],
    ['unknown', 'unknown'],
    ['missing', null],
  ] as const)('keeps an index whose health is %s', async (_label, health) => {
    mockDocsCounts({ [OLD_DATED_INDEX]: 0 }, { health });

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
    mockDocsCounts({ [OLD_DATED_INDEX]: undefined });

    await run();

    expect(esClient.indices.delete).not.toHaveBeenCalled();
  });

  it('deletes only the empty dated indices past the lookback, never a base index', async () => {
    mockDocsCounts({
      [OLD_DATED_INDEX]: 0,
      '.slo-observability.sli-v3.6.2025-01-03': 3,
      '.slo-observability.sli-v3.6': 0,
      '.slo-observability.sli-v3.5': 0,
    });

    await run();

    expect(deletedIndices()).toEqual([OLD_DATED_INDEX]);
    expect(logger.info).toHaveBeenCalledWith('Deleting empty dated SLI indices (count: 1)');
  });

  it('deletes an empty dated index only once its period ends before the 91-day lookback', async () => {
    mockDocsCounts({
      '.slo-observability.sli-v3.6.2026-08-25': 0,
      '.slo-observability.sli-v3.6.2026-08-26': 0,
      '.slo-observability.sli-v3.6.2026-08-01': 0,
      '.slo-observability.sli-v3.6.2026-09-01': 0,
    });

    await run();

    expect(deletedIndices()).toEqual([
      '.slo-observability.sli-v3.6.2026-08-25',
      '.slo-observability.sli-v3.6.2026-08-01',
    ]);
  });
});
