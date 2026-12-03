/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { termQuery } from '@kbn/es-query';
import { TELEMETRY_SDK_LANGUAGE } from '@kbn/apm-types';
import { getPreviousPeriod, toComparedValue } from '../../../../common/mobile/kpis';
import { BROWSER_SDK_LANGUAGE } from '../../../../common/otel_data';
import {
  DEFAULT_OVERVIEW_PERCENTILE,
  type OverviewPercentile,
} from '../../../../common/overview_filters';
import type { ApplicationOverviewKpisResponse } from '../../../../common/types/overview';
import { runEsql, timeFilter } from '../../../lib/esql';
import { serviceDocuments } from '../../../lib/otel/queries';
import type { ApplicationSearch } from '../../application_tab_route';
import { extrapolatedCount } from '../../../../common/session_sampling';
import { overviewDiscoverQueries } from './discover_queries';
import {
  overviewKpiCountsQuery,
  overviewKpisQuery,
  type OverviewKpiCountsRow,
  type OverviewKpisRow,
} from './kpis_query';

const NANOSECONDS_PER_MILLISECOND = 1_000_000;

/** A ratio, `null` without anything to divide by. */
const ratioOf = (count: number, total: number): number | null => (total > 0 ? count / total : null);

/**
 * The share of the sessions without an error. Both counts are `COUNT_DISTINCT` estimates, so above
 * a few thousand sessions the sessions with errors can come out higher than all of them: kept
 * within 0 and 1 rather than shown as a negative share.
 */
const errorFreeShareOf = (sessions: number, sessionsWithErrors: number): number =>
  1 - Math.min(sessionsWithErrors, sessions) / sessions;

/**
 * The KPIs of one period: the row of the load time and the latency, and the counts per session
 * rate, which are extrapolated to all sessions. A missing row or column has no data.
 */
const toKpis = (row: OverviewKpisRow | undefined, countRows: readonly OverviewKpiCountsRow[]) => {
  const sessions = extrapolatedCount(countRows, (countRow) => countRow.sessions);
  const sessionsWithErrors = extrapolatedCount(
    countRows,
    (countRow) => countRow.sessions_with_errors
  );
  const httpRequests = extrapolatedCount(countRows, (countRow) => countRow.http_requests);
  const failedHttpRequests = extrapolatedCount(
    countRows,
    (countRow) => countRow.failed_http_requests
  );
  const requestDuration = row?.request_duration ?? null;
  return {
    sessions,
    sessionsWithErrors,
    errorFreeSessions: sessions > 0 ? errorFreeShareOf(sessions, sessionsWithErrors) : null,
    pageLoads: extrapolatedCount(countRows, (countRow) => countRow.page_loads),
    loadTime: row?.load_time ?? null,
    loadTimeSamples: row?.load_time_samples ?? 0,
    jsErrors: extrapolatedCount(countRows, (countRow) => countRow.js_errors),
    httpRequests,
    failedHttpRequests,
    failedHttpRatio: ratioOf(failedHttpRequests, httpRequests),
    requestLatency: requestDuration === null ? null : requestDuration / NANOSECONDS_PER_MILLISECOND,
  };
};

/** One period's documents of the application, as the KPI query's `filter`. */
const periodFilter = (
  {
    serviceName,
    environment,
    kuery,
  }: Pick<ApplicationSearch, 'serviceName' | 'environment' | 'kuery'>,
  start: number,
  end: number
): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [
      timeFilter(start, end, environment),
      // Browser SDKs only: the OTel indices also hold backend services.
      ...termQuery(TELEMETRY_SDK_LANGUAGE, BROWSER_SDK_LANGUAGE),
      ...serviceDocuments(serviceName),
      ...(kuery ? [kuery] : []),
    ],
  },
});

/** The KPIs of one period, `start` included and `end` not. */
export type PeriodKpis = ReturnType<typeof toKpis>;

/**
 * The KPIs of one EDOT Browser application over `start`-`end` alone, e.g. a baseline that spans
 * several periods.
 */
export const getOtelPeriodKpis = async ({
  esClient,
  start,
  end,
  filters = {},
  percentile = DEFAULT_OVERVIEW_PERCENTILE,
  operationName,
  ...application
}: ApplicationSearch & {
  percentile?: OverviewPercentile;
  /** Names the search's span. */
  operationName: string;
}): Promise<PeriodKpis> => {
  const filter = periodFilter(application, start, end);
  const [[row], countRows] = await Promise.all([
    runEsql<OverviewKpisRow>(
      esClient,
      operationName,
      overviewKpisQuery(filters, percentile),
      filter
    ),
    runEsql<OverviewKpiCountsRow>(
      esClient,
      `${operationName}_counts`,
      overviewKpiCountsQuery(filters),
      filter
    ),
  ]);
  return toKpis(row, countRows);
};

/**
 * The KPI row of one EDOT Browser application's Overview: each KPI over the time range against
 * the period of equal length before, with the same filters.
 */
export const getOtelOverviewKpis = async ({
  esClient,
  start,
  end,
  filters = {},
  percentile = DEFAULT_OVERVIEW_PERCENTILE,
  kueryText,
  ...application
}: ApplicationSearch & {
  percentile?: OverviewPercentile;
  /** The KQL query as typed, which Discover runs; `application.kuery` is its translation. */
  kueryText?: string;
}): Promise<ApplicationOverviewKpisResponse> => {
  const previousPeriod = getPreviousPeriod(start, end);
  const query = overviewKpisQuery(filters, percentile);
  const countsQuery = overviewKpiCountsQuery(filters);
  const currentFilter = periodFilter(application, start, end);
  const previousFilter = periodFilter(application, previousPeriod.start, previousPeriod.end);
  const [[currentRow], [previousRow], currentCounts, previousCounts] = await Promise.all([
    runEsql<OverviewKpisRow>(esClient, 'get_overview_kpis', query, currentFilter),
    runEsql<OverviewKpisRow>(esClient, 'get_overview_kpis_previous', query, previousFilter),
    runEsql<OverviewKpiCountsRow>(esClient, 'get_overview_kpi_counts', countsQuery, currentFilter),
    runEsql<OverviewKpiCountsRow>(
      esClient,
      'get_overview_kpi_counts_previous',
      countsQuery,
      previousFilter
    ),
  ]);
  const current = toKpis(currentRow, currentCounts);
  const previous = toKpis(previousRow, previousCounts);

  return {
    percentile,
    discover: overviewDiscoverQueries({
      serviceName: application.serviceName,
      environment: application.environment,
      filters,
      kuery: kueryText,
    }),
    sessions: toComparedValue(current.sessions, previous.sessions),
    errorFreeSessions: toComparedValue(current.errorFreeSessions, previous.errorFreeSessions),
    pageLoads: toComparedValue(current.pageLoads, previous.pageLoads),
    loadTime: toComparedValue(current.loadTime, previous.loadTime),
    jsErrors: toComparedValue(current.jsErrors, previous.jsErrors),
    failedHttpRequests: toComparedValue(current.failedHttpRatio, previous.failedHttpRatio),
    requestLatency: toComparedValue(current.requestLatency, previous.requestLatency),
    counts: {
      sessionsWithErrors: current.sessionsWithErrors,
      loadTimeSamples: current.loadTimeSamples,
      httpRequests: current.httpRequests,
      failedHttpRequests: current.failedHttpRequests,
    },
  };
};
