/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AggregationsAggregationRange,
  QueryDslQueryContainer,
} from '@elastic/elasticsearch/lib/api/types';
import { clamp } from 'lodash';
import { ProcessorEvent } from '@kbn/observability-plugin/common';
import { getDurationFieldForTransactions } from '@kbn/apm-data-access-plugin/server/utils';
import type {
  TracesLatencyMapCellsResponse,
  TracesLatencyMapStatsResponse,
} from '@kbn/apm-api-shared';
import { EVENT_OUTCOME, TRANSACTION_DURATION_HISTOGRAM } from '../../../common/es_fields/apm';
import { EventOutcome } from '../../../common/event_outcome';
import type { APMEventClient } from '../../lib/helpers/create_es_client/create_apm_event_client';
import { getProcessorEventForTransactions } from '../../lib/helpers/transactions';
import { withApmSpan } from '../../utils/with_apm_span';
import { hasExponentialHistogramMapping } from '../correlations/queries/has_exponential_histogram_mapping';
import {
  getRootTransactionFilters,
  getServiceTransactionFilters,
} from './get_root_transaction_filters';

interface TracesLatencyMapParams {
  environment: string;
  kuery: string;
  start: number;
  end: number;
  searchAggregatedTransactions: boolean;
  apmEventClient: APMEventClient;
  /** The map of one service's transactions, in place of the root transactions of every service. */
  serviceName?: string;
  transactionType?: string;
}

const getLatencyMapFilters = ({
  serviceName,
  transactionType,
  ...params
}: Omit<TracesLatencyMapParams, 'apmEventClient'>): QueryDslQueryContainer[] =>
  serviceName
    ? getServiceTransactionFilters({ ...params, serviceName, transactionType })
    : getRootTransactionFilters(params);

/** As the other percentiles of APM read a duration: within 1% of the value. */
export const HDR_SIGNIFICANT_DIGITS = 2;

/**
 * The `hdr` option of a percentiles aggregation over `field`. A duration histogram mapped as
 * `exponential_histogram` in any index rejects `hdr`, even for a range without hits there:
 * it is left out then, as the latency distribution does, and the default algorithm is used.
 */
export const getHdrOption = async ({
  apmEventClient,
  field,
}: {
  apmEventClient: APMEventClient;
  field: string;
}): Promise<{ hdr?: { number_of_significant_value_digits: number } }> => {
  const isExponential =
    field === TRANSACTION_DURATION_HISTOGRAM &&
    (await hasExponentialHistogramMapping({
      apmEventClient,
      eventType: ProcessorEvent.metric,
      durationField: field,
    }));
  return isExponential
    ? {}
    : { hdr: { number_of_significant_value_digits: HDR_SIGNIFICANT_DIGITS } };
};

/**
 * The duration statistics of the traces of a range, in microseconds, which set the rows of
 * the latency map. Read from what the trace groups table reads: the transaction metrics, or
 * the transaction events when there are none.
 */
export const getTracesLatencyMapStats = ({
  apmEventClient,
  searchAggregatedTransactions,
  ...filterParams
}: TracesLatencyMapParams): Promise<TracesLatencyMapStatsResponse> =>
  withApmSpan('get_traces_latency_map_stats', async () => {
    const field = getDurationFieldForTransactions(searchAggregatedTransactions);
    const hdr = await getHdrOption({ apmEventClient, field });
    const response = await apmEventClient.search('get_traces_latency_map_stats', {
      apm: { events: [getProcessorEventForTransactions(searchAggregatedTransactions)] },
      track_total_hits: false,
      size: 0,
      query: {
        bool: {
          filter: getLatencyMapFilters({ ...filterParams, searchAggregatedTransactions }),
        },
      },
      aggs: {
        min: { min: { field } },
        max: { max: { field } },
        // On a histogram this is the transactions it counts, not the metric documents.
        count: { value_count: { field } },
        percentiles: {
          percentiles: {
            field,
            percents: [90, 95, 99],
            ...hdr,
            keyed: false as const,
          },
        },
      },
    });

    const { count, percentiles } = response.aggregations ?? {};
    const min = response.aggregations?.min.value ?? 0;
    const max = response.aggregations?.max.value ?? 0;
    // A percentile is within 1% of the duration it stands for, the fastest and the slowest
    // are exact: a percentile outside them is brought back between them.
    const [p90 = 0, p95 = 0, p99 = 0] = (percentiles?.values ?? []).map(({ value }) =>
      Math.min(Math.max(value ?? 0, min), max)
    );
    return { min, p90, p95, p99, max, count: count?.value ?? 0 };
  });

