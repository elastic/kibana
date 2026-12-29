/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { esql, type ComposerQuery } from '@elastic/esql';
import { escapeStringValue } from '@kbn/esql-utils';
import { isResponseError } from '@kbn/es-errors';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { getHistogramInterval, supportsSessionTrends } from '../../../../common/histogram';
import type { DigitalExperienceIndices } from '../../../../common/indices';
import {
  SESSION_SAMPLING_RATE,
  SESSION_WEIGHT_COLUMN,
  sessionWeightEval,
} from '../../../../common/session_sampling';
import { PAGE_LIST_ROWS, TOP_ROWS } from '../../../../common/top_rows';
import type { BreakdownItem, Breakdowns, SessionUsageTotals } from '../../../../common/types/usage';
import { runEsql } from '../../../lib/esql';
import {
  crossingEdgesCondition,
  withinEdgeShare,
  type EdgeCount,
} from '../../../services/sessions/summaries_cover';
import { summariesScopeQuery, type SummariesScope } from '../../overview/otel/summary_filters';
import { SESSION_FACET_FIELDS } from '../../sessions/list_sessions';
import { USAGE_SESSIONS_BREAKDOWNS_SPAN_NAME } from '../constants';

export type SessionsBreakdownsParams = SummariesScope & { indices: DigitalExperienceIndices };

/** The summary field of each breakdown, and how many rows it lists, as the events' do. */
const BREAKDOWN_FIELDS = {
  browsers: [SESSION_FACET_FIELDS.browsers, TOP_ROWS],
  operatingSystems: [SESSION_FACET_FIELDS.os, TOP_ROWS],
  devices: [SESSION_FACET_FIELDS.devices, TOP_ROWS],
  countries: [SESSION_FACET_FIELDS.countries, PAGE_LIST_ROWS],
  regions: ['geo.region', PAGE_LIST_ROWS],
  cities: ['geo.city', PAGE_LIST_ROWS],
} as const;

type BreakdownName = keyof typeof BREAKDOWN_FIELDS;

const BREAKDOWN_NAMES = Object.keys(BREAKDOWN_FIELDS) as BreakdownName[];

/** The row of the totals, in the `breakdown` column. */
const TOTAL = 'total';

const PAGE_LOADS = ['page_loads', 'page_load_count'] as const;
const JS_ERRORS = ['js_errors', 'js_error_count'] as const;

const SCALED_ROW_COUNTS = [PAGE_LOADS, JS_ERRORS] as const;

const SAMPLE_ROW_COUNTS = [
  ['lcp_samples', 'web_vital_samples.lcp.count'],
  ['inp_samples', 'web_vital_samples.inp.count'],
] as const;

const ROW_COUNTS = [...SCALED_ROW_COUNTS, ...SAMPLE_ROW_COUNTS] as const;

const FRUSTRATION_COUNTS = [
  ['rage_clicks', 'rage_click_count'],
  ['dead_clicks', 'dead_click_count'],
  ['error_clicks', 'error_click_count'],
  ['frustration', 'frustration_count'],
] as const;

const TOTAL_COUNTS = [JS_ERRORS, ['clicks', 'click_count'], ...FRUSTRATION_COUNTS] as const;

type CountField = (typeof ROW_COUNTS | typeof TOTAL_COUNTS)[number];
type RowCount = CountField[0] | 'affected_sessions';

/** A row of `sessionsBreakdownsQuery`: the totals, or one value of a breakdown. */
type SessionsBreakdownsRow = Record<
  RowCount | `crossing_${RowCount}` | `recorded_${RowCount}`,
  number | null
> & {
  breakdown: BreakdownName | typeof TOTAL;
  name: string | null;
  lcp: number | null;
  inp: number | null;
  recorded_sessions: number | null;
  clicks_coverage: number | null;
  js_errors_coverage: number | null;
  frustration_coverage: number | null;
  country_vitals: number | null;
};

const COLUMN_SEPARATOR = ',\n          ';

/**
 * The extrapolated counts of rows, and what the crossing sessions hold of them, with the recorded
 * counts (`recorded_`) that the bound's floor reads: it is meant for what was recorded.
 */
const scaledCountStats = (counts: readonly CountField[]) =>
  counts.flatMap(([name, field]) => [
    `${name} = SUM(${field} * ${SESSION_WEIGHT_COLUMN})`,
    `crossing_${name} = SUM(${field} * ${SESSION_WEIGHT_COLUMN}) WHERE is_crossing`,
    `recorded_${name} = SUM(${field})`,
  ]);

/** Recorded sample counts (unscaled) for bounding timing accuracy across period edges. */
const sampleCountStats = (counts: readonly CountField[]) =>
  counts.flatMap(([name, field]) => [
    `${name} = SUM(${field})`,
    `crossing_${name} = SUM(${field}) WHERE is_crossing`,
  ]);

