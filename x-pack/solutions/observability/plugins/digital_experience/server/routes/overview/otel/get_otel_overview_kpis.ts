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
import { isWithinSessionsRetention, SESSIONS_LOOKBACK_DAYS } from '../../../../common/sessions';
import {
  DEFAULT_OVERVIEW_PERCENTILE,
  type OverviewFilters,
  type OverviewPercentile,
} from '../../../../common/overview_filters';
import type { ApplicationOverviewKpisResponse } from '../../../../common/types/overview';
import { runEsql, timeFilter } from '../../../lib/esql';
import { serviceDocuments } from '../../../lib/otel/queries';
import type { SummariesReach } from '../../../services/sessions/summaries_reach';
import type { ApplicationSearch } from '../../application_tab_route';
import { extrapolatedCount } from '../../../../common/session_sampling';
import { overviewDiscoverQueries } from './discover_queries';
import {
  overviewKpiCountsQuery,
  overviewKpisQuery,
  overviewTimingsQuery,
  type OverviewKpiCountsRow,
  type OverviewKpisRow,
  type OverviewTimingsRow,
  type TimingsOptions,
  timingsDocuments,
} from './kpis_query';
import { getSessionsKpis, type SessionsKpisRow } from './sessions_kpis';
import { canReadSummaries } from './summary_filters';

const NANOSECONDS_PER_MILLISECOND = 1_000_000;

/**
 * The largest share of the time range, at its end, that the summaries may leave out. They stop a
 * minute or two before now, which a day hides but an hour doesn't, and the events of a range that
 * short are cheap to read.
 */
export const MAX_UNSUMMARIZED_SHARE = 0.01;

/**
 * Whether the summaries can give the KPIs of `start`-`end` and of the period before it. They must
 * be kept for the whole previous period. A range they don't reach the end of, such as one up to
 * now, takes them only when its share they may leave out is at least as long as their lag threshold:
 * then their usual lag never switches a refreshed range between them and the events, which count
 * differently.
 */
export const summariesCover = (
  start: number,
  end: number,
  summaries: SummariesReach | null,
  now: number = Date.now()
): boolean => {
  const previousPeriod = getPreviousPeriod(start, end);
  if (!summaries || !isWithinSessionsRetention(previousPeriod.start, SESSIONS_LOOKBACK_DAYS, now)) {
    return false;
  }
  if (end <= summaries.until) {
    return true;
  }
  const allowance = MAX_UNSUMMARIZED_SHARE * (end - start);
  return allowance >= summaries.lagThresholdMs && end - summaries.until <= allowance;
};

/** A ratio, `null` without anything to divide by. */
const ratioOf = (count: number, total: number): number | null => (total > 0 ? count / total : null);

/**
 * The share of the sessions without an error. Both counts are `COUNT_DISTINCT` estimates, so above
 * a few thousand sessions the sessions with errors can come out higher than all of them: kept
 * within 0 and 1 rather than shown as a negative share.
 */
const errorFreeShareOf = (sessions: number, sessionsWithErrors: number): number =>
  1 - Math.min(sessionsWithErrors, sessions) / sessions;

/** The counts of one period, over every session. */
type KpiCounts = Required<Omit<OverviewKpiCountsRow, 'session_rate'>>;

/** The counts of the events per session rate, extrapolated to all sessions. */
const extrapolatedCounts = (countRows: readonly OverviewKpiCountsRow[]): KpiCounts => {
  const countOf = (column: keyof KpiCounts) =>
    extrapolatedCount(countRows, (countRow) => countRow[column]);
  return {
    sessions: countOf('sessions'),
    sessions_with_errors: countOf('sessions_with_errors'),
    page_loads: countOf('page_loads'),
    js_errors: countOf('js_errors'),
    http_requests: countOf('http_requests'),
    failed_http_requests: countOf('failed_http_requests'),
  };
};

/**
 * The KPIs of one period: the row of the load time and the latency, and the counts. A missing row
 * or column has no data. `request_latency_ms`, from the session summaries, replaces the events'
 * `request_duration` when set.
 */
