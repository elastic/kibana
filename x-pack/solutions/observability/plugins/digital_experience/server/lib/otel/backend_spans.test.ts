/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApmDataAccessPluginSetup } from '@kbn/apm-data-access-plugin/server';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { createTracedEsClientMock } from '../create_digital_experience_traced_es_client.test_helpers';
import {
  DEFAULT_BACKEND_TRACE_INDICES,
  backendSpansSearch,
  getBackendTraceIndices,
  getBackendTraces,
  getBackendTracesOfRequests,
} from './backend_spans';

const MARGIN_MS = 5 * 60_000;
const TRACE_IDS = ['a'.repeat(32), 'b'.repeat(32)];

describe('backendSpansSearch', () => {
  it('counts the spans of the traces in the range, widened, that a browser SDK did not write', () => {
    const request = backendSpansSearch({
      indices: 'traces-apm*,traces-*.otel-*',
      traceIds: TRACE_IDS,
      start: 1_000_000,
      end: 2_000_000,
    });

    expect(request).toMatchObject({ index: 'traces-apm*,traces-*.otel-*', size: 0 });
    expect(request.query.bool.filter).toEqual([
      {
        range: {
          '@timestamp': {
            gte: 1_000_000 - MARGIN_MS,
            lte: 2_000_000 + MARGIN_MS,
            format: 'epoch_millis',
          },
        },
      },
      { terms: { 'trace.id': TRACE_IDS } },
    ]);
    expect(request.query.bool.must_not).toEqual([
      { term: { 'telemetry.sdk.language': 'webjs' } },
      { terms: { 'processor.event': ['error', 'metric'] } },
    ]);
    expect(request.aggs.traces.terms).toEqual({ field: 'trace.id', size: 2 });
  });

  it("leaves out the spans the app's mobile SDK wrote, instead of the browser SDK's, when given its service name", () => {
    const { must_not: mustNot } = backendSpansSearch({
      indices: 'traces-apm*',
      traceIds: TRACE_IDS,
      start: 0,
      end: 1,
      excludeServiceName: 'shop-mobile',
    }).query.bool;

    expect(mustNot).toEqual([
      {
        bool: {
          filter: [
            { term: { 'service.name': 'shop-mobile' } },
            {
              bool: {
                should: [
                  { terms: { 'telemetry.sdk.name': ['android', 'iOS'] } },
                  {
                    bool: {
                      filter: [
                        {
                          bool: {
                            should: [
                              {
                                terms: { 'resource.attributes.telemetry.distro.name': ['elastic'] },
                              },
                              { terms: { 'telemetry.distro.name': ['elastic'] } },
                            ],
                            minimum_should_match: 1,
                          },
                        },
                        {
                          bool: {
                            should: [
                              {
                                terms: {
                                  'resource.attributes.os.name': ['Android', 'iOS', 'iPadOS'],
                                },
                              },
                              { terms: { 'os.name': ['Android', 'iOS', 'iPadOS'] } },
                            ],
                            minimum_should_match: 1,
                          },
                        },
                      ],
                    },
                  },
                ],
                minimum_should_match: 1,
              },
            },
          ],
        },
      },
      { terms: { 'processor.event': ['error', 'metric'] } },
    ]);
    // A backend service of the same name is not a mobile SDK, so its spans still count.
    expect(mustNot).not.toContainEqual({ term: { 'service.name': 'shop-mobile' } });
  });

  it('counts the transactions of each trace, which APM opens a trace by, as native OTel spans have none', () => {
    const { aggs } = backendSpansSearch({
      indices: 'traces-apm*,traces-*.otel-*',
      traceIds: TRACE_IDS,
      start: 0,
      end: 1,
    });

    expect(aggs.traces.aggs.transactions).toEqual({
      filter: { term: { 'processor.event': 'transaction' } },
    });
  });

  it('leaves out the errors and metrics of APM, which the legacy apm-* indices keep next to spans', () => {
    const { must_not: mustNot } = backendSpansSearch({
      indices: 'traces-apm*,apm-*,traces-*.otel-*',
      traceIds: TRACE_IDS,
      start: 0,
      end: 1,
    }).query.bool;

    expect(mustNot).toContainEqual({ terms: { 'processor.event': ['error', 'metric'] } });
    // Native OTel spans have no processor.event, so a filter on the transactions and spans would drop
    // them: only the other events are excluded.
    expect(JSON.stringify(mustNot)).not.toMatch(/"transaction"|"span"/);
  });

  it('looks in whole milliseconds, as the end of a request is a start plus a fractional duration', () => {
    const request = backendSpansSearch({
      indices: 'traces-apm*',
      traceIds: TRACE_IDS,
      start: 1_000_000.4,
      end: 2_000_000.5,
    });

    const [{ range }] = request.query.bool.filter as Array<{
      range: { '@timestamp': { gte: number; lte: number } };
    }>;
    expect(range['@timestamp'].gte).toBe(1_000_000 - MARGIN_MS);
    expect(range['@timestamp'].lte).toBe(2_000_001 + MARGIN_MS);
    // JSON writes a large fractional number in the exponent form, which `epoch_millis` rejects
    expect(JSON.stringify(request.query)).not.toMatch(/\d\.\d+E\d+/i);
    expect(Number.isInteger(range['@timestamp'].gte)).toBe(true);
    expect(Number.isInteger(range['@timestamp'].lte)).toBe(true);
  });

  it('is an aggregations-only search that treats missing indices as empty', () => {
    const request = backendSpansSearch({
      indices: 'traces-apm*',
      traceIds: TRACE_IDS,
      start: 0,
      end: 1,
    });

    expect(request).toMatchObject({
      size: 0,
      track_total_hits: false,
      ignore_unavailable: true,
      allow_partial_search_results: false,
    });
  });
});

