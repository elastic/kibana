/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApplicationUsageResponse } from '../../../../common/types/usage';
import { sortEnvironments } from '../../../lib/helpers/environment';
import { pickerEnvironments } from '../../../lib/otel/environments';
import { summariesCoverPeriod } from '../../../services/sessions/summaries_cover';
import type { SummariesReach } from '../../../services/sessions/summaries_reach';
import type { ApplicationSearch } from '../../application_tab_route';
import { canReadSummaries, summariesFiltersQuery } from '../../overview/otel/summary_filters';
import { USAGE_SEARCH_SPAN_NAME } from '../constants';
import { usageSearch, type UsageSearchOptions } from './search_request';
import { getSessionsBreakdowns } from './sessions_breakdowns';
import { toUsage } from './to_usage';

type GetOtelUsageParams = ApplicationSearch &
  Omit<UsageSearchOptions, 'withBreakdowns'> & {
    /** How far the session summaries reach (`getSummariesReach`); `null` reads the events. */
    summaries: SummariesReach | null;
  };

/**
 * The Overview's breakdowns and segments from the session summaries, which are cheap to read, or
 * `undefined` where they can't answer, don't cover the range (`summariesCoverPeriod`), or the
 * request has a filter or a KQL query that reads single events. The other pages read no segments,
 * and keep the events.
 */
const getSummariesBreakdowns = ({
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
  withSegments && canReadSummaries(filters, kuery) && summariesCoverPeriod(start, end, summaries)
    ? getSessionsBreakdowns(esClient, { serviceName, start, end, environment, filters, indices })
    : undefined;

/**
 * What users load and do in one EDOT Browser application, for the Overview's panels and the
 * frustration page, with its environments for the picker. The segments (countries and the vitals
 * of each breakdown row) are the Overview's alone: `withSegments`.
 */
export const getOtelUsage = async (
  params: GetOtelUsageParams
): Promise<ApplicationUsageResponse> => {
  const { esClient, summaries, ...searchParams } = params;
  // First, so that the events search leaves out the breakdowns the summaries give.
  const fromSummaries = await getSummariesBreakdowns(params);
  const { aggregations } = await esClient.search(
    USAGE_SEARCH_SPAN_NAME,
    usageSearch({ ...searchParams, withBreakdowns: !fromSummaries })
  );
  return {
    serviceName: searchParams.serviceName,
    ...toUsage(aggregations),
    ...fromSummaries,
    summariesQuery: fromSummaries ? summariesFiltersQuery(searchParams) : null,
    environments: sortEnvironments(pickerEnvironments(aggregations)),
  };
};