/** Row `yi` is `[rowEdges[yi], rowEdges[yi + 1])`: the first open below, the last open above. */
export const getRowRanges = (rowEdges: number[]): AggregationsAggregationRange[] =>
  rowEdges.map((edge, row) => ({
    key: String(row),
    ...(row > 0 ? { from: edge } : {}),
    ...(row < rowEdges.length - 1 ? { to: rowEdges[row + 1] } : {}),
  }));

/**
 * The traces and failed traces of each cell of the latency map: a time column of `binMs`
 * from `fromMs` and a duration row between two `rowEdges`, in microseconds.
 *
 * A range over a duration histogram counts the transactions of the histogram, but only as
 * a leaf: it takes no sub-aggregation. So the failed traces are the same rows over the
 * failed documents, beside the rows over all of them.
 */
export const getTracesLatencyMapCells = ({
  apmEventClient,
  searchAggregatedTransactions,
  fromMs,
  binMs,
  bins,
  rowEdges,
  ...filterParams
}: TracesLatencyMapParams & {
  fromMs: number;
  binMs: number;
  bins: number;
  rowEdges: number[];
}): Promise<TracesLatencyMapCellsResponse> =>
  withApmSpan('get_traces_latency_map_cells', async () => {
    const field = getDurationFieldForTransactions(searchAggregatedTransactions);
    const rows = { range: { field, ranges: getRowRanges(rowEdges) } };
    const response = await apmEventClient.search('get_traces_latency_map_cells', {
      apm: { events: [getProcessorEventForTransactions(searchAggregatedTransactions)] },
      track_total_hits: false,
      size: 0,
      query: {
        bool: {
          filter: getLatencyMapFilters({ ...filterParams, searchAggregatedTransactions }),
        },
      },
      aggs: {
        columns: {
          // Buckets are multiples of the interval since the epoch, as the columns are.
          date_histogram: { field: '@timestamp', fixed_interval: `${binMs}ms`, min_doc_count: 1 },
          aggs: {
            rows,
            failed: {
              filter: { term: { [EVENT_OUTCOME]: EventOutcome.failure } },
              aggs: { rows },
            },
          },
        },
      },
    });

    const cells = new Map<string, TracesLatencyMapCellsResponse['cells'][number]>();
    for (const column of response.aggregations?.columns.buckets ?? []) {
      // The range ends inclusively, as the table's does: a document on its last millisecond
      // may start a column past the last one, and is counted with the last.
      const xi = clamp(Math.round((column.key - fromMs) / binMs), 0, bins - 1);
      const failedByRow = new Map(
        column.failed.rows.buckets.map((bucket) => [bucket.key, bucket.doc_count])
      );
      for (const bucket of column.rows.buckets.filter(({ doc_count: count }) => count > 0)) {
        const key = `${xi}:${bucket.key}`;
        const before = cells.get(key);
        cells.set(key, {
          xi,
          yi: Number(bucket.key),
          count: (before?.count ?? 0) + bucket.doc_count,
          failed: (before?.failed ?? 0) + (failedByRow.get(bucket.key) ?? 0),
        });
      }
    }
    return { cells: [...cells.values()] };
  });
