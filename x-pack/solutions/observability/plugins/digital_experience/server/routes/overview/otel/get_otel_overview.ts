/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { withSpan } from '@kbn/apm-utils';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { ApdexThreshold } from '../../../../common/apdex';
import { supportsSessionTrends } from '../../../../common/histogram';
import { DEFAULT_OVERVIEW_PERCENTILE } from '../../../../common/overview_filters';
import type { ApplicationOverviewResponse } from '../../../../common/types/overview';
import { sortEnvironments } from '../../../lib/helpers/environment';
import { pickerEnvironments } from '../../../lib/otel/environments';
import { toFilterOptions } from '../../../lib/otel/overview_filters';
import {
  retainedSummaries,
  summariesCoverPeriod,
} from '../../../services/sessions/summaries_cover';
import type { SummariesReach } from '../../../services/sessions/summaries_reach';
import { OVERVIEW_SEARCH_SPAN_NAME } from '../constants';
import type { OverviewSearchParams } from './search_requests';
import { logsSearch } from './search_requests';
import type { OverviewLogsAggregations } from './search_responses';
import { getSessionPickers } from './session_pickers';
import { getSessionsTrend } from './sessions_trend';
import { getSessionsWebVitals } from './sessions_web_vitals';
import { canReadSummaries } from './summary_filters';
import { toOverview } from './to_overview';

interface GetOtelOverviewParams extends Omit<
  OverviewSearchParams,
  'withWebVitals' | 'eventRanges' | 'onlyPageOptions' | 'apdexThresholdMs'
> {
  esClient: ElasticsearchClient;
  /** The application's Apdex target T, read on this request. */
  apdexThreshold: ApdexThreshold;
  /** Cancels the searches, e.g. when the HTTP request is aborted. */
  signal?: AbortSignal;
  /** How far the session summaries reach (`getSummariesReach`); `null` reads the events. */
  summaries: SummariesReach | null;
  /** How far this cluster's summaries reach for the Session Apdex, `summaries` by default. */
  scoredSummaries?: SummariesReach | null;
}

const searchOtelOverview = async (
  params: GetOtelOverviewParams
): Promise<ApplicationOverviewResponse> => {
  const {
    esClient,
    signal,
    summaries,
    scoredSummaries = summaries,
    apdexThreshold,
    ...rest
  } = params;
  const searchParams = { ...rest, apdexThresholdMs: apdexThreshold.thresholdMs };
  const {
    start,
    end,
    filters,
    kuery,
    histogram: { interval },
  } = searchParams;
  const wideBuckets = supportsSessionTrends(interval);
  const reach = wideBuckets ? retainedSummaries(summaries) : summaries;
  const useSummaries =
    canReadSummaries(filters ?? {}, kuery) && summariesCoverPeriod(start, end, reach);
  const [webVitals, trend, pickers] = useSummaries
    ? await Promise.all([
        getSessionsWebVitals(esClient, searchParams, signal),
        wideBuckets && reach
          ? getSessionsTrend(esClient, searchParams, reach.until, signal)
          : undefined,
        wideBuckets
          ? getSessionPickers({ client: esClient }, searchParams, true, signal)
          : undefined,
      ])
    : [];
  // A picker excludes its own filter, so it can still have options when the selection has no data.
  // The page loads follow the vitals to the events; the Session Apdex stays with the summaries.
  const sessions = webVitals ? trend : undefined;
  // Without the summaries for the other metrics, e.g. with remote clusters searched, the Session
  // Apdex still reads this cluster's reach, as the KPI row does.
  const scoredReach = retainedSummaries(scoredSummaries);
  const scoredTrend =
    !useSummaries &&
    wideBuckets &&
    scoredReach &&
    canReadSummaries(filters ?? {}, kuery) &&
    summariesCoverPeriod(start, end, scoredReach)
      ? getSessionsTrend(esClient, searchParams, scoredReach.until, signal)
      : trend;
  const [{ aggregations: logs }, scoredSessions] = await Promise.all([
    esClient.search<never, OverviewLogsAggregations>(
      logsSearch({
        ...searchParams,
        withWebVitals: !webVitals,
        eventRanges: sessions?.eventRanges,
        onlyPageOptions: Boolean(pickers),
      }),
      { signal }
    ),
    scoredTrend,
  ]);

  const eventOptions = toFilterOptions(logs);
  return {
    overview: toOverview(
      searchParams.serviceName,
      searchParams.percentile ?? DEFAULT_OVERVIEW_PERCENTILE,
      {
        interval: searchParams.histogram.interval,
        start: searchParams.start,
        end: searchParams.end,
      },
      logs,
      webVitals,
      sessions,
      apdexThreshold,
      scoredSessions
    ),
    environments: pickers?.environments ?? sortEnvironments(pickerEnvironments(logs)),
    filters: pickers ? { ...pickers.filters, pageUrl: eventOptions.pageUrl } : eventOptions,
  };
};

/** The Overview of one EDOT Browser application (`telemetry.sdk.language: webjs`). */
export const getOtelOverview = (
  params: GetOtelOverviewParams
): Promise<ApplicationOverviewResponse> =>
  // Traced like the Applications list searches.
  withSpan(OVERVIEW_SEARCH_SPAN_NAME, () => searchOtelOverview(params));
