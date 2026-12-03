/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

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

  it('deletes the aged-out indices', async () => {
    mockListedIndices(['.slo-observability.sli-v3.6.2026-11-30', agedOutIndex(0), agedOutIndex(1)]);

    await run();

    expect(esClient.indices.delete).toHaveBeenCalledWith(
      { index: [agedOutIndex(0), agedOutIndex(1)], ignore_unavailable: true },
      { signal: abortController.signal }
    );
  });
});
