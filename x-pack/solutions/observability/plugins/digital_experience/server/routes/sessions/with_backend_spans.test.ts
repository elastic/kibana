/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { SessionRequest, SessionVisitsResponse } from '../../../common/sessions';
import { createTracedEsClientMock } from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import { SESSION_BACKEND_TRACES_MAX, withBackendSpans } from './with_backend_spans';

const request = (
  traceId: string | null,
  startTime = '2021-01-18T12:30:00.000Z'
): SessionRequest => ({
  url: 'https://shop.example.com/api/items',
  initiatorType: 'fetch',
  method: 'GET',
  statusCode: 200,
  failed: false,
  startTime,
  durationMs: 100,
  phases: null,
  timingWithheld: false,
  cached: false,
  transferSize: null,
  decodedBodySize: null,
  renderBlocking: false,
  protocol: null,
  traceId,
  spanId: null,
  visitIndex: 0,
});

const visits = (...requestsOfVisits: SessionRequest[][]): SessionVisitsResponse => ({
  visits: requestsOfVisits.map((requests, index) => ({
    startTime: `2021-01-18T12:0${index}:00.000Z`,
    events: [],
    eventsTruncated: false,
    requests,
    requestsTruncated: false,
  })),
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
  const run = (response: SessionVisitsResponse) =>
    withBackendSpans(response, { esClient, getBackendIndices, logger });
  return { client, logger, getBackendIndices, run };
};

describe('withBackendSpans', () => {
  it('checks errors and frustration signals in the request batch', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue(counts({ shared: 2 }, { shared: 1 }));
    const response = visits([request('shared')]);
    const event = {
      name: 'exception',
      timestamp: response.visits[0].startTime,
      offsetMs: 0,
      page: null,
      detail: null,
      clickCount: null,
      stacktrace: null,
      spanId: null,
    };
    response.visits[0].events.push(
      { ...event, kind: 'error', traceId: 'shared' },
      { ...event, kind: 'frustration', traceId: 'missing' }
    );
    const {
      visits: [{ events }],
    } = await run(response);
    expect(client.search).toHaveBeenCalledTimes(1);
    expect(events[0]).toMatchObject({ backendSpanCount: 2, openableInApm: true });
    expect(events[1].backendSpanCount).toBe(0);
  });

  it('counts the backend spans of the trace of each request, across the visits', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue(counts({ trace1: 4, trace2: 1 }));

    const result = await run(
      visits([request('trace1'), request('trace2')], [request('trace1'), request(null)])
    );

    expect(result.visits[0].requests.map((r) => r.backendSpanCount)).toEqual([4, 1]);
    expect(result.visits[1].requests.map((r) => r.backendSpanCount)).toEqual([4, undefined]);
  });

  it('tells whether APM can open the trace, which it can when a backend service reported a transaction', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue(counts({ trace1: 3, trace2: 1 }, { trace1: 1 }));

    const [{ requests }] = (await run(visits([request('trace1'), request('trace2')]))).visits;

    expect(requests.map((r) => r.openableInApm)).toEqual([true, false]);
  });

  it('names the indices it counted in for a trace APM cannot open, which are where its spans are read', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue(counts({ trace1: 3, trace2: 1 }, { trace1: 1 }));

    const [{ requests }] = (await run(visits([request('trace1'), request('trace2')]))).visits;

    expect(requests.map((r) => r.traceIndices)).toEqual([null, 'traces-apm*,traces-*.otel-*']);
  });

  it('counts none for a trace that no backend service wrote a span for, so it is told from not counted', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue(counts({ trace1: 2 }));

    const [{ requests }] = (await run(visits([request('trace1'), request('trace2')]))).visits;

    expect(requests[0].backendSpanCount).toBe(2);
    expect(requests[1].backendSpanCount).toBe(0);
  });

  it('looks for every trace once, in one search over the range of the requests', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue(counts({}));

    await run(
      visits(
        [request('trace1', '2021-01-18T12:30:00.000Z'), request('trace1')],
        [request('trace2', '2021-01-18T12:50:00.000Z')]
      )
    );

    expect(client.search).toHaveBeenCalledTimes(1);
    const [search] = client.search.mock.calls[0];
    expect(search).toMatchObject({ index: 'traces-apm*,traces-*.otel-*' });
    const filter = JSON.stringify(search?.query);
    expect(filter).toContain('"trace.id":["trace1","trace2"]');
    // From the first request, to the end of the last one, widened by the margin of a trace
    expect(filter).toContain(String(Date.parse('2021-01-18T12:30:00.000Z') - 5 * 60_000));
    expect(filter).toContain(String(Date.parse('2021-01-18T12:50:00.100Z') + 5 * 60_000));
  });

  it('searches whole milliseconds for requests with fractional durations, which browsers report', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue(counts({}));

    await run(visits([{ ...request('trace1', '2021-01-18T12:30:00.422Z'), durationMs: 240.799 }]));

    const [search] = client.search.mock.calls[0];
    const [{ range }] = search?.query?.bool?.filter as Array<{
      range: { '@timestamp': { gte: number; lte: number } };
    }>;
    expect(Number.isInteger(range['@timestamp'].gte)).toBe(true);
    expect(Number.isInteger(range['@timestamp'].lte)).toBe(true);
    // Up to the end of the request, which is a fraction past the millisecond
    expect(range['@timestamp'].lte).toBe(
      Math.ceil(Date.parse('2021-01-18T12:30:00.422Z') + 240.799 + 5 * 60_000)
    );
  });

  it('does not read the indices or search when no request has a trace', async () => {
    const { client, getBackendIndices, run } = setup();
    const response = visits([request(null)]);

    await expect(run(response)).resolves.toBe(response);
    expect(getBackendIndices).not.toHaveBeenCalled();
    expect(client.search).not.toHaveBeenCalled();
  });

  it('does not count the traces past the most it looks for at once', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue(counts({}));
    const many = Array.from({ length: SESSION_BACKEND_TRACES_MAX + 5 }, (_, i) => request(`t${i}`));

    const [{ requests }] = (await run(visits(many))).visits;

    expect(requests[0].backendSpanCount).toBe(0);
    expect(requests[SESSION_BACKEND_TRACES_MAX - 1].backendSpanCount).toBe(0);
    expect(requests[SESSION_BACKEND_TRACES_MAX].backendSpanCount).toBeUndefined();
  });

  it('keeps the visits, not counted, when the search fails, and says so in the log', async () => {
    const { client, logger, run } = setup();
    client.search.mockRejectedValue(new Error('security_exception'));
    const response = visits([request('trace1')]);

    const result = await run(response);

    expect(result).toBe(response);
    expect(result.visits[0].requests[0].backendSpanCount).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('security_exception'));
  });

  it('keeps the visits, not counted, when the indices cannot be read', async () => {
    const { client, getBackendIndices, logger, run } = setup();
    getBackendIndices.mockRejectedValue(new Error('no saved objects'));
    const response = visits([request('trace1')]);

    await expect(run(response)).resolves.toBe(response);
    expect(client.search).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('no saved objects'));
  });
});
