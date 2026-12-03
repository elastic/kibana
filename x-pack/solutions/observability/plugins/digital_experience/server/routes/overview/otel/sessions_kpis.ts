/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { isResponseError } from '@kbn/es-errors';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { OverviewFilters, OverviewPercentile } from '../../../../common/overview_filters';
import { SESSIONS_INDEX_PATTERN } from '../../../../common/sessions';
import {
  getPercentile,
  percentileOf,
  sumOf,
  type PercentilesAggregation,
} from '../../../lib/helpers/aggregations';
import {
  crossingEdgesFilter,
  withinEdgeShare,
  type EdgeCount,
} from '../../../services/sessions/summaries_cover';
import { sessionScopeFilters } from '../../sessions/list_sessions';
import { OVERVIEW_SESSIONS_KPIS_SPAN_NAME } from '../constants';
import type { OverviewKpiCountsRow, OverviewKpisRow } from './kpis_query';
import { summaryFilterClauses } from './summary_filters';

export interface SessionsKpisParams {
  serviceName: string;
  start: number;
  end: number;
  environment?: string;
  /** Only the filters the summaries have too (`canReadSummaries`) narrow the sessions. */
  filters?: OverviewFilters;
  /** The percentile of the load time. */
  percentile: OverviewPercentile;
}

const LOAD_TIME_HISTOGRAM = 'load_time.histogram';
const SAMPLING_RATE = 'session.sampling_rate';

/**
 * The most sampling rates the counts are split by. A rate is EDOT Browser configuration, so an
 * application has a few, one per release that changed it at most.
 */
const MAX_SAMPLING_RATES = 100;

/** The counts the bound applies to, by their summary field. */
const BOUNDED_COUNTS = {
  pageLoads: 'page_load_count',
  jsErrors: 'js_error_count',
  httpRequests: 'http_request_count',
  failedHttpRequests: 'http_failed_request_count',
  loadTimeSamples: 'load_time.count',
  timedHttpRequests: 'http_request_duration.count',
} as const;

type BoundedCount = keyof typeof BOUNDED_COUNTS;

const atLeastOne = (field: string): estypes.QueryDslQueryContainer => ({
  range: { [field]: { gte: 1 } },
});

/**
 * The KPIs the session summaries hold, of the sessions that overlap the period, as the
 * Applications list reads them: a session counts with all its events, also those outside the
 * period. A session without a JS error or a failed HTTP request has none of the two counts. The
 * counts are per sampling rate, which the caller scales up as the events' (`extrapolatedCount`);
 * the timings are of the recorded sessions as they are.
 */
export const sessionsKpisSearch = ({
  serviceName,
  start,
  end,
  environment,
  filters = {},
  percentile,
}: SessionsKpisParams) => ({
  index: SESSIONS_INDEX_PATTERN,
  size: 0,
  track_total_hits: false,
  // Before sessions are set up there is no index, and no sessions.
  ignore_unavailable: true,
  allow_no_indices: true,
  // A shard that fails fails the search, so a failure is never shown as lower or zero metrics.
  allow_partial_search_results: false,
  query: {
    bool: {
      filter: [
        ...sessionScopeFilters({
          serviceName,
          start: new Date(start).toISOString(),
          end: new Date(end).toISOString(),
          environment,
        }),
        ...summaryFilterClauses(filters),
      ],
    },
  },
  aggs: {
    byRate: {
      terms: { field: SAMPLING_RATE, size: MAX_SAMPLING_RATES },
      aggs: {
        sessionsWithErrors: {
          filter: {
            bool: {
              should: [atLeastOne('js_error_count'), atLeastOne('http_failed_request_count')],
              minimum_should_match: 1,
            },
          },
        },
        pageLoads: sumOf('page_load_count'),
        jsErrors: sumOf('js_error_count'),
        httpRequests: sumOf('http_request_count'),
        failedHttpRequests: sumOf('http_failed_request_count'),
      },
    },
    loadTimeSamples: sumOf('load_time.count'),
    requestDurationMs: sumOf('http_request_duration.sum_ms'),
    timedHttpRequests: sumOf('http_request_duration.count'),
    // The load times of every session as one distribution, which a summary's own p75 can't give.
    loadTime: percentileOf(LOAD_TIME_HISTOGRAM, percentile),
    // What the sessions crossing the period's edges hold, which bounds what the summaries count
    // beyond the events.
    crossingEdges: {
      filter: crossingEdgesFilter(start, end),
      aggs: Object.fromEntries(
        Object.entries(BOUNDED_COUNTS).map(([name, field]) => [name, sumOf(field)])
      ),
    },
  },
});

