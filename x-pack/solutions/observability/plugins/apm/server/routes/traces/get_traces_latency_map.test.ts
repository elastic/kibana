/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { APMEventClient } from '../../lib/helpers/create_es_client/create_apm_event_client';
import {
  HDR_SIGNIFICANT_DIGITS,
  getRowRanges,
  getTracesLatencyMapCells,
  getTracesLatencyMapStats,
} from './get_traces_latency_map';

const MINUTE = 60_000;
const start = Date.parse('2026-10-26T10:00:00.000Z');
const end = Date.parse('2026-10-26T10:15:00.000Z');
const filterParams = { environment: 'production', kuery: 'service.name: cart', start, end };

/** An event client that records the search it is asked and answers with the given aggregations. */
const createClient = (aggregations: unknown, fieldTypes: string[] = ['histogram']) => {
  const search = jest.fn().mockResolvedValue({ aggregations });
  const fieldCaps = jest.fn().mockResolvedValue({
    fields: {
      'transaction.duration.histogram': Object.fromEntries(
        fieldTypes.map((type) => [type, { type }])
      ),
    },
  });
  return { search, fieldCaps, apmEventClient: { search, fieldCaps } as unknown as APMEventClient };
};

const rows = (counts: number[]) => ({
  buckets: counts.map((count, row) => ({ key: String(row), doc_count: count })),
});

describe('getRowRanges', () => {
  it('opens the first row below and the last above', () => {
    expect(getRowRanges([100, 300, 1000])).toEqual([
      { key: '0', to: 300 },
      { key: '1', from: 300, to: 1000 },
      { key: '2', from: 1000 },
    ]);
  });

  it('has one row for everything when there is one edge', () => {
    expect(getRowRanges([100])).toEqual([{ key: '0' }]);
  });
});

describe('getTracesLatencyMapStats', () => {
  const aggregations = {
    min: { value: 1200 },
    max: { value: 9_000_000 },
    count: { value: 420 },
    percentiles: {
      values: [
        { key: 90, value: 50_000 },
        { key: 95, value: 80_000 },
        { key: 99, value: 400_000 },
      ],
    },
  };

  it('reads the transaction metrics as the trace groups table does', async () => {
    const { search, apmEventClient } = createClient(aggregations);
    const stats = await getTracesLatencyMapStats({
      ...filterParams,
      searchAggregatedTransactions: true,
      apmEventClient,
    });
    expect(stats).toEqual({
      min: 1200,
      p90: 50_000,
      p95: 80_000,
      p99: 400_000,
      max: 9_000_000,
      count: 420,
    });

    const [, request] = search.mock.calls[0];
    expect(request.apm.events).toEqual(['metric']);
    expect(request.aggs.count).toEqual({
      value_count: { field: 'transaction.duration.histogram' },
    });
    expect(request.aggs.percentiles.percentiles.field).toBe('transaction.duration.histogram');
    const filters = JSON.stringify(request.query.bool.filter);
    // The root transactions of the 1m metrics, in the range, the environment and the filter.
    expect(filters).toContain('"transaction.root":true');
    expect(filters).toContain('"service.environment":"production"');
    expect(filters).toContain('service.name');
    expect(filters).toContain(`"gte":${start}`);
  });

  it('reads the transactions of a service, root or not, in place of the root transactions', async () => {
    const { search, apmEventClient } = createClient(aggregations);
    await getTracesLatencyMapStats({
      ...filterParams,
      serviceName: 'cart',
      transactionType: 'request',
      searchAggregatedTransactions: true,
      apmEventClient,
    });

    const [, request] = search.mock.calls[0];
    const filters = JSON.stringify(request.query.bool.filter);
    expect(filters).not.toContain('transaction.root');
    expect(filters).toContain('{"term":{"service.name":"cart"}}');
    expect(filters).toContain('{"term":{"transaction.type":"request"}}');
    expect(filters).toContain('"service.environment":"production"');
  });

  it('reads every transaction type of a service when none is given', async () => {
    const { search, apmEventClient } = createClient(aggregations);
    await getTracesLatencyMapStats({
      ...filterParams,
      serviceName: 'cart',
      searchAggregatedTransactions: false,
      apmEventClient,
    });

    const [, request] = search.mock.calls[0];
    const filters = JSON.stringify(request.query.bool.filter);
    expect(filters).not.toContain('parent.id');
    expect(filters).not.toContain('transaction.type');
    expect(filters).toContain('{"term":{"service.name":"cart"}}');
  });

  it('asks for HDR percentiles of a classic duration histogram', async () => {
    const { search, apmEventClient } = createClient(aggregations);
    await getTracesLatencyMapStats({
      ...filterParams,
      searchAggregatedTransactions: true,
      apmEventClient,
    });
    const [, request] = search.mock.calls[0];
    expect(request.aggs.percentiles.percentiles.hdr).toEqual({
      number_of_significant_value_digits: HDR_SIGNIFICANT_DIGITS,
    });
  });

  it('leaves HDR out when any index maps the duration histogram as exponential_histogram', async () => {
    const { search, apmEventClient } = createClient(aggregations, [
      'histogram',
      'exponential_histogram',
    ]);
    await getTracesLatencyMapStats({
      ...filterParams,
      searchAggregatedTransactions: true,
      apmEventClient,
    });
    const [, request] = search.mock.calls[0];
    expect(request.aggs.percentiles.percentiles).not.toHaveProperty('hdr');
    expect(request.aggs.percentiles.percentiles.percents).toEqual([90, 95, 99]);
  });

  it('reads the transaction events when there are no metrics for the range', async () => {
    const { search, fieldCaps, apmEventClient } = createClient(aggregations);
    await getTracesLatencyMapStats({
      ...filterParams,
      searchAggregatedTransactions: false,
      apmEventClient,
    });
    const [, request] = search.mock.calls[0];
    // The duration of an event is a number: no mapping to check, HDR stays.
    expect(fieldCaps).not.toHaveBeenCalled();
    expect(request.aggs.percentiles.percentiles.hdr).toBeDefined();
    expect(request.apm.events).toEqual(['transaction']);
    expect(request.aggs.min).toEqual({ min: { field: 'transaction.duration.us' } });
    expect(JSON.stringify(request.query.bool.filter)).toContain('parent.id');
  });

  it('keeps the percentiles between the fastest and the slowest trace', async () => {
    const { apmEventClient } = createClient({
      ...aggregations,
      min: { value: 60_000 },
      max: { value: 395_000 },
    });
    const stats = await getTracesLatencyMapStats({
      ...filterParams,
      searchAggregatedTransactions: true,
      apmEventClient,
    });
    // The p90 of 50,000 is under the fastest, the p99 of 400,000 over the slowest: each is
    // within 1% of a duration, which the fastest and the slowest are exactly.
    expect(stats).toMatchObject({ min: 60_000, p90: 60_000, p95: 80_000, p99: 395_000 });
  });

  it('reports a range without traces as having none', async () => {
    const { apmEventClient } = createClient({
      min: { value: null },
      max: { value: null },
      count: { value: 0 },
      percentiles: {
        values: [
          { key: 90, value: null },
          { key: 95, value: null },
          { key: 99, value: null },
        ],
      },
    });
    expect(
      await getTracesLatencyMapStats({
        ...filterParams,
        searchAggregatedTransactions: true,
        apmEventClient,
      })
    ).toEqual({ min: 0, p90: 0, p95: 0, p99: 0, max: 0, count: 0 });
  });
});

