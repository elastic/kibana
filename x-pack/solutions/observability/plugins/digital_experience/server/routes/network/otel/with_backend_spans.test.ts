/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { HttpRequestGroup, SampleRequest } from '../../../../common/types/network';
import { createTracedEsClientMock } from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { withBackendSpans } from './with_backend_spans';

const sample = (traceId: string): SampleRequest => ({
  traceId,
  startTime: '2021-01-18T12:30:00.000Z',
  durationMs: 100,
  backendSpanCount: null,
});

const group = (
  url: string,
  slowestRequest: SampleRequest | null,
  slowestFailedRequest: SampleRequest | null = null
): HttpRequestGroup => ({
  method: 'GET',
  url,
  count: 2,
  p95Ms: 100,
  failedCount: slowestFailedRequest ? 1 : 0,
  failedRatio: slowestFailedRequest ? 0.5 : 0,
  slowestRequest,
  slowestFailedRequest,
});

const counts = (entries: Record<string, number>) =>
  ({
    aggregations: {
      traces: {
        buckets: Object.entries(entries).map(([key, doc_count]) => ({ key, doc_count })),
      },
    },
  }) as never;

const setup = () => {
  const { client, esClient } = createTracedEsClientMock();
  const logger = loggingSystemMock.createLogger();
  const getBackendIndices = jest.fn().mockResolvedValue('traces-apm*,traces-*.otel-*');
  const run = (requests: HttpRequestGroup[]) =>
    withBackendSpans(requests, { esClient, getBackendIndices, logger, start: 10, end: 20 });
  return { client, logger, getBackendIndices, run };
};

describe('withBackendSpans', () => {
  it('counts the backend spans of the trace of each sample request', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue(counts({ trace1: 3, trace2: 1 }));

    const result = await run([
      group('/a', sample('trace1'), sample('trace2')),
      group('/b', sample('trace1')),
    ]);

    expect(result.map(({ slowestRequest }) => slowestRequest?.backendSpanCount)).toEqual([3, 3]);
    expect(result[0].slowestFailedRequest?.backendSpanCount).toBe(1);
  });

  it('counts none for a trace that no backend service wrote a span for, so it is told from not counted', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue(counts({ trace1: 2 }));

    const [{ slowestRequest, slowestFailedRequest }] = await run([
      group('/a', sample('trace1'), sample('trace2')),
    ]);

    expect(slowestRequest?.backendSpanCount).toBe(2);
    expect(slowestFailedRequest?.backendSpanCount).toBe(0);
  });

  it('looks for each trace once, in the indices of the backend and the range of the tab', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue(counts({}));

    await run([group('/a', sample('trace1'), sample('trace1')), group('/b', sample('trace1'))]);

    expect(client.search).toHaveBeenCalledTimes(1);
    const [request] = client.search.mock.calls[0];
    expect(request).toMatchObject({ index: 'traces-apm*,traces-*.otel-*' });
    expect(JSON.stringify(request?.query)).toContain('"trace.id":["trace1"]');
  });

  it('does not read the indices or search when no request has a trace', async () => {
    const { client, getBackendIndices, run } = setup();
    const requests = [group('/a', null)];

    await expect(run(requests)).resolves.toBe(requests);
    expect(getBackendIndices).not.toHaveBeenCalled();
    expect(client.search).not.toHaveBeenCalled();
  });

  it('keeps the requests, not counted, when the search fails, and says so in the log', async () => {
    const { client, logger, run } = setup();
    client.search.mockRejectedValue(new Error('security_exception'));
    const requests = [group('/a', sample('trace1'))];

    const result = await run(requests);

    expect(result).toBe(requests);
    expect(result[0].slowestRequest?.backendSpanCount).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('security_exception'));
  });

  it('keeps the requests, not counted, when the indices cannot be read', async () => {
    const { client, getBackendIndices, logger, run } = setup();
    getBackendIndices.mockRejectedValue(new Error('no saved objects'));
    const requests = [group('/a', sample('trace1'))];

    await expect(run(requests)).resolves.toBe(requests);
    expect(client.search).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('no saved objects'));
  });
});