describe('getBackendTraces', () => {
  it('maps each trace to its backend spans and whether APM can open it, and leaves out a trace without any', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue({
      aggregations: {
        traces: {
          buckets: [
            { key: TRACE_IDS[0], doc_count: 7, transactions: { doc_count: 2 } },
            { key: TRACE_IDS[1], doc_count: 3, transactions: { doc_count: 0 } },
          ],
        },
      },
    } as never);

    const traces = await getBackendTraces({
      esClient,
      indices: 'traces-apm*',
      traceIds: [...TRACE_IDS, 'c'.repeat(32)],
      start: 0,
      end: 1,
    });

    expect(traces).toEqual({
      traces: new Map([
        [TRACE_IDS[0], { spanCount: 7, openableInApm: true }],
        [TRACE_IDS[1], { spanCount: 3, openableInApm: false }],
      ]),
      complete: true,
    });
    expect(client.search).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a shard failed', { _shards: { total: 2, successful: 1, failed: 1 } }],
    ['a cluster was skipped', { _clusters: { total: 2, successful: 1, skipped: 1 } }],
    ['the search timed out', { timed_out: true }],
  ])('is not complete when %s', async (_name, metadata) => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue({
      ...metadata,
      aggregations: { traces: { buckets: [] } },
    } as never);

    const { complete } = await getBackendTraces({
      esClient,
      indices: 'traces-apm*',
      traceIds: TRACE_IDS,
      start: 0,
      end: 1,
    });

    expect(complete).toBe(false);
  });

  it('does not search without a trace', async () => {
    const { client, esClient } = createTracedEsClientMock();

    const traces = await getBackendTraces({
      esClient,
      indices: 'traces-apm*',
      traceIds: [],
      start: 0,
      end: 1,
    });

    expect(traces).toEqual({ traces: new Map(), complete: true });
    expect(client.search).not.toHaveBeenCalled();
  });

  it('has no traces when the search returns no aggregations', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue({} as never);

    await expect(
      getBackendTraces({ esClient, indices: 'x', traceIds: TRACE_IDS, start: 0, end: 1 })
    ).resolves.toEqual({ traces: new Map(), complete: true });
  });
});

