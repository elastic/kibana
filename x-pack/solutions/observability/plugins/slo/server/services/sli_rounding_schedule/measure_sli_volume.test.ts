/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { estypes } from '@elastic/elasticsearch';
import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { chooseDefaultRounding, measureSliVolume } from './measure_sli_volume';

const NOW = new Date('2026-12-10T10:00:00.000Z');
const NO_RETRIES = { maxRetries: 0, initialDelayMs: 0, maxDelayMs: 0 };

describe('chooseDefaultRounding', () => {
  it.each([
    [0, 'M'],
    [5_999_999, 'M'],
    [6_000_000, 'w'],
    [26_999_999, 'w'],
    [27_000_000, 'd'],
  ] as const)('picks %s documents per day as %s', (docsPerDay, rounding) => {
    expect(chooseDefaultRounding(docsPerDay)).toBe(rounding);
  });
});

describe('measureSliVolume', () => {
  const setup = (
    indices: Record<string, { count: number; health?: estypes.HealthStatus }>,
    failedShards = 0
  ) => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.indices.stats.mockResponse({
      _shards: { failed: failedShards, successful: 1, total: 1 },
      _all: {},
      indices: Object.fromEntries(
        Object.entries(indices).map(([index, { count, health = 'green' }]) => [
          index,
          { health, primaries: { docs: { count, total_size_in_bytes: 0 } } },
        ])
      ),
    });
    const logger = loggingSystemMock.createLogger();
    return { esClient, logger };
  };

  it('reports no dated index and no volume when only base indices exist', async () => {
    const { esClient, logger } = setup({ '.slo-observability.sli-v3.6': { count: 10 } });

    await expect(
      measureSliVolume({ esClient, logger, now: NOW, retryOptions: NO_RETRIES })
    ).resolves.toEqual({
      hasDatedIndices: false,
      docsPerDay: undefined,
    });
  });

  it('reports dated indices when only closed ones exist', async () => {
    const { esClient, logger } = setup({ '.slo-observability.sli-v3.6': { count: 10 } });
    esClient.indices.resolveIndex.mockResponse({
      indices: [
        { name: '.slo-observability.sli-v3.6', attributes: ['open'] },
        { name: '.slo-observability.sli-v3.6.2026-12-01', attributes: ['closed'] },
      ],
      aliases: [],
      data_streams: [],
    });

    await expect(
      measureSliVolume({ esClient, logger, now: NOW, retryOptions: NO_RETRIES })
    ).resolves.toEqual({
      hasDatedIndices: true,
      docsPerDay: undefined,
    });
    expect(esClient.indices.resolveIndex).toHaveBeenCalledWith(
      expect.objectContaining({ expand_wildcards: ['open', 'closed', 'hidden'] }),
      expect.anything()
    );
  });

  it('assumes dated indices exist when the closed indices cannot be resolved', async () => {
    const { esClient, logger } = setup({});
    esClient.indices.resolveIndex.mockRejectedValue(new Error('boom'));

    await expect(
      measureSliVolume({ esClient, logger, now: NOW, retryOptions: NO_RETRIES })
    ).resolves.toEqual({
      hasDatedIndices: true,
      docsPerDay: undefined,
    });
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });

  it('averages the daily indices of the latest 7 complete UTC days', async () => {
    const daily = Object.fromEntries(
      ['02', '03', '04', '05', '06', '07', '08', '09', '10'].map((day) => [
        `.slo-observability.sli-v3.6.2026-12-${day}`,
        { count: day === '02' || day === '10' ? 1_000_000_000 : 700 },
      ])
    );
    const { esClient, logger } = setup(daily);

    await expect(
      measureSliVolume({ esClient, logger, now: NOW, retryOptions: NO_RETRIES })
    ).resolves.toEqual({
      hasDatedIndices: true,
      docsPerDay: 700,
    });
  });

  it('spreads a monthly index over the elapsed days of its month', async () => {
    const { esClient, logger } = setup({
      '.slo-observability.sli-v3.5.2026-12-01': { count: 11_300 },
      '.slo-observability.sli-v3.5.2026-11-01': { count: 30_000 },
    });

    // December: 11,300 documents over 9 days and 10 hours, 7 complete days of them in the window.
    await expect(
      measureSliVolume({ esClient, logger, now: NOW, retryOptions: NO_RETRIES })
    ).resolves.toEqual({
      hasDatedIndices: true,
      docsPerDay: 1_200,
    });
  });

  it('sums the indices of every version over the same days', async () => {
    const daily = Object.fromEntries(
      ['03', '04', '05', '06', '07', '08', '09'].map((day) => [
        `.slo-observability.sli-v3.6.2026-12-${day}`,
        { count: 500 },
      ])
    );
    const { esClient, logger } = setup({
      ...daily,
      '.slo-observability.sli-v3.2026-12-01': { count: 5_650 },
    });

    await expect(
      measureSliVolume({ esClient, logger, now: NOW, retryOptions: NO_RETRIES })
    ).resolves.toEqual({
      hasDatedIndices: true,
      docsPerDay: 1_100,
    });
  });

  it('reports no volume when a shard failed', async () => {
    const { esClient, logger } = setup(
      { '.slo-observability.sli-v3.6.2026-12-09': { count: 10 } },
      1
    );

    await expect(
      measureSliVolume({ esClient, logger, now: NOW, retryOptions: NO_RETRIES })
    ).resolves.toEqual({
      hasDatedIndices: true,
      docsPerDay: undefined,
    });
    expect(logger.warn).toHaveBeenCalled();
  });

  it('reports no volume when a dated index is red', async () => {
    const { esClient, logger } = setup({
      '.slo-observability.sli-v3.6.2026-12-09': { count: 10, health: 'red' },
    });

    await expect(
      measureSliVolume({ esClient, logger, now: NOW, retryOptions: NO_RETRIES })
    ).resolves.toEqual({
      hasDatedIndices: true,
      docsPerDay: undefined,
    });
  });

  it('assumes dated indices exist when the stats cannot be read', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.indices.stats.mockRejectedValue(new Error('boom'));
    const logger = loggingSystemMock.createLogger();

    await expect(
      measureSliVolume({ esClient, logger, now: NOW, retryOptions: NO_RETRIES })
    ).resolves.toEqual({
      hasDatedIndices: true,
      docsPerDay: undefined,
    });
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });

  it('rethrows an abort', async () => {
    const controller = new AbortController();
    controller.abort();
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.indices.stats.mockRejectedValue(new errors.RequestAbortedError('aborted'));
    const logger = loggingSystemMock.createLogger();

    await expect(
      measureSliVolume({
        esClient,
        logger,
        now: NOW,
        retryOptions: NO_RETRIES,
        signal: controller.signal,
      })
    ).rejects.toThrow();
  });
});
