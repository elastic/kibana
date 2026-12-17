/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NO_WEB_VITALS } from '../../../common/core_web_vitals';
import { getPreviousPeriod } from '../../../common/mobile/kpis';
import { DEFAULT_OVERVIEW_PERCENTILE, URL_FILTER_NAMES } from '../../../common/overview_filters';
import type { ScorecardPeriod, ScorecardReport } from '../../../common/types/scorecard';
import {
  comparePeriodKpis,
  firstBrowserEvent,
  getOtelPeriodKpis,
  toSessionPeriodKpis,
  type PeriodKpis,
} from '../../routes/overview/otel/get_otel_overview_kpis';
import { getSessionPickers } from '../../routes/overview/otel/session_pickers';
import { getSessionPeriodKpis } from '../../routes/overview/otel/sessions_kpis';
import { getSessionsWebVitals } from '../../routes/overview/otel/sessions_web_vitals';
import { canReadSummaries } from '../../routes/overview/otel/summary_filters';
import type { ApplicationSearch } from '../../routes/application_tab_route';
import { retainedSummaries, summariesCoverPeriod } from '../../services/sessions/summaries_cover';
import type { SummariesReach } from '../../services/sessions/summaries_reach';
import { sortEnvironments } from '../helpers/environment';
import { pickerEnvironments } from '../otel/environments';
import { toFilterOptions } from '../otel/overview_filters';
import {
  BASELINE_PERIODS,
  buildScorecard,
  errorsPer100,
  NO_BASELINE_KPIS,
  type BaselineKpis,
} from './scorecard';
import {
  toWebVitalsResult,
  webVitalsSearch,
  type WebVitalsAggregations,
} from './web_vitals_search';
import {
  toWorstPages,
  worstPagesSearch,
  type EventPickers,
  type WorstPagesAggregations,
  type WorstPagesWithEnvironments,
} from './worst_pages_search';

const WEB_VITALS_SEARCH_SPAN_NAME = 'get_scorecard_web_vitals';
const BASELINE_KPIS_SPAN_NAME = 'get_scorecard_baseline_kpis';
const WORST_PAGES_SEARCH_SPAN_NAME = 'get_scorecard_worst_pages';

/** Whether the application sent anything in a period: a page load, session, JS error or request. */
const hasTelemetry = ({
  sessions,
  pageLoads,
  jsErrors,
  httpRequests,
  requestLatency,
}: PeriodKpis) =>
  sessions > 0 || pageLoads > 0 || jsErrors > 0 || httpRequests > 0 || requestLatency !== null;

/** The mean of the values, `null` without any. */
const meanOf = (values: Array<number | null>): number | null => {
  const known = values.filter((value): value is number => value !== null);
  return known.length > 0 ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
};

/**
 * The baseline's KPIs: each the mean of its value in the periods the application sent anything,
 * so a period before it was instrumented doesn't pull the baseline down. Each period counts its
 * own distinct sessions, so a session that spans several periods counts in each, as it would in
 * the current one. No baseline without any such period.
 */
export const averageBaselineKpis = (periods: PeriodKpis[]): BaselineKpis => {
  const withTelemetry = periods.filter(hasTelemetry);
  if (withTelemetry.length === 0) {
    return NO_BASELINE_KPIS;
  }
  const mean = (valueOf: (kpis: PeriodKpis) => number | null) => meanOf(withTelemetry.map(valueOf));
  return {
    sessions: mean(({ sessions }) => sessions),
    pageLoads: mean(({ pageLoads }) => pageLoads),
    loadTime: mean(({ loadTime }) => loadTime),
    errorFreeSessions: mean(({ errorFreeSessions }) => errorFreeSessions),
    jsErrors: mean(({ jsErrors }) => jsErrors),
    // Like the shares, a rate is the mean of the periods' rates.
    jsErrorsPer100: mean(({ jsErrors, pageLoads }) => errorsPer100(jsErrors, pageLoads)),
    failedHttpRequests: mean(({ failedHttpRatio }) => failedHttpRatio),
    requestLatency: mean(({ requestLatency }) => requestLatency),
  };
};

interface ScorecardSearch extends ApplicationSearch {
  includeFilterOptions?: boolean;
  summaries?: SummariesReach | null;
  signal?: AbortSignal;
}

