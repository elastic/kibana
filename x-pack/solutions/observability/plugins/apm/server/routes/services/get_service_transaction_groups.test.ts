/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ApmDocumentType } from '../../../common/document_type';
import { LatencyAggregationType } from '../../../common/latency_aggregation_types';
import { RollupInterval } from '../../../common/rollup';
import type { APMEventClient } from '../../lib/helpers/create_es_client/create_apm_event_client';
import { getDurationEstimatePoints } from '../traces/trace_selection';
import { getServiceTransactionGroups } from './get_service_transaction_groups';

const MINUTE = 60_000;
const start = Date.parse('2026-10-26T10:00:00.000Z');
const end = Date.parse('2026-10-26T10:15:00.000Z');

const params = {
  environment: 'production',
  kuery: '',
  serviceName: 'cart',
  transactionType: 'request',
  latencyAggregationType: LatencyAggregationType.avg,
  start,
  end,
  documentType: ApmDocumentType.TransactionMetric,
  rollupInterval: RollupInterval.OneMinute,
  useDurationSummary: false,
} as const;

/** A group as the terms aggregation returns it, with the leaves of a selection when asked. */
const group = (
  name: string,
  {
    total,
    sum,
    selected,
    failed,
    ranks,
  }: {
    total: number;
    sum: number;
    selected?: number;
    failed?: number;
    ranks?: Array<number | null>;
  }
) => ({
  key: name,
  doc_count: total,
  transaction_group_total_duration: { value: sum },
  latency: { value: sum / total },
  successful_or_failed: { doc_count: total },
  successful: { doc_count: total - (failed ?? 0) },
  ...(selected !== undefined
    ? {
        in_selection: {
          buckets: [
            { key: 'selected', doc_count: selected },
            { key: 'all', doc_count: total },
          ],
        },
        duration_ranks: { values: (ranks ?? []).map((value) => ({ value })) },
        failed: { in_selection: { buckets: [{ key: 'selected', doc_count: failed ?? 0 }] } },
      }
    : {}),
});

const createClient = ({
  groups,
  bounds = { min: 1_000, max: 9_000 },
}: {
  groups: unknown[];
  bounds?: { min: number | null; max: number | null };
}) => {
  const search = jest.fn().mockImplementation((operationName: string) =>
    Promise.resolve({
      aggregations:
        operationName === 'get_transaction_group_duration_bounds'
          ? { min: { value: bounds.min }, max: { value: bounds.max } }
          : {
              total_duration: { value: 100_000 },
              transaction_overflow_count: { value: 0 },
              transaction_groups: { buckets: groups, sum_other_doc_count: 0 },
            },
    })
  );
  const fieldCaps = jest.fn().mockResolvedValue({
    fields: { 'transaction.duration.histogram': { histogram: { type: 'histogram' } } },
  });
  return { search, apmEventClient: { search, fieldCaps } as unknown as APMEventClient };
};

const getGroupsRequest = (search: jest.Mock) =>
  search.mock.calls.find(([name]) => name === 'get_service_transaction_groups')?.[1];

