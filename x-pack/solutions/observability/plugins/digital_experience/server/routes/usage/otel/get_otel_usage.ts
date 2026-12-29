/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApdexThreshold } from '../../../../common/apdex';
import type { ApplicationUsageResponse } from '../../../../common/types/usage';
import { sortEnvironments } from '../../../lib/helpers/environment';
import { pickerEnvironments } from '../../../lib/otel/environments';
import {
  retainedSummaries,
  summariesCoverPeriod,
} from '../../../services/sessions/summaries_cover';
import type { SummariesReach } from '../../../services/sessions/summaries_reach';
import type { ApplicationSearch } from '../../application_tab_route';
import { canReadSummaries, summariesFiltersQuery } from '../../overview/otel/summary_filters';
import { USAGE_SEARCH_SPAN_NAME } from '../constants';
import { usageSearch, type UsageSearchOptions } from './search_request';
import { getSessionsUsage } from './sessions_breakdowns';
import { toUsage } from './to_usage';

type GetOtelUsageParams = ApplicationSearch &
  Omit<UsageSearchOptions, 'withBreakdowns' | 'apdexThresholdMs'> & {
    /** How far the session summaries reach (`getSummariesReach`); `null` reads the events. */
    summaries: SummariesReach | null;
    /** The application's saved Apdex target T (`getApdexThreshold`). */
    apdexThreshold: ApdexThreshold;
  };

/** Only the Overview requests segments and session totals; the other pages read events. */
const getEligibleSessionUsage = ({
  esClient,
  summaries,
  withSegments,
  serviceName,
  start,
  end,
  environment,
  filters = {},
  kuery,
  indices,
}: GetOtelUsageParams) =>
  withSegments &&
  canReadSummaries(filters, kuery) &&
  summariesCoverPeriod(start, end, retainedSummaries(summaries))
    ? getSessionsUsage(esClient, { serviceName, start, end, environment, filters, indices })
    : undefined;

/**
 * What users load and do in one EDOT Browser application, for the Overview's panels and the
 * frustration page, with its environments for the picker. The segments (countries and the vitals
 * of each breakdown row) are the Overview's alone: `withSegments`.
 */
export const getOtelUsage = async (
  params: GetOtelUsageParams
): Promise<ApplicationUsageResponse> => {
  const { esClient, summaries, apdexThreshold, ...searchParams } = params;
  // First, so that the events search leaves out the breakdowns the summaries give.
  const { segments, sessionTotals } = (await getEligibleSessionUsage(params)) ?? {};
  const { aggregations } = await esClient.search(
    USAGE_SEARCH_SPAN_NAME,
    usageSearch({
      ...searchParams,
      withBreakdowns: !segments,
      apdexThresholdMs: apdexThreshold.thresholdMs,
    })
  );
  return {
    serviceName: searchParams.serviceName,
    apdexThreshold,
    ...toUsage(aggregations),
    ...segments,
    sessionTotals,
    summariesQuery: segments ? summariesFiltersQuery(searchParams) : null,
    environments: sortEnvironments(pickerEnvironments(aggregations)),
  };
};
