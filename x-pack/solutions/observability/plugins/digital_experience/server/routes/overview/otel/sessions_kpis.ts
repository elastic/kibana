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
    // A summary written before it kept the rate is of a session recorded in full. An index
    // created before doesn't map the rate: `value_type` keeps its rate a number, which merges with
    // the other indices' instead of failing the search.
    byRate: {
      terms: { field: SAMPLING_RATE, missing: 1, value_type: 'double', size: MAX_SAMPLING_RATES },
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
    // A `value_count` of a histogram adds up its counts.
    histogramLoadTimes: { value_count: { field: LOAD_TIME_HISTOGRAM } },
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
  histogramLoadTimes: { value: number | null };
}

/**
 * The columns of `OverviewKpisRow` that the summaries have, their counts and the request latency.
 */
export type SessionsKpisRow = Omit<OverviewKpisRow, 'request_duration'> & {
  /** The counts of the sessions of each sampling rate, as the events' `overviewKpiCountsQuery`. */
  counts: OverviewKpiCountsRow[];
  /**
   * The page loads with a load time in the summaries' histograms: none where the summaries
   * predate them, while `load_time_samples` has some.
   */
  histogram_load_times: number;
  /** The HTTP requests that report a duration, which the latency averages over. */
  timed_http_requests: number;
  /** The average duration of those requests, `null` without any. */
  request_latency_ms: number | null;
};

const toRow = (response: estypes.SearchResponse<unknown>): SessionsKpisRow => {
  const aggregations = response.aggregations as unknown as SessionsKpisAggregations | undefined;
  const timedHttpRequests = aggregations?.timedHttpRequests.value ?? 0;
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
    histogram_load_times: aggregations?.histogramLoadTimes.value ?? 0,
    timed_http_requests: timedHttpRequests,
    request_latency_ms:
      timedHttpRequests > 0
        ? (aggregations?.requestDurationMs.value ?? 0) / timedHttpRequests
        : null,
  };
};

/**
 * The KPIs of both periods from the session summaries, or `undefined` when they can't answer: the
 * user can't read them, or neither period has a session, as when sessions are not enabled (yet),
 * and the events have to.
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
    return current.counts.length === 0 && previous.counts.length === 0
      ? undefined
      : { current, previous };
  } catch (error) {
    // The KPI route asks for the Overview's privileges, not the read of the summaries.
    if (isResponseError(error) && error.statusCode === 403) {
      return undefined;
    }
    throw error;
  }
};