interface RateBucket {
  /** The sampling rate. */
  key: number;
  /** The sessions recorded at it. */
  doc_count: number;
  sessionsWithErrors: { doc_count: number };
  pageLoads: { value: number | null };
  jsErrors: { value: number | null };
  httpRequests: { value: number | null };
  failedHttpRequests: { value: number | null };
}

interface SessionsKpisAggregations {
  byRate: { buckets: RateBucket[] };
  loadTimeSamples: { value: number | null };
  requestDurationMs: { value: number | null };
  timedHttpRequests: { value: number | null };
  loadTime: PercentilesAggregation;
  crossingEdges: { doc_count: number } & Record<BoundedCount, { value: number | null }>;
}

/**
 * The columns of `OverviewKpisRow` that the summaries have, their counts and the request latency.
 */
export type SessionsKpisRow = Omit<OverviewKpisRow, 'request_duration'> & {
  /** The counts of the sessions of each sampling rate, as the events' `overviewKpiCountsQuery`. */
  counts: OverviewKpiCountsRow[];
  /** The average duration of the HTTP requests that report one, `null` without any. */
  request_latency_ms: number | null;
  /** The sessions and each count, and what the sessions crossing the period's edges hold of them. */
  edge_counts: EdgeCount[];
};

const toRow = (response: estypes.SearchResponse<unknown>): SessionsKpisRow => {
  const aggregations = response.aggregations as unknown as SessionsKpisAggregations | undefined;
  const timedHttpRequests = aggregations?.timedHttpRequests.value ?? 0;
  const buckets = aggregations?.byRate.buckets ?? [];
  const crossing = aggregations?.crossingEdges;
  const totalOf = (name: 'pageLoads' | 'jsErrors' | 'httpRequests' | 'failedHttpRequests') =>
    buckets.reduce((sum, bucket) => sum + (bucket[name].value ?? 0), 0);
  const totals: Record<BoundedCount, number> = {
    pageLoads: totalOf('pageLoads'),
    jsErrors: totalOf('jsErrors'),
    httpRequests: totalOf('httpRequests'),
    failedHttpRequests: totalOf('failedHttpRequests'),
    loadTimeSamples: aggregations?.loadTimeSamples.value ?? 0,
    timedHttpRequests,
  };
  return {
    counts: (aggregations?.byRate.buckets ?? []).map((bucket) => ({
      session_rate: bucket.key,
      sessions: bucket.doc_count,
      sessions_with_errors: bucket.sessionsWithErrors.doc_count,
      page_loads: bucket.pageLoads.value ?? 0,
      js_errors: bucket.jsErrors.value ?? 0,
      http_requests: bucket.httpRequests.value ?? 0,
      failed_http_requests: bucket.failedHttpRequests.value ?? 0,
    })),
    load_time_samples: aggregations?.loadTimeSamples.value ?? 0,
    load_time: aggregations ? getPercentile(aggregations.loadTime) : null,
    request_latency_ms:
      timedHttpRequests > 0
        ? (aggregations?.requestDurationMs.value ?? 0) / timedHttpRequests
        : null,
    edge_counts: [
      {
        total: buckets.reduce((sum, bucket) => sum + bucket.doc_count, 0),
        crossing: crossing?.doc_count ?? 0,
      },
      ...(Object.keys(BOUNDED_COUNTS) as BoundedCount[]).map((name) => ({
        total: totals[name],
        crossing: crossing?.[name].value ?? 0,
      })),
    ],
  };
};

/**
 * The KPIs of both periods from the session summaries, or `undefined` when they can't answer: the
 * user can't read them, neither period has a session, as when sessions are not enabled (yet), or
 * the sessions crossing either period's edges hold too much of a count (`withinEdgeShare`), and the
 * events have to.
 */
export const getSessionsKpis = async (
  esClient: TracedElasticsearchClient,
  params: SessionsKpisParams,
  previousPeriod: Pick<SessionsKpisParams, 'start' | 'end'>
): Promise<{ current: SessionsKpisRow; previous: SessionsKpisRow } | undefined> => {
  try {
    const [current, previous] = await Promise.all(
      [params, { ...params, ...previousPeriod }].map(async (period) =>
        toRow(await esClient.search(OVERVIEW_SESSIONS_KPIS_SPAN_NAME, sessionsKpisSearch(period)))
      )
    );
    // A rate has a bucket only with sessions.
    const hasSessions = current.counts.length > 0 || previous.counts.length > 0;
    return hasSessions &&
      [current, previous].every(({ edge_counts: edges }) => withinEdgeShare(edges))
      ? { current, previous }
      : undefined;
  } catch (error) {
    // The KPI route asks for the Overview's privileges, not the read of the summaries.
    if (isResponseError(error) && error.statusCode === 403) {
      return undefined;
    }
    throw error;
  }
};
