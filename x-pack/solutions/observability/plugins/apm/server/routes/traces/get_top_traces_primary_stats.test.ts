/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { APMEventClient } from '../../lib/helpers/create_es_client/create_apm_event_client';
import type { RandomSampler } from '../../lib/helpers/get_random_sampler';
import { getTopTracesPrimaryStats } from './get_top_traces_primary_stats';
import { HDR_SIGNIFICANT_DIGITS } from './get_traces_latency_map';

const start = Date.parse('2026-10-26T10:00:00.000Z');
const end = Date.parse('2026-10-26T10:15:00.000Z');
const randomSampler = { probability: 1, seed: 0 } as unknown as RandomSampler;

const createClient = (fieldTypes: string[]) => {
  const search = jest.fn().mockImplementation((operationName: string) =>
    Promise.resolve({
      aggregations:
        operationName === 'get_transaction_group_duration_bounds'
          ? { min: { value: 1_000 }, max: { value: 9_000 } }
          : { sample: { transaction_groups: { buckets: [] } } },
    })
  );
  const fieldCaps = jest.fn().mockResolvedValue({
    fields: {
      'transaction.duration.histogram': Object.fromEntries(
        fieldTypes.map((type) => [type, { type }])
      ),
    },
  });
  return { search, fieldCaps, apmEventClient: { search, fieldCaps } as unknown as APMEventClient };
};

const getGroupsRequest = (search: jest.Mock) =>
  search.mock.calls.find(([name]) => name === 'get_transaction_group_stats')?.[1];

describe('getTopTracesPrimaryStats with a duration selection', () => {
  const params = {
    environment: 'production',
    kuery: '',
    start,
    end,
    randomSampler,
    searchAggregatedTransactions: true,
    selection: { minDuration: 2_000, maxDuration: 8_000 },
  };

  it('ranks the duration histogram with HDR when it is a classic histogram', async () => {
    const { search, apmEventClient } = createClient(['histogram']);
    await getTopTracesPrimaryStats({ ...params, apmEventClient });

    const { aggs } = getGroupsRequest(search);
    expect(aggs.sample.aggs.transaction_groups.aggs.duration_ranks.percentile_ranks.hdr).toEqual({
      number_of_significant_value_digits: HDR_SIGNIFICANT_DIGITS,
    });
  });

  it('leaves HDR out when any index maps the duration histogram as exponential_histogram', async () => {
    const { search, apmEventClient } = createClient(['histogram', 'exponential_histogram']);
    await getTopTracesPrimaryStats({ ...params, apmEventClient });

    const { aggs } = getGroupsRequest(search);
    const ranks = aggs.sample.aggs.transaction_groups.aggs.duration_ranks.percentile_ranks;
    expect(ranks).not.toHaveProperty('hdr');
    expect(ranks.field).toBe('transaction.duration.histogram');
  });

  it('does not check the mapping without a selection', async () => {
    const { fieldCaps, apmEventClient } = createClient(['histogram']);
    await getTopTracesPrimaryStats({ ...params, selection: undefined, apmEventClient });
    expect(fieldCaps).not.toHaveBeenCalled();
  });
});

