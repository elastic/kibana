/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { isResponseError } from '@kbn/es-errors';
import { termQuery } from '@kbn/es-query';
import { TELEMETRY_SDK_LANGUAGE } from '@kbn/apm-types';
import {
  apdexScore,
  DEFAULT_APDEX_THRESHOLD_MS,
  type ApdexCounts,
  type ApdexThreshold,
} from '../../../../common/apdex';
import { toComparedValue } from '../../../../common/compared_value';
import { getPreviousPeriod } from '../../../../common/mobile/kpis';
import { BROWSER_SDK_LANGUAGE } from '../../../../common/otel_data';
import {
  DEFAULT_OVERVIEW_PERCENTILE,
  type OverviewFilters,
  type OverviewPercentile,
} from '../../../../common/overview_filters';
import type { ApplicationOverviewKpisResponse } from '../../../../common/types/overview';
import { runEsql, timeFilter } from '../../../lib/esql';
import { otelSearchDefaults, serviceDocuments } from '../../../lib/otel/queries';
import type { SummariesReach } from '../../../services/sessions/summaries_reach';
import {
  retainedSummaries,
  summariesCover,
  summariesCoverPeriod,
} from '../../../services/sessions/summaries_cover';
import type { ApplicationSearch } from '../../application_tab_route';
import { extrapolatedCount } from '../../../../common/session_sampling';
import { overviewDiscoverQueries } from './discover_queries';
import {
  overviewKpiCountsQuery,
  overviewKpisQuery,
  type KpiCounts,
  type OverviewKpiCountsRow,
  type OverviewKpisRow,
} from './kpis_query';
import { getSessionsKpis, type SessionsKpisRow } from './sessions_kpis';
import { canReadSummaries } from './summary_filters';

const NANOSECONDS_PER_MILLISECOND = 1_000_000;

const DEFAULT_APDEX_THRESHOLD: ApdexThreshold = {
  thresholdMs: DEFAULT_APDEX_THRESHOLD_MS,
  isDefault: true,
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
  }: KpiCounts,
  apdexCounts: ApdexCounts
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
    apdex: apdexScore(apdexCounts),
    apdexSamples: apdexCounts.satisfied + apdexCounts.tolerating + apdexCounts.frustrated,
  };
};

/** The timed page loads of the events' row by Apdex band; a missing column has none. */
const eventsApdexCounts = (row: OverviewKpisRow | undefined): ApdexCounts => ({
  satisfied: row?.apdex_satisfied ?? 0,
  tolerating: row?.apdex_tolerating ?? 0,
  frustrated: row?.apdex_frustrated ?? 0,
});

/** One period's documents of the application, as the KPI query's `filter`. */
export const periodFilter = (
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

/**
 * Probe retention before replacing a valid current summary with an event comparison. It reads the
 * logs unless `index` says otherwise.
 */
export const firstBrowserEvent = async (
  { esClient, ...application }: Omit<ApplicationSearch, 'start' | 'end'>,
  through: number,
  index: string = application.indices.telemetryLogs
): Promise<number | undefined> => {
  try {
    const { hits } = await esClient.search('get_first_browser_event', {
      ...otelSearchDefaults(index),
      size: 1,
      _source: false,
      query: periodFilter(application, 0, through + 1),
      sort: [{ '@timestamp': { order: 'asc', format: 'epoch_millis', numeric_type: 'date' } }],
    });
    const timestamp = hits.hits[0]?.sort?.[0];
    return timestamp == null ? undefined : Number(timestamp);
  } catch (error) {
    if (isResponseError(error) && error.statusCode === 403) {
      return undefined;
    }
    throw error;
  }
};

/**
 * Where the events stand in for the summaries and fall short of them: a page filter or a KQL query
 * reads events only, so the range can reach back beyond them. `from` is the first event of the
 * application, `null` without any, however recent. Nothing when the events reach the start of the
 * range, or the summaries don't reach the range.
 */
const getEventsCoverage = async ({
  esClient,
  start,
  end,
  filters,
  application,
  summaries,
}: KpisSearch): Promise<{ from: number | null } | undefined> => {
  if (
    canReadSummaries(filters, application.kuery) ||
    !summariesCoverPeriod(start, end, retainedSummaries(summaries))
  ) {
    return undefined;
  }
  // The first event of the application, not of the query: it says how far the events reach, also
  // for a range that ended before them. The KPIs count the sessions of the logs and the traces, so
  // the events reach as far as either does.
  const first = await firstBrowserEvent(
    { esClient, ...application, kuery: undefined },
    Date.now(),
    `${application.indices.telemetryLogs},${application.indices.traces}`
  );
  return first !== undefined && first <= start ? undefined : { from: first ?? null };
};

const COMPARED_KPIS = [
  'sessions',
  'errorFreeSessions',
  'pageLoads',
  'loadTime',
  'jsErrors',
  'failedHttpRequests',
  'requestLatency',
  'apdex',
] as const;

/**
 * Events that start after the time range hold nothing of the period before it, which is not zero
 * sessions or page loads: no comparison, as with summaries that don't reach it.
 */
const withoutPrevious = (
  kpis: Omit<ApplicationOverviewKpisResponse, 'discover'>
): Omit<ApplicationOverviewKpisResponse, 'discover'> => ({
  ...kpis,
  ...Object.fromEntries(COMPARED_KPIS.map((kpi) => [kpi, toComparedValue(kpis[kpi].value, null)])),
});

/** Without events there is nothing to count, which is not zero sessions, page loads or errors. */
const withoutCounts = (
  kpis: Omit<ApplicationOverviewKpisResponse, 'discover'>
): Omit<ApplicationOverviewKpisResponse, 'discover'> => ({
  ...kpis,
  sessions: toComparedValue(null, null),
  pageLoads: toComparedValue(null, null),
  jsErrors: toComparedValue(null, null),
  apdex: toComparedValue(null, null),
  counts: { ...kpis.counts, apdexSamples: 0 },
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
  thresholdMs = DEFAULT_APDEX_THRESHOLD_MS,
  operationName,
  ...application
}: ApplicationSearch & {
  percentile?: OverviewPercentile;
  /** The application's Apdex target T in milliseconds. */
  thresholdMs?: number;
  /** Names the search's span. */
  operationName: string;
}): Promise<PeriodKpis> => {
  const filter = periodFilter(application, start, end);
  const [[row], countRows] = await Promise.all([
    runEsql<OverviewKpisRow>(
      esClient,
      operationName,
      overviewKpisQuery(filters, percentile, application.indices, thresholdMs),
      filter
    ),
    runEsql<OverviewKpiCountsRow>(
      esClient,
      `${operationName}_counts`,
      overviewKpiCountsQuery(filters, application.indices),
      filter
    ),
  ]);
  return toKpis(row, extrapolatedCounts(countRows), eventsApdexCounts(row));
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
  thresholdMs: number;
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
  thresholdMs,
  application,
  previousPeriod,
}: KpisSearch) => {
  const query = overviewKpisQuery(filters, percentile, application.indices, thresholdMs);
  const countsQuery = overviewKpiCountsQuery(filters, application.indices);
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
    current: toKpis(currentRow, extrapolatedCounts(currentCounts), eventsApdexCounts(currentRow)),
    previous: toKpis(
      previousRow,
      extrapolatedCounts(previousCounts),
      eventsApdexCounts(previousRow)
    ),
  };
};

