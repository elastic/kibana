/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { kqlQuery, rangeQuery, wildcardQuery } from '@kbn/observability-plugin/server';
import {
  calculateThroughputWithRange,
  calculateFailedTransactionRate,
  getOutcomeAggregation,
  getDurationFieldForTransactions,
} from '@kbn/apm-data-access-plugin/server/utils';
import { ApmDocumentType } from '../../../common/document_type';
import type { ApmTransactionDocumentType } from '../../../common/document_type';
import {
  EVENT_OUTCOME,
  SERVICE_NAME,
  TRANSACTION_DURATION,
  TRANSACTION_NAME,
  TRANSACTION_OVERFLOW_COUNT,
  TRANSACTION_TYPE,
} from '../../../common/es_fields/apm';
import { EventOutcome } from '../../../common/event_outcome';
import { LatencyAggregationType } from '../../../common/latency_aggregation_types';
import type { RollupInterval } from '../../../common/rollup';
import { environmentQuery } from '../../../common/utils/environment_query';
import type { APMEventClient } from '../../lib/helpers/create_es_client/create_apm_event_client';
import { getLatencyAggregation, getLatencyValue } from '../../lib/helpers/latency_aggregation_type';
import { getHdrOption } from '../traces/get_traces_latency_map';
import {
  ALL_RANGE_KEY,
  SELECTED_RANGE_KEY,
  countInRange,
  estimateSelectedMeanDuration,
  estimateSelectedPercentile,
  getSelectionDocumentFilters,
  getSelectionDurationRange,
  getSelectionEstimatePoints,
  getSelectionHistogramAggregations,
  getSelectionWindow,
} from '../traces/trace_selection';
import type { TraceSelection } from '../traces/trace_selection';

const txGroupsDroppedBucketName = '_other';
export const MAX_NUMBER_OF_TX_GROUPS = 1_000;

interface TransactionGroups {
  alertsCount: number;
  name: string;
  transactionType: string;
  latency: number | null;
  throughput: number;
  errorRate: number;
  impact: number;
}

export interface ServiceTransactionGroupsResponse {
  transactionGroups: TransactionGroups[];
  maxCountExceeded: boolean;
  transactionOverflowCount: number;
  hasActiveAlerts: boolean;
  /** The latency and the impact are estimated from the duration histograms of a selection. */
  isLatencyEstimated?: boolean;
}

const EMPTY_RESPONSE: ServiceTransactionGroupsResponse = {
  transactionGroups: [],
  maxCountExceeded: false,
  transactionOverflowCount: 0,
  hasActiveAlerts: false,
};

