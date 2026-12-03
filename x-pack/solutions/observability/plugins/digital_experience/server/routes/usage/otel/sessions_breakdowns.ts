/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { isResponseError } from '@kbn/es-errors';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import type { OverviewFilters } from '../../../../common/overview_filters';
import { SESSIONS_INDEX_PATTERN } from '../../../../common/sessions';
import { PAGE_LIST_ROWS, TOP_ROWS } from '../../../../common/top_rows';
import type { BreakdownItem, Breakdowns } from '../../../../common/types/usage';
import {
  getPercentile,
  p75Of,
  sumOf,
  type PercentilesAggregation,
} from '../../../lib/helpers/aggregations';
import {
  crossingEdgesFilter,
  withinEdgeShare,
  type EdgeCount,
} from '../../../services/sessions/summaries_cover';
import { summaryFilterClauses } from '../../overview/otel/summary_filters';
import { SESSION_FACET_FIELDS, sessionScopeFilters } from '../../sessions/list_sessions';
import { USAGE_SESSIONS_BREAKDOWNS_SPAN_NAME } from '../constants';

export interface SessionsBreakdownsParams {
  serviceName: string;
  start: number;
  end: number;
  environment?: string;
  /** Only the filters the summaries have too (`canReadSummaries`) narrow the sessions. */
  filters?: OverviewFilters;
}

/** The summary field of each breakdown, and how many rows it lists, as the events' do. */
const BREAKDOWN_FIELDS = {
  browsers: [SESSION_FACET_FIELDS.browsers, TOP_ROWS],
  operatingSystems: [SESSION_FACET_FIELDS.os, TOP_ROWS],
  devices: ['user_agent.device', TOP_ROWS],
  countries: [SESSION_FACET_FIELDS.countries, PAGE_LIST_ROWS],
} as const;

type BreakdownName = keyof typeof BREAKDOWN_FIELDS;

const BREAKDOWN_NAMES = Object.keys(BREAKDOWN_FIELDS) as BreakdownName[];

const PAGE_LOADS = sumOf('page_load_count');

/** The counts of a row the bound applies to: its page loads, JS errors and LCP and INP samples. */
const ROW_COUNTS = {
  pageLoads: PAGE_LOADS,
  jsErrors: sumOf('js_error_count'),
  lcpSamples: sumOf('web_vital_samples.lcp.count'),
  inpSamples: sumOf('web_vital_samples.inp.count'),
};

type RowCount = keyof typeof ROW_COUNTS;

const ROW_COUNT_NAMES = Object.keys(ROW_COUNTS) as RowCount[];

/** What the sessions crossing the period's edges hold of the counts. */
const crossingEdgesAgg = (
  { start, end }: Pick<SessionsBreakdownsParams, 'start' | 'end'>,
  counts: Record<string, object>
) => ({ filter: crossingEdgesFilter(start, end), aggs: counts });

const atLeastOne = (field: string): estypes.QueryDslQueryContainer => ({
  range: { [field]: { gte: 1 } },
});

/**
 * The sessions of the application that overlap the period, in the environment and narrowed by the
 * filters the summaries have: what the breakdowns read, and the country map too.
 */
export const sessionsBreakdownsQuery = ({
  serviceName,
  start,
  end,
  environment,
  filters = {},
}: SessionsBreakdownsParams): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [
      ...sessionScopeFilters({
        serviceName,
        start: new Date(start).toISOString(),
        end: new Date(end).toISOString(),
        environment,
      }),
      ...summaryFilterClauses(filters),
    ],
  },
});

/**
 * The breakdowns and their segments from the session summaries, of the sessions that overlap the
 * period with all their page loads, vitals and JS errors, as the KPI row reads them. A row's LCP
 * and INP merge its sessions' histograms, so every row has them, not only the rows with the most
 * vitals as on the events.
 */