describe('getBackendTracesOfRequests', () => {
  const request = (traceId: string, startTime: string, durationMs = 100) => ({
    traceId,
    startTime,
    durationMs,
  });

  const setup = () => {
    const { client, esClient } = createTracedEsClientMock();
    const logger = loggingSystemMock.createLogger();
    const getBackendIndices = jest.fn().mockResolvedValue('traces-apm*,traces-*.otel-*');
    const run = (
      requests: ReturnType<typeof request>[],
      { maxTraces, cluster }: { maxTraces?: number; cluster?: string } = {}
    ) =>
      getBackendTracesOfRequests({
        esClient,
        getBackendIndices,
        logger,
        requests,
        maxTraces,
        description: 'the test traces',
        cluster,
      });
    return { client, logger, getBackendIndices, run };
  };

  it('looks over the time of the requests, widened by the margin of a trace, in one search', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue({
      aggregations: {
        traces: { buckets: [{ key: 'a', doc_count: 2, transactions: { doc_count: 1 } }] },
      },
    } as never);

    const traces = await run([
      request('a', '2021-01-18T12:30:00.000Z'),
      request('a', '2021-01-18T12:31:00.000Z'),
      request('b', '2021-01-18T12:50:00.000Z', 2_000),
    ]);

    expect(client.search).toHaveBeenCalledTimes(1);
    const [search] = client.search.mock.calls[0];
    expect(search).toMatchObject({ index: 'traces-apm*,traces-*.otel-*' });
    expect(JSON.stringify(search?.query)).toContain('"trace.id":["a","b"]');
    const [{ range }] = search?.query?.bool?.filter as Array<{
      range: { '@timestamp': { gte: number; lte: number } };
    }>;
    expect(range['@timestamp'].gte).toBe(Date.parse('2021-01-18T12:30:00.000Z') - MARGIN_MS);
    expect(range['@timestamp'].lte).toBe(Date.parse('2021-01-18T12:50:02.000Z') + MARGIN_MS);
    // A trace nothing backend wrote a span for is in the map, with none, to tell it from not counted
    expect(traces).toEqual(
      new Map([
        ['a', { spanCount: 2, openableInApm: true, traceIndices: null }],
        ['b', { spanCount: 0, openableInApm: false, traceIndices: null }],
      ])
    );
  });

  it('names the indices it counted in for a trace APM cannot open, to read its spans there', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue({
      aggregations: {
        traces: {
          buckets: [
            { key: 'a', doc_count: 2, transactions: { doc_count: 1 } },
            { key: 'b', doc_count: 3, transactions: { doc_count: 0 } },
          ],
        },
      },
    } as never);

    const traces = await run([
      request('a', '2021-01-18T12:30:00.000Z'),
      request('b', '2021-01-18T12:30:00.000Z'),
      request('c', '2021-01-18T12:30:00.000Z'),
    ]);

    // Only the trace with spans and no transaction: APM opens the first, and the last has no spans
    expect([...(traces?.values() ?? [])].map(({ traceIndices }) => traceIndices)).toEqual([
      null,
      'traces-apm*,traces-*.otel-*',
      null,
    ]);
  });

  it('leaves out a trace not found by a search that did not reach every cluster, as unknown', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue({
      _clusters: { total: 2, successful: 1, skipped: 1 },
      aggregations: {
        traces: { buckets: [{ key: 'a', doc_count: 2, transactions: { doc_count: 0 } }] },
      },
    } as never);

    const traces = await run([
      request('a', '2021-01-18T12:30:00.000Z'),
      request('b', '2021-01-18T12:30:00.000Z'),
    ]);

    expect([...(traces?.keys() ?? [])]).toEqual(['a']);
  });

  it("reads a remote cluster's request's trace in Discover, on that cluster", async () => {
    const { client, getBackendIndices, run } = setup();
    getBackendIndices.mockResolvedValue('eu-west:traces-apm*');
    client.search.mockResolvedValue({
      aggregations: {
        traces: { buckets: [{ key: 'a', doc_count: 2, transactions: { doc_count: 1 } }] },
      },
    } as never);

    const traces = await run([request('a', '2021-01-18T12:30:00.000Z')], { cluster: 'eu-west' });

    expect(traces?.get('a')).toEqual({
      spanCount: 2,
      openableInApm: false,
      traceIndices: 'eu-west:traces-apm*',
    });
  });

  it("opens this cluster's request's trace in APM, even when APM's indices name remote clusters", async () => {
    const { client, getBackendIndices, run } = setup();
    getBackendIndices.mockResolvedValue('traces-apm*,remote:traces-apm*');
    client.search.mockResolvedValue({
      aggregations: {
        traces: { buckets: [{ key: 'a', doc_count: 2, transactions: { doc_count: 1 } }] },
      },
    } as never);

    const traces = await run([request('a', '2021-01-18T12:30:00.000Z')]);

    expect(traces?.get('a')).toEqual({ spanCount: 2, openableInApm: true, traceIndices: null });
  });

  it('looks for the traces up to the most it is allowed, over the time of those only', async () => {
    const { client, run } = setup();
    client.search.mockResolvedValue({ aggregations: { traces: { buckets: [] } } } as never);

    const traces = await run(
      [
        request('a', '2021-01-18T12:30:00.000Z'),
        request('b', '2021-01-18T12:40:00.000Z'),
        request('c', '2021-01-19T12:30:00.000Z'),
      ],
      { maxTraces: 2 }
    );

    expect([...(traces?.keys() ?? [])]).toEqual(['a', 'b']);
    const [search] = client.search.mock.calls[0];
    expect(JSON.stringify(search?.query)).toContain('"trace.id":["a","b"]');
    expect(JSON.stringify(search?.query)).not.toContain(
      String(Date.parse('2021-01-19T12:30:00.000Z'))
    );
  });

  it('does not read the indices or search without a trace', async () => {
    const { client, getBackendIndices, run } = setup();

    await expect(run([])).resolves.toBeUndefined();
    expect(getBackendIndices).not.toHaveBeenCalled();
    expect(client.search).not.toHaveBeenCalled();
  });

  it('has no traces, and does not search every index, without an index to look in', async () => {
    const { client, getBackendIndices, run } = setup();
    getBackendIndices.mockResolvedValue('');

    await expect(
      run([request('a', '2021-01-18T12:30:00.000Z')], { cluster: 'eu-west' })
    ).resolves.toBeUndefined();
    expect(client.search).not.toHaveBeenCalled();
  });

  it('has no traces, and says why in the log, when the search fails', async () => {
    const { client, logger, run } = setup();
    client.search.mockRejectedValue(new Error('security_exception'));

    await expect(run([request('a', '2021-01-18T12:30:00.000Z')])).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('the test traces: security_exception')
    );
  });

  it('has no traces, and says why in the log, when the indices cannot be read', async () => {
    const { client, getBackendIndices, logger, run } = setup();
    getBackendIndices.mockRejectedValue(new Error('no saved objects'));

    await expect(run([request('a', '2021-01-18T12:30:00.000Z')])).resolves.toBeUndefined();
    expect(client.search).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('no saved objects'));
  });
});