describe('getTopTracesPrimaryStats with a selection wider than the table', () => {
  const params = {
    environment: 'production',
    kuery: '',
    start,
    end,
    randomSampler,
    searchAggregatedTransactions: true,
    selection: { minDuration: 2_000, maxDuration: 8_000 },
  };

  /** A group whose transactions are all inside the selection, or none when `inside` is 0. */
  const group = (name: string, sum: number, inside = 1) => ({
    key: { 'service.name': 'cart', 'transaction.name': name },
    doc_count: inside || 1,
    in_selection: { buckets: [{ key: 'selected', doc_count: inside }] },
    avg: { value: sum },
    sum: { value: sum },
    duration_ranks: { values: [] },
    transaction_type: {
      top: [{ metrics: { 'transaction.type': 'request', 'agent.name': 'nodejs' } }],
    },
  });

  /** A client that answers the pages of groups in turn, each with a key to continue from. */
  const createPagedClient = (pages: Array<ReturnType<typeof group>[]>) => {
    let next = 0;
    const search = jest.fn().mockImplementation((operationName: string) => {
      if (operationName === 'get_transaction_group_duration_bounds') {
        return Promise.resolve({ aggregations: { min: { value: 1_000 }, max: { value: 9_000 } } });
      }
      const buckets = pages[next++] ?? [];
      return Promise.resolve({
        aggregations: {
          sample: { transaction_groups: { buckets, after_key: { page: next } } },
        },
      });
    });
    const fieldCaps = jest.fn().mockResolvedValue({ fields: {} });
    return { search, apmEventClient: { search, fieldCaps } as unknown as APMEventClient };
  };

  const pageOf = (size: number, name: (index: number) => string, sum: number, inside = 1) =>
    Array.from({ length: size }, (_, index) => group(name(index), sum, inside));

  it('keeps the most impactful groups, not the first by name, when it cuts the table', async () => {
    // 9,999 slow-to-matter groups, then a page with the one that matters most: by name it is last.
    const { apmEventClient } = createPagedClient([
      pageOf(9_999, (index) => `a-${index}`, 10),
      [group('z-heavy', 1_000_000), ...pageOf(4, (index) => `b-${index}`, 10)],
    ]);
    const { items, isTruncated } = await getTopTracesPrimaryStats({ ...params, apmEventClient });

    expect(items).toHaveLength(10_000);
    expect(items[0]).toMatchObject({ transactionName: 'z-heavy', impact: 100 });
    // Impact is read from all the groups: the lightest of them is still 0.
    expect(items[items.length - 1].impact).toBe(0);
    expect(isTruncated).toBe(true);
  });

  it('is truncated when the pages read stop before the last one', async () => {
    // Five full pages with no group inside the selection: the sixth is never read.
    const { search, apmEventClient } = createPagedClient(
      Array.from({ length: 6 }, (_, page) => pageOf(10_000, (index) => `g-${page}-${index}`, 0, 0))
    );
    const { items, isTruncated } = await getTopTracesPrimaryStats({ ...params, apmEventClient });

    expect(
      search.mock.calls.filter(([name]) => name === 'get_transaction_group_stats')
    ).toHaveLength(5);
    expect(items).toEqual([]);
    expect(isTruncated).toBe(true);
  });

  it('is truncated when the page of a selection over events is full', async () => {
    const { search, apmEventClient } = createPagedClient([
      pageOf(10_000, (index) => `a-${index}`, 10),
      [group('z-more', 10)],
    ]);
    const { items, isTruncated } = await getTopTracesPrimaryStats({
      ...params,
      searchAggregatedTransactions: false,
      apmEventClient,
    });

    // Events are filtered by the query: the first page is the table, no other is read.
    expect(
      search.mock.calls.filter(([name]) => name === 'get_transaction_group_stats')
    ).toHaveLength(1);
    expect(items).toHaveLength(10_000);
    expect(isTruncated).toBe(true);
  });

  it('is not truncated when a selection over events fits the page', async () => {
    const { apmEventClient } = createPagedClient([[group('a', 10), group('b', 30)]]);
    const response = await getTopTracesPrimaryStats({
      ...params,
      searchAggregatedTransactions: false,
      apmEventClient,
    });

    expect(response.items).toHaveLength(2);
    expect(response).not.toHaveProperty('isTruncated');
  });

  it('is not truncated by a full page without a duration selection', async () => {
    const { apmEventClient } = createPagedClient([pageOf(10_000, (index) => `a-${index}`, 10)]);
    const response = await getTopTracesPrimaryStats({
      ...params,
      selection: { start },
      apmEventClient,
    });

    expect(response).not.toHaveProperty('isTruncated');
  });

  it('is not truncated when the selection is read to its last page', async () => {
    const { apmEventClient } = createPagedClient([
      [group('a', 10), group('b', 30), group('none', 5, 0)],
    ]);
    const response = await getTopTracesPrimaryStats({ ...params, apmEventClient });

    expect(response.items.map(({ transactionName }) => transactionName)).toEqual(['b', 'a']);
    expect(response).not.toHaveProperty('isTruncated');
  });
});
