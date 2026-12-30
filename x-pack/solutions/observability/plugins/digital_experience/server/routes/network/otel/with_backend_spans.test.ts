/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { HttpRequestGroup, SampleRequest } from '../../../../common/types/network';
import { createTracedEsClientMock } from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { onCluster, withBackendSpans } from './with_backend_spans';

const sample = (traceId: string): SampleRequest => ({
  traceId,
  startTime: '2021-01-18T12:30:00.000Z',
  durationMs: 100,
  backendSpanCount: null,
  openableInApm: null,
  traceIndices: null,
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

const counts = (entries: Record<string, number>, transactions: Record<string, number> = {}) =>
  ({
    aggregations: {
      traces: {
        buckets: Object.entries(entries).map(([key, doc_count]) => ({
          key,
          doc_count,
          transactions: { doc_count: transactions[key] ?? 0 },
        })),
      },
    },
  }) as never;

const setup = () => {
  const { client, esClient } = createTracedEsClientMock();
  const logger = loggingSystemMock.createLogger();
  const getBackendIndices = jest.fn().mockResolvedValue('traces-apm*,traces-*.otel-*');
  const run = (requests: HttpRequestGroup[]) =>
    withBackendSpans(requests, { esClient, getBackendIndices, logger });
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

  it('tells whether APM can open the trace, which it can when a backend service reported a transaction', async () => {
    const { client, run } = setup();
    // trace1 has a transaction, as an APM agent writes; trace2 has the spans of an OTel SDK only
    client.search.mockResolvedValue(counts({ trace1: 3, trace2: 1 }, { trace1: 1 }));

    const [{ slowestRequest, slowestFailedRequest }] = await run([
      group('/a', sample('trace1'), sample('trace2')),
    ]);

    expect(slowestRequest?.openableInApm).toBe(true);
    expect(slowestFailedRequest?.openableInApm).toBe(false);
  });

  it('names the indices it counted in for a trace APM cannot open, which are where its spans are read', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue(counts({ trace1: 3, trace2: 1 }, { trace1: 1 }));

    const [{ slowestRequest, slowestFailedRequest }] = await run([
      group('/a', sample('trace1'), sample('trace2')),
    ]);

    expect(slowestRequest?.traceIndices).toBeNull();
    expect(slowestFailedRequest?.traceIndices).toBe('traces-apm*,traces-*.otel-*');
  });

  it('counts none for a trace that no backend service wrote a span for, so it is told from not counted', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue(counts({ trace1: 2 }));

    const [{ slowestRequest, slowestFailedRequest }] = await run([
      group('/a', sample('trace1'), sample('trace2')),
    ]);

    expect(slowestRequest?.backendSpanCount).toBe(2);
    expect(slowestFailedRequest?.backendSpanCount).toBe(0);
    expect(slowestFailedRequest?.openableInApm).toBe(false);
  });

  it('looks for each trace once, in the indices of the backend', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue(counts({}));

    await run([group('/a', sample('trace1'), sample('trace1')), group('/b', sample('trace1'))]);

    expect(client.search).toHaveBeenCalledTimes(1);
    const [request] = client.search.mock.calls[0];
    expect(request).toMatchObject({ index: 'traces-apm*,traces-*.otel-*' });
    expect(JSON.stringify(request?.query)).toContain('"trace.id":["trace1"]');
  });

  it("looks over the time of the sample requests, not the tab's range, which can be 30 days", async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue(counts({}));
    const early = { ...sample('trace1'), startTime: '2021-01-18T12:30:00.000Z', durationMs: 100 };
    const late = { ...sample('trace2'), startTime: '2021-01-18T12:50:00.000Z', durationMs: 2_000 };

    await run([group('/a', early), group('/b', late)]);

    const [search] = client.search.mock.calls[0];
    const [{ range }] = search?.query?.bool?.filter as Array<{
      range: { '@timestamp': { gte: number; lte: number } };
    }>;
    // From the first request to the end of the last, widened by the margin of a trace
    expect(range['@timestamp'].gte).toBe(Date.parse('2021-01-18T12:30:00.000Z') - 5 * 60_000);
    expect(range['@timestamp'].lte).toBe(Date.parse('2021-01-18T12:50:02.000Z') + 5 * 60_000);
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
  it("looks for a remote sample's trace in its own cluster's backend indices", async () => {
    const { client, run } = setup();
    client.search
      .mockResolvedValueOnce(counts({ trace1: 2 }))
      .mockResolvedValueOnce(counts({ trace2: 4 }));
    const [local, remote] = await run([
      group('/local', sample('trace1')),
      group('/remote', { ...sample('trace2'), cluster: 'eu-west' }),
    ]);
    expect(client.search).toHaveBeenCalledTimes(2);
    const indices = client.search.mock.calls.map(
      ([request]) => (request as { index: string }).index
    );
    expect(indices).toEqual([
      'traces-apm*,traces-*.otel-*',
      'eu-west:traces-apm*,eu-west:traces-*.otel-*',
    ]);
    expect(local.slowestRequest).toMatchObject({ backendSpanCount: 2 });
    expect(remote.slowestRequest).toMatchObject({
      backendSpanCount: 4,
      traceIndices: 'eu-west:traces-apm*,eu-west:traces-*.otel-*',
    });
  });

  it('does not count a remote sample whose cluster the indices exclude, nor search every index', async () => {
    const { client, getBackendIndices, run } = setup();
    getBackendIndices.mockResolvedValue('traces-apm*,-eu-*:*');
    client.search.mockResolvedValueOnce(counts({ trace1: 2 }));

    const [local, remote] = await run([
      group('/local', sample('trace1')),
      group('/remote', { ...sample('trace2'), cluster: 'eu-west' }),
    ]);

    expect(client.search).toHaveBeenCalledTimes(1);
    expect(client.search.mock.calls[0][0]).toMatchObject({ index: 'traces-apm*,-eu-*:*' });
    expect(local.slowestRequest).toMatchObject({ backendSpanCount: 2 });
    expect(remote.slowestRequest?.backendSpanCount).toBeNull();
  });
});

