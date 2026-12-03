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

const agedOutIndices = Array.from({ length: 120 }, (_, i) => agedOutIndex(i));

describe('runSliRetention', () => {
  let esClient: ElasticsearchClientMock;
  let logger: MockedLogger;
  let abortController: AbortController;

  const run = () =>
    runSliRetention({ esClient, logger, signal: abortController.signal, now, periodDays });

  const mockListedIndices = (indices: string[]) => {
    esClient.indices.resolveIndex.mockResolvedValue({
      indices: indices.map((name) => ({ name, attributes: ['open'] })),
      aliases: [],
      data_streams: [],
    });
  };

  beforeEach(() => {
    esClient = elasticsearchServiceMock.createElasticsearchClient();
    logger = loggingSystemMock.createLogger();
    abortController = new AbortController();
  });

  it('lists the SLI indices of every supported major version, hidden and closed included', async () => {
    mockListedIndices([]);

    await run();

    expect(esClient.indices.resolveIndex).toHaveBeenCalledWith(
      { name: ['.slo-observability.sli-v3*'], expand_wildcards: 'all' },
      { signal: abortController.signal }
    );
  });

  it('deletes nothing when no index is aged out', async () => {
    mockListedIndices([
      '.slo-observability.sli-v3.6',
      '.slo-observability.sli-v3.6.2026-11-30',
      '.slo-observability.summary-v3.6',
    ]);

    await run();

    expect(esClient.indices.delete).not.toHaveBeenCalled();
  });

  it('deletes the aged-out indices in chunks of 50', async () => {
    mockListedIndices(['.slo-observability.sli-v3.6.2026-11-30', ...agedOutIndices]);

    await run();

    expect(esClient.indices.delete).toHaveBeenCalledTimes(3);
    expect(esClient.indices.delete).toHaveBeenNthCalledWith(
      1,
      { index: agedOutIndices.slice(0, 50), ignore_unavailable: true },
      { signal: abortController.signal }
    );
    expect(esClient.indices.delete).toHaveBeenNthCalledWith(
      3,
      { index: agedOutIndices.slice(100), ignore_unavailable: true },
      { signal: abortController.signal }
    );
    expect(logger.info).toHaveBeenCalledWith(
      `Deleted aged-out SLI indices: [${agedOutIndices.slice(100).join(', ')}]`
    );
  });

  it('stops at the abort signal', async () => {
    mockListedIndices(agedOutIndices);
    esClient.indices.delete.mockImplementationOnce(async () => {
      abortController.abort();
      return { acknowledged: true };
    });

    await expect(run()).rejects.toThrow();

    expect(esClient.indices.delete).toHaveBeenCalledTimes(1);
  });

  it('warns about the indices of an aborted delete request', async () => {
    mockListedIndices([agedOutIndex(0)]);
    const abortError = new errors.RequestAbortedError('Request aborted');
    esClient.indices.delete.mockRejectedValueOnce(abortError);

    await expect(run()).rejects.toBe(abortError);

    expect(logger.warn).toHaveBeenCalledWith(
      `SLI retention aborted while deleting [${agedOutIndex(0)}]: these indices may be deleted`
    );
  });

  it('rethrows other errors without a warning', async () => {
    mockListedIndices([agedOutIndex(0)]);
    esClient.indices.delete.mockRejectedValueOnce(new Error('forbidden'));

    await expect(run()).rejects.toThrow('forbidden');

    expect(logger.warn).not.toHaveBeenCalled();
  });
});
