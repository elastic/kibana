/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { withSpan } from '@kbn/apm-utils';
import type { ElasticsearchClient } from '@kbn/core/server';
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
import { canReadSummaries, summariesFiltersQuery } from './summary_filters';
import { toOverview } from './to_overview';

interface GetOtelOverviewParams extends Omit<
  OverviewSearchParams,
  'withWebVitals' | 'eventRanges' | 'onlyPageOptions'
> {
  esClient: ElasticsearchClient;
  /** Cancels the searches, e.g. when the HTTP request is aborted. */
  signal?: AbortSignal;
  /** How far the session summaries reach (`getSummariesReach`); `null` reads the events. */
  summaries: SummariesReach | null;
}

const searchOtelOverview = async (
  params: GetOtelOverviewParams
): Promise<ApplicationOverviewResponse> => {
  const { esClient, signal, summaries, ...searchParams } = params;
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
  const webVitals = useSummaries
    ? await getSessionsWebVitals(esClient, searchParams, signal)
    : undefined;
  // A picker excludes its own filter, so it can still have options when the selection has no data.
  const [sessions, pickers] =
    wideBuckets && useSummaries && reach
      ? await Promise.all([
          webVitals ? getSessionsTrend(esClient, searchParams, reach.until, signal) : undefined,
          getSessionPickers({ client: esClient }, searchParams, true, signal),
        ])
      : [];
  const { aggregations: logs } = await esClient.search<never, OverviewLogsAggregations>(
    logsSearch({
      ...searchParams,
      withWebVitals: !webVitals,
      eventRanges: sessions?.eventRanges,
      onlyPageOptions: Boolean(pickers),
    }),
    { signal }
  );

  const eventOptions = toFilterOptions(logs);
  return {
    ...(sessions ? { summariesQuery: summariesFiltersQuery(searchParams) } : {}),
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
      sessions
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
