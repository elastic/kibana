/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApmDataAccessPluginSetup } from '@kbn/apm-data-access-plugin/server';
import { savedObjectsClientMock } from '@kbn/core-saved-objects-api-server-mocks';
import { createTracedEsClientMock } from '../create_digital_experience_traced_es_client.test_helpers';
import {
  DEFAULT_BACKEND_TRACE_INDICES,
  backendSpansSearch,
  getBackendSpanCounts,
  getBackendTraceIndices,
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

describe('getBackendSpanCounts', () => {
  it('maps each trace to its backend spans, and leaves out a trace without any', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue({
      aggregations: { traces: { buckets: [{ key: TRACE_IDS[0], doc_count: 7 }] } },
    } as never);

    const counts = await getBackendSpanCounts({
      esClient,
      indices: 'traces-apm*',
      traceIds: TRACE_IDS,
      start: 0,
      end: 1,
    });

    expect(counts).toEqual(new Map([[TRACE_IDS[0], 7]]));
    expect(client.search).toHaveBeenCalledTimes(1);
  });

  it('does not search without a trace', async () => {
    const { client, esClient } = createTracedEsClientMock();

    const counts = await getBackendSpanCounts({
      esClient,
      indices: 'traces-apm*',
      traceIds: [],
      start: 0,
      end: 1,
    });

    expect(counts).toEqual(new Map());
    expect(client.search).not.toHaveBeenCalled();
  });

  it('has no counts when the search returns no aggregations', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.search.mockResolvedValue({} as never);

    await expect(
      getBackendSpanCounts({ esClient, indices: 'x', traceIds: TRACE_IDS, start: 0, end: 1 })
    ).resolves.toEqual(new Map());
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