describe('getTracesLatencyMapCells', () => {
  const grid = { fromMs: start, binMs: 5 * MINUTE, bins: 3, rowEdges: [100, 300, 1000] };

  it('counts the traces and the failed traces of each column and row', async () => {
    const { search, apmEventClient } = createClient({
      columns: {
        buckets: [
          { key: start, rows: rows([4, 0, 2]), failed: { rows: rows([1, 0, 2]) } },
          { key: start + 10 * MINUTE, rows: rows([0, 7, 0]), failed: { rows: rows([0, 0, 0]) } },
        ],
      },
    });
    const { cells } = await getTracesLatencyMapCells({
      ...filterParams,
      ...grid,
      searchAggregatedTransactions: true,
      apmEventClient,
    });
    // An empty row of a column is no cell.
    expect(cells).toEqual([
      { xi: 0, yi: 0, count: 4, failed: 1 },
      { xi: 0, yi: 2, count: 2, failed: 2 },
      { xi: 2, yi: 1, count: 7, failed: 0 },
    ]);

    const [, request] = search.mock.calls[0];
    const { columns } = request.aggs;
    expect(columns.date_histogram).toEqual({
      field: '@timestamp',
      fixed_interval: '300000ms',
      min_doc_count: 1,
    });
    const range = { field: 'transaction.duration.histogram', ranges: getRowRanges(grid.rowEdges) };
    // A range over a histogram takes no sub-aggregation: the failed rows are beside the rows.
    expect(columns.aggs.rows).toEqual({ range });
    expect(columns.aggs.failed).toEqual({
      filter: { term: { 'event.outcome': 'failure' } },
      aggs: { rows: { range } },
    });
  });

  it('counts a document on the last millisecond of the range with the last column', async () => {
    const { apmEventClient } = createClient({
      columns: {
        buckets: [
          { key: start + 10 * MINUTE, rows: rows([3, 0, 0]), failed: { rows: rows([0, 0, 0]) } },
          // The range ends inclusively: a metric document of the minute that starts there.
          { key: start + 15 * MINUTE, rows: rows([2, 0, 0]), failed: { rows: rows([1, 0, 0]) } },
        ],
      },
    });
    const { cells } = await getTracesLatencyMapCells({
      ...filterParams,
      ...grid,
      searchAggregatedTransactions: true,
      apmEventClient,
    });
    expect(cells).toEqual([{ xi: 2, yi: 0, count: 5, failed: 1 }]);
  });

  it('has no cells without traces', async () => {
    const { apmEventClient } = createClient(undefined);
    expect(
      await getTracesLatencyMapCells({
        ...filterParams,
        ...grid,
        searchAggregatedTransactions: false,
        apmEventClient,
      })
    ).toEqual({ cells: [] });
  });
});
