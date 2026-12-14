/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { withSpan } from '@kbn/apm-utils';
import type { ElasticsearchClient } from '@kbn/core/server';
import { DEFAULT_OVERVIEW_PERCENTILE } from '../../../../common/overview_filters';
import type { ApplicationOverviewResponse } from '../../../../common/types/overview';
import { sortEnvironments } from '../../../lib/helpers/environment';
import { pickerEnvironments } from '../../../lib/otel/environments';
import { toFilterOptions } from '../../../lib/otel/overview_filters';
import { summariesCoverPeriod } from '../../../services/sessions/summaries_cover';
import type { SummariesReach } from '../../../services/sessions/summaries_reach';
import { OVERVIEW_SEARCH_SPAN_NAME } from '../constants';
import type { OverviewSearchParams } from './search_requests';
import { logsSearch } from './search_requests';
import type { OverviewLogsAggregations } from './search_responses';
import { getSessionsWebVitals } from './sessions_web_vitals';
import { canReadSummaries } from './summary_filters';
import { toOverview } from './to_overview';

interface GetOtelOverviewParams extends Omit<OverviewSearchParams, 'withWebVitals'> {
  esClient: ElasticsearchClient;
  /** Cancels the searches, e.g. when the HTTP request is aborted. */
  signal?: AbortSignal;
  /** How far the session summaries reach (`getSummariesReach`); `null` reads the events. */
  summaries: SummariesReach | null;
}

/**
 * The web vitals from the session summaries, which are cheap to read, or `undefined` where they
 * can't answer, don't cover the range (`summariesCoverPeriod`), or the request has a filter or a
 * KQL query that reads single events.
 */
const getSummariesWebVitals = ({
  esClient,
  signal,
  summaries,
  serviceName,
  start,
  end,
  environment,
  filters = {},
  kuery,
  indices,
}: GetOtelOverviewParams) =>
  canReadSummaries(filters, kuery) && summariesCoverPeriod(start, end, summaries)
    ? getSessionsWebVitals(
        esClient,
        { serviceName, start, end, environment, filters, indices },
        signal
      )
    : undefined;

const searchOtelOverview = async (
  params: GetOtelOverviewParams
): Promise<ApplicationOverviewResponse> => {
  const { esClient, signal, summaries, ...searchParams } = params;
  // First, so that the logs leave out the vitals the summaries give.
  const webVitals = await getSummariesWebVitals(params);
  const logsResponse = await esClient.search(
    logsSearch({ ...searchParams, withWebVitals: !webVitals }),
    { signal }
  );
  const logs = logsResponse.aggregations as unknown as OverviewLogsAggregations | undefined;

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
      webVitals
    ),
    environments: sortEnvironments(pickerEnvironments(logs)),
    filters: toFilterOptions(logs),
  };
};

/** The Overview of one EDOT Browser application (`telemetry.sdk.language: webjs`). */
export const getOtelOverview = (
  params: GetOtelOverviewParams
): Promise<ApplicationOverviewResponse> =>
  // Traced like the Applications list searches.
  withSpan(OVERVIEW_SEARCH_SPAN_NAME, () => searchOtelOverview(params));