const toKpis = (
  row: (OverviewKpisRow & { request_latency_ms?: number | null }) | undefined,
  {
    sessions,
    sessions_with_errors: sessionsWithErrors,
    page_loads: pageLoads,
    js_errors: jsErrors,
    http_requests: httpRequests,
    failed_http_requests: failedHttpRequests,
  }: KpiCounts
) => {
  const requestDuration = row?.request_duration ?? null;
  const eventsLatency =
    requestDuration === null ? null : requestDuration / NANOSECONDS_PER_MILLISECOND;
  return {
    sessions,
    sessionsWithErrors,
    errorFreeSessions: sessions > 0 ? errorFreeShareOf(sessions, sessionsWithErrors) : null,
    pageLoads,
    loadTime: row?.load_time ?? null,
    loadTimeSamples: row?.load_time_samples ?? 0,
    jsErrors,
    httpRequests,
    failedHttpRequests,
    failedHttpRatio: ratioOf(failedHttpRequests, httpRequests),
    requestLatency: row?.request_latency_ms !== undefined ? row.request_latency_ms : eventsLatency,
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
  return toKpis(row, extrapolatedCounts(countRows));
};

/**
 * The KPI row of one EDOT Browser application's Overview: each KPI over the time range against
 * the period of equal length before, with the same filters.
 */
interface KpisSearch {
  esClient: ApplicationSearch['esClient'];
  start: number;
  end: number;
  filters: OverviewFilters;
  percentile: OverviewPercentile;
  application: Omit<ApplicationSearch, 'start' | 'end' | 'filters' | 'esClient'>;
  previousPeriod: { start: number; end: number };
  summaries: SummariesReach | null;
}

/** The KPIs of both periods from the events, with the KQL query applied. */
const getEventsKpis = async ({
  esClient,
  start,
  end,
  filters,
  percentile,
  application,
  previousPeriod,
}: KpisSearch) => {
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
  return {
    current: toKpis(currentRow, extrapolatedCounts(currentCounts)),
    previous: toKpis(previousRow, extrapolatedCounts(previousCounts)),
  };
};

/**
 * A summary written before the summaries kept the request durations has requests but none timed;
 * the events then give the latency.
 */
const lacksRequestDurations = ({
  http_requests: requests,
  timed_http_requests: timed,
}: SessionsKpisRow) => (requests ?? 0) > 0 && timed === 0;

/**
 * A summary written before the summaries kept the load times' histogram has load times but none in
 * a histogram; the page loads then give the load time.
 */
const lacksLoadTimeHistograms = ({
  load_time_samples: loadTimes,
  histogram_load_times: inHistograms,
}: SessionsKpisRow) => (loadTimes ?? 0) > 0 && inHistograms === 0;

/** The timings of both periods from the events, or none when the summaries have them all. */
const getEventsTimings = async (
  { esClient, start, end, filters, percentile, application, previousPeriod }: KpisSearch,
  options: TimingsOptions
): Promise<Array<OverviewTimingsRow | undefined>> => {
  if (!options.withLoadTime && !options.withLatency) {
    return [undefined, undefined];
  }
  const query = overviewTimingsQuery(filters, percentile, options);
  const timingsFilter = (periodStart: number, periodEnd: number) => ({
    bool: {
      filter: [periodFilter(application, periodStart, periodEnd), timingsDocuments(options)],
    },
  });
  const [[current], [previous]] = await Promise.all([
    runEsql<OverviewTimingsRow>(esClient, 'get_overview_timings', query, timingsFilter(start, end)),
    runEsql<OverviewTimingsRow>(
      esClient,
      'get_overview_timings_previous',
      query,
      timingsFilter(previousPeriod.start, previousPeriod.end)
    ),
  ]);
  return [current, previous];
};

/**
 * Every KPI from the session summaries, which are cheap to read. `undefined` where the summaries
 * can't answer, don't cover both periods (`summariesCover`), or the request has a filter or a KQL
 * query that reads single events. A timing the summaries of either period predate comes from
 * the events for both, so that they compare.
 */
const getSummariesKpis = async (search: KpisSearch) => {
  const { esClient, start, end, filters, percentile, application, previousPeriod, summaries } =
    search;
  if (!canReadSummaries(filters, application.kuery) || !summariesCover(start, end, summaries)) {
    return undefined;
  }
  const sessions = await getSessionsKpis(
    esClient,
    {
      serviceName: application.serviceName,
      start,
      end,
      environment: application.environment,
      filters,
      percentile,
    },
    previousPeriod
  );
  if (!sessions) {
    return undefined;
  }
  const periods = [sessions.current, sessions.previous];
  const options: TimingsOptions = {
    withLoadTime: periods.some(lacksLoadTimeHistograms),
    withLatency: periods.some(lacksRequestDurations),
  };
  const [currentTimings, previousTimings] = await getEventsTimings(search, options);
  // The summaries' counts are of the sessions recorded, unscaled by any sampling rate.
  const toPeriodKpis = (
    {
      request_latency_ms: requestLatencyMs,
      load_time: loadTime,
      load_time_samples: loadTimeSamples,
      sessions: sessionCount,
      sessions_with_errors: sessionsWithErrors,
      page_loads: pageLoads,
      js_errors: jsErrors,
      http_requests: httpRequests,
      failed_http_requests: failedHttpRequests,
    }: SessionsKpisRow,
    timings: OverviewTimingsRow | undefined
  ) =>
    toKpis(
      {
        load_time: options.withLoadTime ? timings?.load_time : loadTime,
        load_time_samples: loadTimeSamples,
        request_duration: timings?.request_duration,
        ...(options.withLatency ? {} : { request_latency_ms: requestLatencyMs }),
      },
      {
        sessions: sessionCount,
        sessions_with_errors: sessionsWithErrors,
        page_loads: pageLoads,
        js_errors: jsErrors,
        http_requests: httpRequests,
        failed_http_requests: failedHttpRequests,
      }
    );
  return {
    current: toPeriodKpis(sessions.current, currentTimings),
    previous: toPeriodKpis(sessions.previous, previousTimings),
  };
};

export const getOtelOverviewKpis = async ({
  esClient,
  start,
  end,
  filters = {},
  percentile = DEFAULT_OVERVIEW_PERCENTILE,
  kueryText,
  summaries,
  ...application
}: ApplicationSearch & {
  percentile?: OverviewPercentile;
  /** The KQL query as typed, which Discover runs; `application.kuery` is its translation. */
  kueryText?: string;
  /** How far the session summaries reach (`getSummariesReach`); `null` reads the events. */
  summaries: SummariesReach | null;
}): Promise<ApplicationOverviewKpisResponse> => {
  const previousPeriod = getPreviousPeriod(start, end);
  const search = {
    esClient,
    start,
    end,
    filters,
    percentile,
    application,
    previousPeriod,
    summaries,
  };
  const { current, previous } = (await getSummariesKpis(search)) ?? (await getEventsKpis(search));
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
