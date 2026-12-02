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
import { runSliRetention } from './run_sli_retention';

const now = new Date('2026-12-02T00:00:00.000Z');
const periodDays = 180;

const agedOutIndex = (dayOffset: number) =>
  `.slo-observability.sli-v3.6.${new Date(Date.UTC(2025, 0, 2 + dayOffset))
    .toISOString()
    .slice(0, 10)}`;

describe('runSliRetention', () => {
  let esClient: ElasticsearchClientMock;
  let logger: MockedLogger;
  let abortController: AbortController;

  const run = () =>
    runSliRetention({ esClient, logger, signal: abortController.signal, now, periodDays });

  const mockListedIndices = (indices: string[]) => {
    esClient.cat.indices.mockResolvedValue(indices.map((index) => ({ index })));
  };

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    logger = loggingSystemMock.createLogger();
    abortController = new AbortController();
  });

  it('lists the SLI indices of every v3 version, hidden and closed included', async () => {
    mockListedIndices([]);

    await run();

    expect(esClient.cat.indices).toHaveBeenCalledWith(
      {
        index: '.slo-observability.sli-v3*',
        expand_wildcards: 'all',
        h: 'index',
        format: 'json',
      },
      { signal: abortController.signal }
    );
  });

  it('deletes nothing when no index is aged out', async () => {
    mockListedIndices([
      '.slo-observability.sli-v3.6',
      '.slo-observability.sli-v3.6.2026-11-30',
      '.slo-observability.summary-v3.6',
    ]);

    await expect(run()).resolves.toEqual([]);

    expect(esClient.indices.delete).not.toHaveBeenCalled();
  });

  it('deletes the aged-out indices in chunks of 50', async () => {
    const agedOut = Array.from({ length: 120 }, (_, i) => agedOutIndex(i));
    mockListedIndices(['.slo-observability.sli-v3.6.2026-11-30', ...agedOut]);

    await expect(run()).resolves.toEqual(agedOut);

    expect(esClient.indices.delete).toHaveBeenCalledTimes(3);
    expect(esClient.indices.delete).toHaveBeenNthCalledWith(
      1,
      { index: agedOut.slice(0, 50), ignore_unavailable: true },
      { signal: abortController.signal }
    );
    expect(esClient.indices.delete).toHaveBeenNthCalledWith(
      3,
      { index: agedOut.slice(100), ignore_unavailable: true },
      { signal: abortController.signal }
    );
    expect(logger.info).toHaveBeenCalledWith(
      `Deleted aged-out SLI indices: [${agedOut.slice(100).join(', ')}]`
    );
  });

  it('stops at the abort signal and returns the indices deleted so far', async () => {
    const agedOut = Array.from({ length: 120 }, (_, i) => agedOutIndex(i));
    mockListedIndices(agedOut);
    esClient.indices.delete.mockImplementationOnce(async () => {
      abortController.abort();
      return { acknowledged: true };
    });

    await expect(run()).resolves.toEqual(agedOut.slice(0, 50));

    expect(esClient.indices.delete).toHaveBeenCalledTimes(1);
  });

  it('stops when a delete request is aborted', async () => {
    mockListedIndices([agedOutIndex(0)]);
    esClient.indices.delete.mockRejectedValueOnce(
      new errors.RequestAbortedError('Request aborted')
    );

    await expect(run()).resolves.toEqual([]);
  });

  it('rethrows other errors', async () => {
    mockListedIndices([agedOutIndex(0)]);
    esClient.indices.delete.mockRejectedValueOnce(new Error('forbidden'));

    await expect(run()).rejects.toThrow('forbidden');
  });
});