interface History {
  previousPeriod: ScorecardPeriod;
  baselinePeriod: ScorecardPeriod;
  baselinePeriods: ScorecardPeriod[];
}

const getPages = async ({ esClient, ...search }: ApplicationSearch, pickers?: EventPickers) => {
  const { aggregations } = await esClient.search(
    WORST_PAGES_SEARCH_SPAN_NAME,
    worstPagesSearch({ ...search, pickers })
  );
  const pages = aggregations as unknown as
    | WorstPagesAggregations
    | WorstPagesWithEnvironments
    | undefined;
  return {
    worstPages: toWorstPages(pages),
    filters: toFilterOptions(pages),
    environments:
      pages && 'environmentNotDefined' in pages ? sortEnvironments(pickerEnvironments(pages)) : [],
  };
};

const getSummaryData = async (
  { esClient, summaries = null, signal, includeFilterOptions = false, ...search }: ScorecardSearch,
  history: History
) => {
  const { previousPeriod, baselinePeriod, baselinePeriods } = history;
  const reach = retainedSummaries(summaries);
  const covered = ({ start, end }: ScorecardPeriod) => summariesCoverPeriod(start, end, reach);
  if (!canReadSummaries(search.filters ?? {}, search.kuery) || !covered(search)) {
    return undefined;
  }
  const hasBaseline = covered(baselinePeriod);
  const hasPrevious = covered(previousPeriod);
  if (!hasBaseline) {
    const first = await firstBrowserEvent(
      { esClient, ...search },
      hasPrevious ? baselinePeriod.start : previousPeriod.start
    );
    if (first !== undefined) {
      return getEventData(
        { esClient, ...search, includeFilterOptions },
        history,
        first <= baselinePeriod.start
      );
    }
  }
  // Scorecard periods exclude the end, but session overlap queries include it.
  const scope = ({ start, end }: ScorecardPeriod) => ({ ...search, start, end: end - 1 });
  const kpisOf = async (period: ScorecardPeriod) => {
    // The scorecard has no Apdex, so it skips its search.
    const row = await getSessionPeriodKpis(
      esClient,
      { ...scope(period), percentile: DEFAULT_OVERVIEW_PERCENTILE },
      { withScores: false }
    );
    return row && toSessionPeriodKpis(row);
  };
  const vitalsOf = (period: ScorecardPeriod) =>
    getSessionsWebVitals(esClient.client, scope(period), signal);
  const periodData = async (period: ScorecardPeriod) => {
    const [kpis, webVitals] = await Promise.all([kpisOf(period), vitalsOf(period)]);
    if (kpis && !hasTelemetry(kpis)) {
      return { kpis, webVitals: NO_WEB_VITALS };
    }
    return kpis && webVitals ? { kpis, webVitals } : undefined;
  };
  const environmentStart = hasBaseline
    ? baselinePeriod.start
    : hasPrevious
      ? previousPeriod.start
      : search.start;
  // Keep comparisons on the same source. The previous period is also the last baseline period.
  const earlierPeriods = hasBaseline ? baselinePeriods.slice(0, -1) : [];
  const [current, previous, earlierKpis, pickers] = await Promise.all([
    periodData(search),
    hasPrevious ? periodData(previousPeriod) : undefined,
    Promise.all(earlierPeriods.map(kpisOf)),
    getSessionPickers(
      esClient,
      { ...scope(search), environmentStart },
      includeFilterOptions,
      signal
    ),
  ]);
  // A current period without any traffic is a measured drop when an earlier one had some, and only
  // an application without summaries of its own when none had: then the events answer.
  const hadTraffic = [previous?.kpis, ...earlierKpis].some((kpis) => kpis && hasTelemetry(kpis));
  if (!current || (!hasTelemetry(current.kpis) && !hadTraffic)) {
    return undefined;
  }
  const [baselineVitals, pages] = await Promise.all([
    hasBaseline ? vitalsOf(baselinePeriod) : undefined,
    getPages(
      { esClient, ...search },
      {
        environments: !pickers,
        options: includeFilterOptions ? (pickers ? 'pageUrl' : 'all') : undefined,
      }
    ),
  ]);
  const baseline =
    previous && baselineVitals && earlierKpis.every((row) => row !== undefined)
      ? { kpis: averageBaselineKpis([...earlierKpis, previous.kpis]), webVitals: baselineVitals }
      : { kpis: NO_BASELINE_KPIS, webVitals: NO_WEB_VITALS };
  return {
    kpis: comparePeriodKpis(
      current.kpis,
      previous && hasTelemetry(previous.kpis) ? previous.kpis : null
    ),
    webVitals: current.webVitals,
    previousWebVitals: previous?.webVitals ?? NO_WEB_VITALS,
    baseline,
    environments: pickers?.environments ?? pages.environments,
    filterOptions: includeFilterOptions
      ? { ...(pickers?.filters ?? pages.filters), pageUrl: pages.filters.pageUrl }
      : undefined,
    worstPages: pages.worstPages,
  };
};