const SESSION_TOTAL_STATS = [
  ...scaledCountStats(TOTAL_COUNTS),
  'clicks_coverage = COUNT(click_count)',
  'js_errors_coverage = COUNT(js_error_count)',
  // Older summaries lack the frustration fields. A partial sum is not a measured total.
  `frustration_coverage = COUNT(*) WHERE ${FRUSTRATION_COUNTS.map(
    ([, field]) => `${field} IS NOT NULL`
  ).join(' AND ')}`,
  `affected_sessions = SUM(${SESSION_WEIGHT_COLUMN}) WHERE frustration_count > 0`,
  `crossing_affected_sessions = SUM(${SESSION_WEIGHT_COLUMN}) WHERE is_crossing AND frustration_count > 0`,
  'recorded_affected_sessions = COUNT(*) WHERE frustration_count > 0',
];

const REGION_NAME_EXPR =
  'CASE(geo.country_iso IS NOT NULL, CONCAT(geo.region, ", ", geo.country_iso), geo.region)';
const CITY_NAME_EXPR =
  'CASE(geo.region IS NOT NULL AND geo.region != geo.city AND geo.country_iso IS NOT NULL, CONCAT(geo.city, ", ", geo.region, ", ", geo.country_iso), geo.region IS NOT NULL AND geo.region != geo.city, CONCAT(geo.city, ", ", geo.region), geo.country_iso IS NOT NULL, CONCAT(geo.city, ", ", geo.country_iso), geo.city)';

/**
 * The breakdowns and their segments from the session summaries, of the sessions that overlap the
 * period (the request's `filter`, `summariesScopeQuery`) with all their page loads, vitals and JS
 * errors, as the KPI row reads them, in one query: a `FORK` branch for the totals and one per
 * breakdown, each row tagged by its `breakdown`. Counts are scaled by `1 / session.sampling_rate`
 * as on the events. A row's LCP and INP merge its sessions' histograms, cast to `tdigest` for
 * ES|QL's `PERCENTILE`, so every row has them, not only the rows with the most vitals as on the
 * events. A value whose sessions loaded no page is no row, as on the events, which count page
 * loads. The `crossing_` columns are what the sessions crossing the period's edges hold, which
 * bounds what the summaries count beyond the events.
 */
export const sessionsBreakdownsQuery = ({
  start,
  end,
  indices,
  withSessionTotals,
}: Pick<SessionsBreakdownsParams, 'start' | 'end' | 'indices'> & {
  withSessionTotals: boolean;
}): ComposerQuery => {
  const totals = [
    'recorded_sessions = COUNT(*)',
    ...scaledCountStats([PAGE_LOADS]),
    ...(withSessionTotals ? SESSION_TOTAL_STATS : []),
    // What the country map draws: a session with a country and an LCP or INP.
    `country_vitals = COUNT(*) WHERE ${SESSION_FACET_FIELDS.countries} IS NOT NULL AND (web_vital_samples.lcp.count >= 1 OR web_vital_samples.inp.count >= 1)`,
  ];
  const rows = [
    ...scaledCountStats(SCALED_ROW_COUNTS),
    ...sampleCountStats(SAMPLE_ROW_COUNTS),
    'lcp = PERCENTILE(web_vital_histograms.lcp::tdigest, 75)',
    'inp = PERCENTILE(web_vital_histograms.inp::tdigest, 75)',
  ];
  const branch = (name: BreakdownName) => {
    const [field, size] = BREAKDOWN_FIELDS[name];
    // Every country, as the map shades each one and the bound has to hold for all of them; the list
    // shows the first ones.
    const limit = name === 'countries' ? '' : `\n        | LIMIT ${size}`;
    // Disambiguate cities and regions with their parent geo so same-named places don't merge.
    const labelEval =
      name === 'regions'
        ? `\n        | EVAL geo_label = ${REGION_NAME_EXPR}`
        : name === 'cities'
          ? `\n        | EVAL geo_label = ${CITY_NAME_EXPR}`
          : '';
    const groupByField = labelEval ? 'geo_label' : field;
    return `(WHERE ${field} IS NOT NULL${labelEval}
        | STATS ${rows.join(COLUMN_SEPARATOR)}
          BY name = ${groupByField}
        | WHERE page_loads > 0
        | SORT page_loads DESC, name ASC${limit}
        | EVAL breakdown = ${escapeStringValue(name)})`;
  };
  return esql(
    [
      `FROM ${indices.browserSessions}`,
      `| EVAL ${sessionWeightEval(SESSION_SAMPLING_RATE)}, is_crossing = ${crossingEdgesCondition(start, end)}`,
      `| FORK (STATS ${totals.join(COLUMN_SEPARATOR)}
        | EVAL breakdown = ${escapeStringValue(TOTAL)})
       ${BREAKDOWN_NAMES.map(branch).join('\n       ')}`,
    ].join('\n')
  ).addSetCommand('unmapped_fields', 'nullify');
};

const valueOf = (value: number | null | undefined): number => value ?? 0;
const countOf = (value: number | null | undefined): number => Math.round(valueOf(value));

const toItem = ({
  name,
  page_loads: pageLoads,
  lcp,
  inp,
  js_errors: jsErrors,
}: SessionsBreakdownsRow): BreakdownItem => ({
  name: String(name),
  pageLoads: countOf(pageLoads),
  lcpP75Ms: lcp,
  inpP75Ms: inp,
  jsErrors: countOf(jsErrors),
});