/** Compare only fully retained periods, without losing current KPIs when older events expire. */
const getSummariesKpis = async ({
  esClient,
  start,
  end,
  filters,
  percentile,
  thresholdMs,
  application,
  previousPeriod,
  summaries,
}: KpisSearch) => {
  const reach = retainedSummaries(summaries);
  if (!canReadSummaries(filters, application.kuery) || !summariesCoverPeriod(start, end, reach)) {
    return undefined;
  }
  const compare = summariesCover(start, end, reach);
  if (
    !compare &&
    (await firstBrowserEvent({ esClient, ...application }, previousPeriod.start)) !== undefined
  ) {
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
      indices: application.indices,
      thresholdMs,
    },
    compare ? previousPeriod : null
  );
  if (!sessions) {
    return undefined;
  }
  return {
    current: toSessionPeriodKpis(sessions.current),
    previous: sessions.previous ? toSessionPeriodKpis(sessions.previous) : null,
  };
};

export const toSessionPeriodKpis = (row: SessionsKpisRow): PeriodKpis =>
  toKpis(row, row.counts, row.apdex);

export const getOtelOverviewKpis = async ({
  esClient,
  start,
  end,
  filters = {},
  percentile = DEFAULT_OVERVIEW_PERCENTILE,
  apdexThreshold = DEFAULT_APDEX_THRESHOLD,
  kueryText,
  summaries,
  ...application
}: ApplicationSearch & {
  percentile?: OverviewPercentile;
  /** The application's saved Apdex target T (`getApdexThreshold`), read on every request. */
  apdexThreshold?: ApdexThreshold;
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
    thresholdMs: apdexThreshold.thresholdMs,
    application,
    previousPeriod,
    summaries,
  };
  const [{ current, previous }, eventsCoverage] = await Promise.all([
    getSummariesKpis(search).then((kpis) => kpis ?? getEventsKpis(search)),
    getEventsCoverage(search),
  ]);
  const compared = comparePeriodKpis(current, previous, percentile, apdexThreshold);
  const covered = eventsCoverage ? withoutPrevious(compared) : compared;
  // No event up to the end of the range: nothing to count, which is not zero.
  const noEvents = eventsCoverage && (eventsCoverage.from === null || eventsCoverage.from >= end);
  return {
    ...(noEvents ? withoutCounts(covered) : covered),
    ...(eventsCoverage && { eventsCoverage }),
    discover: overviewDiscoverQueries({
      serviceName: application.serviceName,
      environment: application.environment,
      filters,
      kuery: kueryText,
      indices: application.indices,
    }),
  };
};

export const comparePeriodKpis = (
  current: PeriodKpis,
  previous: PeriodKpis | null,
  percentile: OverviewPercentile = DEFAULT_OVERVIEW_PERCENTILE,
  apdexThreshold: ApdexThreshold = DEFAULT_APDEX_THRESHOLD
): Omit<ApplicationOverviewKpisResponse, 'discover'> => {
  const compared = (key: keyof PeriodKpis) =>
    toComparedValue(current[key], previous?.[key] ?? null);
  return {
    percentile,
    apdexThreshold,
    apdex: compared('apdex'),
    sessions: compared('sessions'),
    errorFreeSessions: compared('errorFreeSessions'),
    pageLoads: compared('pageLoads'),
    loadTime: compared('loadTime'),
    jsErrors: compared('jsErrors'),
    failedHttpRequests: compared('failedHttpRatio'),
    requestLatency: compared('requestLatency'),
    counts: {
      sessionsWithErrors: current.sessionsWithErrors,
      loadTimeSamples: current.loadTimeSamples,
      apdexSamples: current.apdexSamples,
      httpRequests: current.httpRequests,
      failedHttpRequests: current.failedHttpRequests,
    },
  };
};