describe('getServiceTransactionGroups', () => {
  it('reads the groups of the range as they are without a selection', async () => {
    const { search, apmEventClient } = createClient({
      groups: [group('GET /a', { total: 30, sum: 60_000 })],
    });
    const response = await getServiceTransactionGroups({ ...params, apmEventClient });

    expect(search).toHaveBeenCalledTimes(1);
    const request = getGroupsRequest(search);
    expect(request.aggs.transaction_groups.aggs).not.toHaveProperty('in_selection');
    expect(JSON.stringify(request.query.bool.filter)).not.toContain('transaction.duration.us');
    expect(response.isLatencyEstimated).toBeUndefined();
    expect(response.transactionGroups[0]).toMatchObject({
      name: 'GET /a',
      latency: 2000,
      throughput: 2,
      errorRate: 0,
      impact: 60,
    });
  });

  it('narrows the groups to the window of a selection, which the throughput is over', async () => {
    const { search, apmEventClient } = createClient({
      groups: [group('GET /a', { total: 10, sum: 20_000 })],
    });
    const response = await getServiceTransactionGroups({
      ...params,
      apmEventClient,
      selection: { start: start + 5 * MINUTE, end: start + 10 * MINUTE },
    });

    expect(JSON.stringify(getGroupsRequest(search).query.bool.filter)).toContain(
      `"gte":${start + 5 * MINUTE},"lt":${start + 10 * MINUTE}`
    );
    expect(response.transactionGroups[0].throughput).toBe(2);
  });

  it('filters the transaction events by duration, exactly', async () => {
    const { search, apmEventClient } = createClient({
      groups: [group('GET /a', { total: 10, sum: 20_000 })],
    });
    const response = await getServiceTransactionGroups({
      ...params,
      documentType: ApmDocumentType.TransactionEvent,
      rollupInterval: RollupInterval.None,
      apmEventClient,
      selection: { minDuration: 2_000, maxDuration: 8_000, failedOnly: true },
    });

    expect(search).toHaveBeenCalledTimes(1);
    const filters = JSON.stringify(getGroupsRequest(search).query.bool.filter);
    expect(filters).toContain('{"range":{"transaction.duration.us":{"gte":2000,"lt":8000}}}');
    expect(filters).toContain('{"term":{"event.outcome":"failure"}}');
    expect(response.isLatencyEstimated).toBeUndefined();
  });

  it('counts the transactions of each group inside a duration selection on the metrics', async () => {
    const points = getDurationEstimatePoints(2_000, 8_000);
    const { search, apmEventClient } = createClient({
      groups: [
        // All of its transactions inside: exact.
        group('GET /inside', { total: 10, sum: 30_000, selected: 10, failed: 1 }),
        // Half inside, at 4,000: the share rises from 0 to 50 at that point.
        group('GET /mixed', {
          total: 20,
          sum: 100_000,
          selected: 10,
          failed: 5,
          ranks: points.map((point) => (point >= 4_000 ? 50 : 0)),
        }),
        group('GET /outside', { total: 5, sum: 500, selected: 0 }),
      ],
    });
    const response = await getServiceTransactionGroups({
      ...params,
      apmEventClient,
      selection: { minDuration: 2_000, maxDuration: 8_000 },
    });

    const request = getGroupsRequest(search);
    expect(request.aggs.transaction_groups.aggs.in_selection.range.ranges[0]).toEqual({
      key: 'selected',
      from: 2_000,
      to: 8_000,
    });
    expect(request.aggs.transaction_groups.aggs.failed.filter).toEqual({
      term: { 'event.outcome': 'failure' },
    });
    expect(response.isLatencyEstimated).toBe(true);
    expect(response.transactionGroups.map(({ name }) => name)).toEqual([
      'GET /inside',
      'GET /mixed',
    ]);
    const [inside, mixed] = response.transactionGroups;
    expect(inside).toMatchObject({ latency: 3_000, throughput: 10 / 15, errorRate: 0.1 });
    // Within a step of the log scale the histogram is read in.
    expect(mixed.latency).toBeCloseTo(4_000, -3);
    expect(mixed.throughput).toBe(10 / 15);
    expect(mixed.errorRate).toBe(0.5);
    // The impact is relative to the groups of the selection: 30,000 against 10 times ~4,000.
    expect(inside.impact + mixed.impact).toBeCloseTo(100, 6);
    expect(inside.impact).toBeGreaterThan(40);
    expect(inside.impact).toBeLessThan(45);
  });

  it('estimates a percentile of the transactions inside the selection', async () => {
    const points = getDurationEstimatePoints(2_000, 8_000);
    const { apmEventClient } = createClient({
      groups: [
        group('GET /mixed', {
          total: 20,
          sum: 100_000,
          selected: 10,
          ranks: points.map((point) => (point >= 4_000 ? 50 : 0)),
        }),
      ],
    });
    const response = await getServiceTransactionGroups({
      ...params,
      latencyAggregationType: LatencyAggregationType.p95,
      apmEventClient,
      selection: { minDuration: 2_000, maxDuration: 8_000 },
    });

    expect(response.transactionGroups[0].latency).toBeCloseTo(4_000, -3);
  });

  it('has no group when no transaction of the window is inside the duration range', async () => {
    const { search, apmEventClient } = createClient({
      groups: [],
      bounds: { min: null, max: null },
    });
    const response = await getServiceTransactionGroups({
      ...params,
      apmEventClient,
      selection: { minDuration: 2_000, maxDuration: 8_000 },
    });

    expect(search).toHaveBeenCalledTimes(1);
    expect(response.transactionGroups).toEqual([]);
  });
});