describe('onCluster', () => {
  it('prefixes local patterns, keeps exclusions after the alias, and leaves out other clusters', () => {
    expect(
      onCluster('traces-apm*, -traces-old,other:traces-*,eu-west:logs-*,*:metrics-*', 'eu-west')
    ).toBe('eu-west:traces-apm*,eu-west:-traces-old,eu-west:logs-*,eu-west:metrics-*');
  });

  it('keeps the patterns of a cluster pattern that names the cluster', () => {
    expect(onCluster('eu-*:traces-apm*,us-*:traces-apm*,eu-*:-traces-old', 'eu-west')).toBe(
      'eu-west:traces-apm*,eu-west:-traces-old'
    );
  });

  it('drops the exclusion of another cluster', () => {
    expect(onCluster('traces-apm*,-us-east:*', 'eu-west')).toBe('eu-west:traces-apm*');
  });

  it('reads nothing on a cluster that a cluster exclusion names', () => {
    expect(onCluster('traces-apm*,-eu-west:*', 'eu-west')).toBe('');
    expect(onCluster('*:traces-apm*,-eu-*:*', 'eu-west')).toBe('');
  });

  it('keeps an index exclusion on a cluster pattern that names the cluster', () => {
    expect(onCluster('traces-apm*,-eu-*:traces-old', 'eu-west')).toBe(
      'eu-west:traces-apm*,eu-west:-traces-old'
    );
  });

  it('reads nothing when only exclusions are left on the cluster', () => {
    expect(onCluster('us-east:traces-apm*,-traces-old', 'eu-west')).toBe('');
  });

  it('keeps what names a cluster as it is when the cluster is every remote cluster', () => {
    expect(
      onCluster('traces-apm*,eu-west:custom-traces-*,-eu-west:traces-old,-us-east:*', '*')
    ).toBe('*:traces-apm*,eu-west:custom-traces-*,eu-west:-traces-old,-us-east:*');
  });

  it('reads nothing on every remote cluster when they are all excluded', () => {
    expect(onCluster('traces-apm*,-*:*', '*')).toBe('');
    expect(onCluster('eu-west:traces-apm*,-us-east:*', '*')).toBe('eu-west:traces-apm*,-us-east:*');
  });
});
