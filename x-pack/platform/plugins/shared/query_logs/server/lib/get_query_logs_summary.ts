/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { QueryLogsSummary, SummaryRequest } from '../../common/types';
import { QUERY_LOGS_INDEX, QUERY_LOGS_OPAQUE_ID, QUERY_LOGS_SELF_SEARCH } from '../constants';
import {
  BACKGROUND_FILTER,
  CLUSTER_UUID_FIELD,
  DURATION_FIELD,
  PROBLEM_FILTER,
  PROBLEM_FILTERS,
  RANGES,
  SLOW_FILTER,
} from '../../common/query_filters';

const CLUSTER_PAGE_SIZE = 500;
const latency = { percentiles: { field: DURATION_FIELD, percents: [50, 95] } };
const problems = { filter: PROBLEM_FILTER };

type ClusterKey = Record<'uuid', string>;

interface ClusterPage {
  after_key?: ClusterKey;
  buckets: Array<{ key: ClusterKey; names: { buckets: Array<{ key: string }> } }>;
}

interface Latency {
  values: { '50.0': number | null; '95.0': number | null };
}

interface ProblemCounts {
  doc_count: number;
  problems: { doc_count: number };
}

interface PerformanceMetrics extends ProblemCounts {
  failed: { doc_count: number };
  timedOut: { doc_count: number };
  partial: { doc_count: number };
  slow: { doc_count: number };
  latency: Latency;
  timeline: { buckets: Array<ProblemCounts & { key: number; latency: Latency }> };
}

const getLatency = (latencyResult: Latency) => ({
  median: latencyResult.values['50.0'] ?? null,
  p95: latencyResult.values['95.0'] ?? null,
});

const buildMetricsAggregation = (
  from: number,
  to: number,
  intervalMs: number,
  { clusterUuid, includeBackground }: SummaryRequest
) => {
  const offset = from % intervalMs;
  const cluster = clusterUuid ? { term: { [CLUSTER_UUID_FIELD]: clusterUuid } } : { match_all: {} };
  const metrics = {
    filter: includeBackground
      ? cluster
      : { bool: { filter: [cluster], must_not: [BACKGROUND_FILTER] } },
    aggs: {
      latency,
      problems,
      failed: { filter: PROBLEM_FILTERS.failed },
      timedOut: { filter: PROBLEM_FILTERS.timedOut },
      partial: { filter: PROBLEM_FILTERS.partial },
      slow: { filter: SLOW_FILTER },
      timeline: {
        date_histogram: {
          field: '@timestamp',
          fixed_interval: `${intervalMs}ms`,
          offset: `${offset}ms`,
          min_doc_count: 0,
          // Elasticsearch rounds extended bounds before adding the histogram offset.
          extended_bounds: { min: from - offset, max: to - offset - intervalMs },
        },
        aggs: { latency, problems },
      },
    },
  };
  return {
    metrics,
    ...(!includeBackground && {
      hidden: {
        filter: { bool: { filter: [cluster, BACKGROUND_FILTER] } },
        aggs: { problems },
      },
    }),
  };
};

export const getQueryLogsSummary = async (
  esClient: ElasticsearchClient,
  request: SummaryRequest,
  signal: AbortSignal
): Promise<QueryLogsSummary> => {
  const { range, to, includeBackground } = request;
  const { duration, intervalMs } = RANGES[range];
  const from = to - duration;
  const metrics = buildMetricsAggregation(from, to, intervalMs, request);
  const clusters: QueryLogsSummary['clusters'] = [];
  let after: ClusterKey | undefined;
  let performanceMetrics: PerformanceMetrics | undefined;
  let hidden: ProblemCounts | undefined;
  do {
    signal.throwIfAborted();
    const result = await esClient.search<
      never,
      { clusters: ClusterPage; metrics?: PerformanceMetrics; hidden?: ProblemCounts }
    >(
      {
        index: QUERY_LOGS_INDEX,
        size: 0,
        track_total_hits: false,
        allow_partial_search_results: false,
        query: {
          bool: {
            filter: [{ range: { '@timestamp': { gte: from, lt: to } } }],
            must_not: [QUERY_LOGS_SELF_SEARCH],
          },
        },
        aggs: {
          clusters: {
            composite: {
              size: CLUSTER_PAGE_SIZE,
              sources: [{ uuid: { terms: { field: CLUSTER_UUID_FIELD } } }],
              ...(after && { after }),
            },
            aggs: { names: { terms: { field: 'elasticsearch.cluster.name', size: 1 } } },
          },
          // Only the first page needs the selected cluster's metrics.
          ...(!after && metrics),
        },
      },
      { signal, opaqueId: QUERY_LOGS_OPAQUE_ID }
    );
    if (
      result.timed_out ||
      result._shards.failed ||
      result.terminated_early ||
      !result.aggregations
    ) {
      throw new Error('Incomplete query logs search');
    }
    const { clusters: page } = result.aggregations;
    if (!after) {
      performanceMetrics = result.aggregations.metrics;
      hidden = result.aggregations.hidden;
    }
    if (
      page.buckets.length === CLUSTER_PAGE_SIZE &&
      (!page.after_key || page.after_key.uuid === after?.uuid)
    ) {
      throw new Error('Incomplete query logs cluster page');
    }
    for (const { key, names } of page.buckets) {
      const name = names.buckets[0]?.key;
      clusters.push({ uuid: key.uuid, ...(name && { name }) });
    }
    after = page.buckets.length === CLUSTER_PAGE_SIZE ? page.after_key : undefined;
  } while (after);

  if (
    !performanceMetrics ||
    (!includeBackground && !hidden) ||
    performanceMetrics.timeline.buckets.length !== duration / intervalMs
  ) {
    throw new Error('Incomplete query logs metrics');
  }
  return {
    from,
    to,
    intervalMs,
    clusters,
    total: performanceMetrics.doc_count,
    problems: performanceMetrics.problems.doc_count,
    failed: performanceMetrics.failed.doc_count,
    timedOut: performanceMetrics.timedOut.doc_count,
    partial: performanceMetrics.partial.doc_count,
    hidden: hidden?.doc_count ?? 0,
    hiddenProblems: hidden?.problems.doc_count ?? 0,
    slow: performanceMetrics.slow.doc_count,
    ...getLatency(performanceMetrics.latency),
    buckets: performanceMetrics.timeline.buckets.map(
      ({ key, doc_count: count, problems: bucketProblems, latency: bucketLatency }) => ({
        timestamp: key,
        count,
        problems: bucketProblems.doc_count,
        ...getLatency(bucketLatency),
      })
    ),
  };
};