describe('getBackendTraceIndices', () => {
  const savedObjectsClient = savedObjectsClientMock.create();

  it("reads the transaction and span indices of APM's settings, each once", async () => {
    const apmDataAccess = {
      getApmIndices: jest.fn().mockResolvedValue({
        transaction: 'traces-apm*, apm-*,traces-*.otel-*',
        span: 'traces-apm*,apm-*,traces-*.otel-*',
      }),
    } as unknown as ApmDataAccessPluginSetup;

    await expect(getBackendTraceIndices(apmDataAccess, savedObjectsClient)).resolves.toBe(
      'traces-apm*,apm-*,traces-*.otel-*'
    );
    expect(apmDataAccess.getApmIndices).toHaveBeenCalledWith(savedObjectsClient);
  });

  it("includes the indices a customer's APM settings add", async () => {
    const apmDataAccess = {
      getApmIndices: jest.fn().mockResolvedValue({
        transaction: 'traces-apm*,custom-transactions-*',
        span: 'traces-apm*,custom-spans-*',
      }),
    } as unknown as ApmDataAccessPluginSetup;

    await expect(getBackendTraceIndices(apmDataAccess, savedObjectsClient)).resolves.toBe(
      'traces-apm*,custom-transactions-*,custom-spans-*'
    );
  });

  it("falls back to APM Server's and OTel's trace indices without the APM plugin", async () => {
    await expect(getBackendTraceIndices(undefined, savedObjectsClient)).resolves.toBe(
      DEFAULT_BACKEND_TRACE_INDICES
    );
    expect(DEFAULT_BACKEND_TRACE_INDICES).toBe('traces-apm*,traces-*.otel-*');
  });
});