export async function getServiceTransactionGroups({
  environment,
  kuery,
  serviceName,
  apmEventClient,
  transactionType,
  latencyAggregationType,
  start,
  end,
  documentType,
  rollupInterval,
  useDurationSummary,
  searchQuery,
  selection,
}: {
  environment: string;
  kuery: string;
  serviceName: string;
  apmEventClient: APMEventClient;
  transactionType: string;
  latencyAggregationType: LatencyAggregationType;
  start: number;
  end: number;
  documentType: ApmTransactionDocumentType;
  rollupInterval: RollupInterval;
  useDurationSummary: boolean;
  searchQuery?: string;
  /** The region of the latency map the groups are narrowed to. */
  selection?: TraceSelection;
}): Promise<ServiceTransactionGroupsResponse> {
  const durationRange = getSelectionDurationRange(selection);
  const isEvents = documentType === ApmDocumentType.TransactionEvent;
  // An event has its duration, which a selection filters. A metric document has the
  // histogram of many: its transactions inside the selection are counted per group.
  const estimates = Boolean(durationRange) && !isEvents;
  const field = getDurationFieldForTransactions(documentType, useDurationSummary && !estimates);
  const apm = { sources: [{ documentType, rollupInterval }] };
  const filter: QueryDslQueryContainer[] = [
    { term: { [SERVICE_NAME]: serviceName } },
    {
      bool: {
        should: [
          { term: { [TRANSACTION_NAME]: txGroupsDroppedBucketName } },
          { term: { [TRANSACTION_TYPE]: transactionType } },
        ],
      },
    },
    ...rangeQuery(start, end),
    ...environmentQuery(environment),
    ...kqlQuery(kuery),
    ...wildcardQuery(TRANSACTION_NAME, searchQuery),
    ...getSelectionDocumentFilters({ start, end }, selection),
    ...(durationRange && isEvents
      ? [{ range: { [TRANSACTION_DURATION]: { gte: durationRange.from, lt: durationRange.to } } }]
      : []),
  ];
  const estimatePoints =
    durationRange && estimates
      ? await getSelectionEstimatePoints({ apmEventClient, apm, filter, durationRange })
      : undefined;
  if (estimates && !estimatePoints) return EMPTY_RESPONSE;
  const hdr = estimatePoints ? await getHdrOption({ apmEventClient, field }) : {};

  const response = await apmEventClient.search('get_service_transaction_groups', {
    apm,
    track_total_hits: false,
    size: 0,
    query: { bool: { filter } },
    aggs: {
      total_duration: { sum: { field } },
      transaction_overflow_count: {
        sum: {
          field: TRANSACTION_OVERFLOW_COUNT,
        },
      },
      transaction_groups: {
        terms: {
          field: TRANSACTION_NAME,
          size: MAX_NUMBER_OF_TX_GROUPS,
          order: { _count: 'desc' },
        },
        aggs: {
          transaction_group_total_duration: {
            sum: { field },
          },
          ...getLatencyAggregation(latencyAggregationType, field),
          ...getOutcomeAggregation(documentType),
          ...(durationRange && estimatePoints
            ? {
                ...getSelectionHistogramAggregations({ field, durationRange, estimatePoints, hdr }),
                failed: {
                  filter: { term: { [EVENT_OUTCOME]: EventOutcome.failure } },
                  aggs: {
                    in_selection: {
                      range: { field, ranges: [{ key: SELECTED_RANGE_KEY, ...durationRange }] },
                    },
                  },
                },
              }
            : {}),
        },
      },
    },
  });

  const window = getSelectionWindow({ start, end }, selection);
  const groups = (response.aggregations?.transaction_groups.buckets ?? []).flatMap((bucket) => {
    const total = bucket.doc_count;
    const exact = {
      name: bucket.key as string,
      count: total,
      latency: getLatencyValue({ latencyAggregationType, aggregation: bucket.latency }),
      errorRate: calculateFailedTransactionRate(bucket),
      sum: bucket.transaction_group_total_duration.value || 0,
      isEstimated: false,
    };
    if (!estimatePoints) return [exact];
    const count = countInRange(bucket.in_selection, SELECTED_RANGE_KEY) ?? 0;
    // A group of the window with no transaction inside the selection is not of the selection.
    if (count === 0) return [];
    // Every transaction of the group is inside the selection: its statistics are those of the group.
    if (count >= total) return [exact];
    const ranks = (bucket.duration_ranks?.values ?? []).map(({ value }) => value);
    const population = {
      selected: count,
      total: countInRange(bucket.in_selection, ALL_RANGE_KEY) ?? total,
    };
    const mean = estimateSelectedMeanDuration(estimatePoints, ranks, population) ?? null;
    const latency =
      latencyAggregationType === LatencyAggregationType.avg
        ? mean
        : (estimateSelectedPercentile(
            estimatePoints,
            ranks,
            latencyAggregationType === LatencyAggregationType.p95 ? 95 : 99
          ) ?? null);
    const failed = countInRange(bucket.failed?.in_selection, SELECTED_RANGE_KEY) ?? 0;
    return [
      {
        name: bucket.key as string,
        count,
        latency,
        errorRate: failed / count,
        sum: mean === null ? 0 : mean * count,
        isEstimated: true,
      },
    ];
  });

  // The impact is relative to every group of the selection, which the query's own total
  // cannot tell apart from the rest of the window.
  const totalDuration = estimatePoints
    ? groups.reduce((sum, group) => sum + group.sum, 0)
    : response.aggregations?.total_duration.value;

  const transactionGroups = groups.map(({ name, count, latency, errorRate, sum }) => ({
    name,
    transactionType,
    latency,
    throughput: calculateThroughputWithRange({
      start: window.start,
      end: window.end,
      value: count,
    }),
    errorRate,
    impact: totalDuration ? (sum * 100) / totalDuration : 0,
    alertsCount: 0,
  }));

  return {
    transactionGroups,
    maxCountExceeded: (response.aggregations?.transaction_groups.sum_other_doc_count ?? 0) > 0,
    transactionOverflowCount: response.aggregations?.transaction_overflow_count.value ?? 0,
    hasActiveAlerts: false,
    ...(groups.some(({ isEstimated }) => isEstimated) ? { isLatencyEstimated: true } : {}),
  };
}