/** The edge counts of a row: the sample counts are recorded as they are, the others extrapolated. */
const edgeCountOf = (row: SessionsBreakdownsRow, count: RowCount): EdgeCount => ({
  total: valueOf(row[count]),
  crossing: valueOf(row[`crossing_${count}`]),
  recorded: row[`recorded_${count}`] ?? undefined,
});

/** The total page loads and each count of every row, with what the crossing sessions hold. */
const edgeCountsOf = (rows: readonly SessionsBreakdownsRow[]): EdgeCount[] =>
  rows.flatMap((row) =>
    (row.breakdown === TOTAL ? [PAGE_LOADS] : ROW_COUNTS).map(([count]) => edgeCountOf(row, count))
  );

const sessionTotalsOf = (row: SessionsBreakdownsRow): SessionUsageTotals | undefined => {
  const bounded = (count: RowCount) => {
    return row[count] != null && withinEdgeShare([edgeCountOf(row, count)]);
  };
  const totals: SessionUsageTotals = {};
  if (row.clicks_coverage === row.recorded_sessions && bounded('clicks')) {
    totals.clicks = countOf(row.clicks);
  }
  if (row.js_errors_coverage === row.recorded_sessions && bounded('js_errors')) {
    totals.jsErrors = countOf(row.js_errors);
  }
  if (
    row.frustration_coverage === row.recorded_sessions &&
    FRUSTRATION_COUNTS.every(([count]) => bounded(count)) &&
    bounded('affected_sessions')
  ) {
    totals.frustration = {
      rageClicks: countOf(row.rage_clicks),
      deadClicks: countOf(row.dead_clicks),
      errorClicks: countOf(row.error_clicks),
      total: countOf(row.frustration),
      sessions: countOf(row.affected_sessions),
    };
  }
  return Object.keys(totals).length ? totals : undefined;
};

/** The breakdowns of the Overview, and whether the country map has anything to draw. */
export interface SessionsBreakdowns {
  breakdowns: Breakdowns;
  hasCountryVitals: boolean;
}

/** The geo breakdowns, whose rows are bound each on its own. */
const GEO_BREAKDOWNS = ['regions', 'cities'] as const;

const isGeo = (breakdown: SessionsBreakdownsRow['breakdown']): boolean =>
  GEO_BREAKDOWNS.some((name) => name === breakdown);

const toSessionsBreakdowns = (
  total: SessionsBreakdownsRow,
  rows: readonly SessionsBreakdownsRow[]
): SessionsBreakdowns => {
  // `FORK` keeps no order across its branches' rows, so each breakdown is sorted again, and cut to
  // the rows it lists: the countries come whole, for the bound.
  const itemsOf = (name: BreakdownName) =>
    rows
      .filter(({ breakdown }) => breakdown === name)
      .map(toItem)
      .sort((a, b) => b.pageLoads - a.pageLoads)
      .slice(0, BREAKDOWN_FIELDS[name][1]);
  // A skewed city or region drops only the geo drill-down, not the other breakdowns and segments
  const boundedGeoItemsOf = (name: (typeof GEO_BREAKDOWNS)[number]): BreakdownItem[] =>
    withinEdgeShare(edgeCountsOf(rows.filter(({ breakdown }) => breakdown === name)))
      ? itemsOf(name)
      : [];
  return {
    breakdowns: {
      pageLoads: countOf(total.page_loads),
      browsers: itemsOf('browsers'),
      operatingSystems: itemsOf('operatingSystems'),
      devices: itemsOf('devices'),
      countries: itemsOf('countries'),
      regions: boundedGeoItemsOf('regions'),
      cities: boundedGeoItemsOf('cities'),
    },
    hasCountryVitals: valueOf(total.country_vitals) > 0,
  };
};

/** Bound each panel independently so a skewed breakdown row doesn't discard accurate totals. */
export const getSessionsUsage = async (
  esClient: TracedElasticsearchClient,
  params: SessionsBreakdownsParams
): Promise<{ segments?: SessionsBreakdowns; sessionTotals?: SessionUsageTotals } | undefined> => {
  const withSessionTotals = supportsSessionTrends(getHistogramInterval(params.start, params.end));
  try {
    const rows = await runEsql<SessionsBreakdownsRow>(
      esClient,
      USAGE_SESSIONS_BREAKDOWNS_SPAN_NAME,
      sessionsBreakdownsQuery({ ...params, withSessionTotals }),
      summariesScopeQuery(params)
    );
    const total = rows.find(({ breakdown }) => breakdown === TOTAL);
    if (!total || !valueOf(total.recorded_sessions)) {
      return undefined;
    }
    return {
      segments: withinEdgeShare(edgeCountsOf(rows.filter(({ breakdown }) => !isGeo(breakdown))))
        ? toSessionsBreakdowns(total, rows)
        : undefined,
      sessionTotals: withSessionTotals ? sessionTotalsOf(total) : undefined,
    };
  } catch (error) {
    // The usage route asks for the Overview's privileges, not the read of the summaries.
    if (isResponseError(error) && error.statusCode === 403) {
      return undefined;
    }
    throw error;
  }
};