export const sessionsBreakdownsSearch = (params: SessionsBreakdownsParams) => ({
  index: SESSIONS_INDEX_PATTERN,
  size: 0,
  // Whether there is a session at all.
  track_total_hits: 1,
  // Before sessions are set up there is no index, and no sessions.
  ignore_unavailable: true,
  allow_no_indices: true,
  // A shard that fails fails the search, so a failure is never shown as fewer page loads.
  allow_partial_search_results: false,
  query: sessionsBreakdownsQuery(params),
  aggs: {
    pageLoads: PAGE_LOADS,
    crossingEdges: crossingEdgesAgg(params, { pageLoads: PAGE_LOADS }),
    ...Object.fromEntries(
      BREAKDOWN_NAMES.map((name) => {
        const [field, size] = BREAKDOWN_FIELDS[name];
        return [
          name,
          {
            terms: { field, size, order: { pageLoads: 'desc' as const } },
            aggs: {
              ...ROW_COUNTS,
              lcp: p75Of('web_vital_histograms.lcp'),
              inp: p75Of('web_vital_histograms.inp'),
              // A row bounds its own counts: one long session can weigh on a row and not on all.
              crossingEdges: crossingEdgesAgg(params, ROW_COUNTS),
            },
          },
        ];
      })
    ),
    // What the country map draws: a session with a country and an LCP or INP.
    countryVitals: {
      filter: {
        bool: {
          filter: [{ exists: { field: SESSION_FACET_FIELDS.countries } }],
          should: [
            atLeastOne('web_vital_samples.lcp.count'),
            atLeastOne('web_vital_samples.inp.count'),
          ],
          minimum_should_match: 1,
        },
      },
    },
  },
});

type RowCounts = Record<RowCount, { value: number | null }>;

type BreakdownBucket = RowCounts & {
  key: string | number;
  lcp: PercentilesAggregation;
  inp: PercentilesAggregation;
  crossingEdges: RowCounts;
};

type SessionsBreakdownsAggregations = Record<BreakdownName, { buckets: BreakdownBucket[] }> & {
  pageLoads: { value: number | null };
  crossingEdges: { pageLoads: { value: number | null } };
  countryVitals: { doc_count: number };
};

/** The total page loads and each count of every row, with what the crossing sessions hold. */
const edgeCountsOf = (aggregations: SessionsBreakdownsAggregations): EdgeCount[] => [
  {
    total: aggregations.pageLoads.value ?? 0,
    crossing: aggregations.crossingEdges.pageLoads.value ?? 0,
  },
  ...BREAKDOWN_NAMES.flatMap((name) =>
    aggregations[name].buckets.flatMap((bucket) =>
      ROW_COUNT_NAMES.map((count) => ({
        total: bucket[count].value ?? 0,
        crossing: bucket.crossingEdges[count].value ?? 0,
      }))
    )
  ),
];

// A value whose sessions loaded no page is no row, as on the events, which count page loads.
const toItems = ({ buckets }: { buckets: BreakdownBucket[] }): BreakdownItem[] =>
  buckets
    .filter(({ pageLoads }) => (pageLoads.value ?? 0) > 0)
    .map(({ key, pageLoads, lcp, inp, jsErrors }) => ({
      name: String(key),
      pageLoads: pageLoads.value ?? 0,
      lcpP75Ms: getPercentile(lcp),
      inpP75Ms: getPercentile(inp),
      jsErrors: jsErrors.value ?? 0,
    }));

/** The breakdowns of the Overview, and whether the country map has anything to draw. */
export interface SessionsBreakdowns {
  breakdowns: Breakdowns;
  hasCountryVitals: boolean;
}

const toSessionsBreakdowns = (
  aggregations: SessionsBreakdownsAggregations
): SessionsBreakdowns => ({
  breakdowns: {
    pageLoads: aggregations.pageLoads.value ?? 0,
    browsers: toItems(aggregations.browsers),
    operatingSystems: toItems(aggregations.operatingSystems),
    devices: toItems(aggregations.devices),
    countries: toItems(aggregations.countries),
  },
  hasCountryVitals: aggregations.countryVitals.doc_count > 0,
});

const hasHits = ({ hits }: estypes.SearchResponse<unknown>): boolean =>
  (typeof hits.total === 'number' ? hits.total : (hits.total?.value ?? 0)) > 0;

/**
 * The breakdowns from the session summaries, or `undefined` when they can't answer: the user can't
 * read them, the period has no session, as when sessions are not enabled (yet), or the sessions
 * crossing its edges hold too much of the page loads or of a row's counts (`withinEdgeShare`), and
 * the events have to.
 */
export const getSessionsBreakdowns = async (
  esClient: TracedElasticsearchClient,
  params: SessionsBreakdownsParams
): Promise<SessionsBreakdowns | undefined> => {
  try {
    const response = await esClient.search(
      USAGE_SESSIONS_BREAKDOWNS_SPAN_NAME,
      sessionsBreakdownsSearch(params)
    );
    const aggregations = response.aggregations as unknown as
      | SessionsBreakdownsAggregations
      | undefined;
    return hasHits(response) && aggregations && withinEdgeShare(edgeCountsOf(aggregations))
      ? toSessionsBreakdowns(aggregations)
      : undefined;
  } catch (error) {
    // The usage route asks for the Overview's privileges, not the read of the summaries.
    if (isResponseError(error) && error.statusCode === 403) {
      return undefined;
    }
    throw error;
  }
};