const getEventData = async (
  { esClient, includeFilterOptions = false, ...search }: ScorecardSearch,
  { previousPeriod, baselinePeriod, baselinePeriods }: History,
  includeBaseline = true
) => {
  const { start, end } = search;

  const webVitalsOf = async (periodStart: number, periodEnd: number, withFilterOptions = false) => {
    const { aggregations } = await esClient.search(
      WEB_VITALS_SEARCH_SPAN_NAME,
      webVitalsSearch({
        ...search,
        start: periodStart,
        end: periodEnd,
        includeFilterOptions: withFilterOptions,
      })
    );
    return toWebVitalsResult(
      aggregations as unknown as WebVitalsAggregations | undefined,
      withFilterOptions
    );
  };

  const [currentKpis, current, previous, baselineKpis, baseline, pages] = await Promise.all([
    getOtelPeriodKpis({ ...search, esClient, operationName: 'get_scorecard_kpis' }),
    webVitalsOf(start, end, includeFilterOptions),
    webVitalsOf(previousPeriod.start, previousPeriod.end),
    Promise.all(
      (includeBaseline ? baselinePeriods : [previousPeriod]).map((period) =>
        getOtelPeriodKpis({
          ...search,
          esClient,
          ...period,
          operationName: BASELINE_KPIS_SPAN_NAME,
        })
      )
    ),
    includeBaseline ? webVitalsOf(baselinePeriod.start, baselinePeriod.end) : undefined,
    getPages({ esClient, ...search }),
  ]);

  const previousKpis = baselineKpis.at(-1);
  return {
    kpis: comparePeriodKpis(
      currentKpis,
      previousKpis && hasTelemetry(previousKpis) ? previousKpis : null
    ),
    webVitals: current.webVitals,
    previousWebVitals: previous.webVitals,
    baseline: baseline
      ? { kpis: averageBaselineKpis(baselineKpis), webVitals: baseline.webVitals }
      : { kpis: NO_BASELINE_KPIS, webVitals: NO_WEB_VITALS },
    filterOptions: current.filterOptions,
    worstPages: pages.worstPages,
    // Also those that sent nothing in this period, to tell where a drop in traffic comes from.
    environments: sortEnvironments([
      ...current.environments,
      ...previous.environments,
      ...(baseline?.environments ?? []),
    ]),
  };
};

export const getScorecardReport = async (search: ScorecardSearch): Promise<ScorecardReport> => {
  const { serviceName, start, end, environment } = search;
  const previousPeriod = getPreviousPeriod(start, end);
  const periodLength = end - start;
  const baselinePeriod = { start: start - BASELINE_PERIODS * periodLength, end: start };
  const baselinePeriods = Array.from({ length: BASELINE_PERIODS }, (_, index) => ({
    start: baselinePeriod.start + index * periodLength,
    end: baselinePeriod.start + (index + 1) * periodLength,
  }));
  const history = { previousPeriod, baselinePeriod, baselinePeriods };
  const { filterOptions, ...data } =
    (await getSummaryData(search, history)) ?? (await getEventData(search, history));
  const scorecard = buildScorecard({
    ...data,
    serviceName,
    environment,
    period: { start, end },
    previousPeriod,
    baselinePeriod,
    generatedAt: Date.now(),
    suppressJsErrorsPer100: URL_FILTER_NAMES.some(
      (name) => (search.filters?.[name]?.length ?? 0) > 0
    ),
  });

  return filterOptions ? { ...scorecard, filterOptions } : scorecard;
};
