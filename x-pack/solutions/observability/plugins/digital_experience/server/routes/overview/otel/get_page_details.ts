/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { omit } from 'lodash';
import { termsQuery } from '@kbn/es-query';
import { OTEL_EVENT_NAME } from '@kbn/apm-types';
import { CORE_WEB_VITAL, CORE_WEB_VITAL_THRESHOLDS } from '../../../../common/core_web_vitals';
import { EVENT_WEB_VITAL, WEB_VITAL_VALUE } from '../../../../common/otel_data';
import { PAGE_FILTER_NAMES, type OverviewFilters } from '../../../../common/overview_filters';
import { toPagePath } from '../../../../common/sessions';
import {
  PAGE_SEGMENT_DIMENSIONS,
  PAGE_SEGMENT_VITALS,
  type ApplicationPageDetailsResponse,
  type PageSegment,
  type PageSegmentDimension,
  type PageSegmentVital,
  type PageSessionsGap,
} from '../../../../common/types/overview';
import type { VitalAggregation } from '../../../lib/helpers/web_vitals';
import { toDurationVital, toScoreVital } from '../../../lib/helpers/web_vitals';
import {
  documentFilters,
  filterFieldOf,
  filterRuntimeMappings,
} from '../../../lib/otel/overview_filters';
import {
  applicationDocuments,
  inEnvironmentFilter,
  otelSearchDefaults,
  webVital,
  webVitalNameFilter,
} from '../../../lib/otel/queries';
import { summariesCoverPeriod } from '../../../services/sessions/summaries_cover';
import type { SummariesReach } from '../../../services/sessions/summaries_reach';
import type { ApplicationSearch, ApplicationSearchParams } from '../../application_tab_route';
import { sessionScopeFilters } from '../../sessions/list_sessions';
import { canReadSummaries, summaryFilterClauses } from './summary_filters';

/** Name of the APM span that traces the web vitals search of a page. */
export const PAGE_DETAILS_SEARCH_SPAN_NAME = 'get_digital_experience_otel_page_details';

/** Name of the APM span that traces the sessions search of a page over the session summaries. */
export const PAGE_SESSIONS_SEARCH_SPAN_NAME = 'get_digital_experience_otel_page_sessions';

/**
 * The Overview's filters narrowed to one page of Top pages instead of the page filters set: the
 * page, as the page filter names it (its route, or its URL without the query string).
 */
export const filtersOfPage = (filters: OverviewFilters, page: string): OverviewFilters => ({
  ...omit(filters, PAGE_FILTER_NAMES),
  pageUrl: [{ value: page, exclude: false }],
});

/**
 * The page as the session summaries name it: a route as it is, a URL by its path, as the summaries
 * name a page without a route.
 */
export const summaryPageOf = (page: string): string =>
  page.includes('://') ? (toPagePath(page) ?? page) : page;

/** The values of each attribute a page is broken down by: those with the most measurements. */
export const PAGE_SEGMENT_CANDIDATES = 10;

/** The measurements of one vital in a segment, and those above its needs-improvement limit. */
const segmentVital = (vital: PageSegmentVital) => ({
  filter: {
    bool: { filter: [webVitalNameFilter(vital), { exists: { field: WEB_VITAL_VALUE } }] },
  },
  aggs: {
    // Compared as the vitals are stored, as floats
    poor: {
      filter: {
        range: {
          [WEB_VITAL_VALUE]: { gt: Math.fround(CORE_WEB_VITAL_THRESHOLDS[vital].needsImprovement) },
        },
      },
    },
  },
});

/** The segments of the page: each attribute's values, with their measurements of each vital. */
const segmentAggs = () =>
  Object.fromEntries(
    PAGE_SEGMENT_DIMENSIONS.map((dimension) => [
      dimension,
      {
        terms: { field: filterFieldOf(dimension), size: PAGE_SEGMENT_CANDIDATES },
        aggs: Object.fromEntries(PAGE_SEGMENT_VITALS.map((vital) => [vital, segmentVital(vital)])),
      },
    ])
  ) as Record<
    PageSegmentDimension,
    {
      terms: { field: string; size: number };
      aggs: Record<PageSegmentVital, ReturnType<typeof segmentVital>>;
    }
  >;

/** The web vitals of one page, with the measurements in each rating, like the Overview's. */
export const pageVitalsSearch = ({
  page,
  filters = {},
  environment,
  indices,
  ...application
}: ApplicationSearchParams & { page: string }) => ({
  ...otelSearchDefaults(indices.logs),
  runtime_mappings: filterRuntimeMappings(),
  query: {
    bool: {
      filter: [
        ...applicationDocuments(application),
        ...termsQuery(OTEL_EVENT_NAME, [EVENT_WEB_VITAL]),
      ],
    },
  },
  aggs: {
    page: {
      // The page filter matches a vital by its route, which every web vital of the page carries
      filter: inEnvironmentFilter(environment, documentFilters(filtersOfPage(filters, page))),
      aggs: {
        lcp: webVital(CORE_WEB_VITAL.lcp),
        inp: webVital(CORE_WEB_VITAL.inp),
        cls: webVital(CORE_WEB_VITAL.cls),
        fcp: webVital(CORE_WEB_VITAL.fcp),
        ttfb: webVital(CORE_WEB_VITAL.ttfb),
        ...segmentAggs(),
      },
    },
  },
});

/**
 * The sessions of one page from the session summaries: those that viewed it among their first
 * pages, those that started on it and those of them that bounced. Summaries written before they
 * named pages by route have none, which `withRoutes` tells from a page nobody viewed.
 */
export const pageSessionsSearch = ({
  serviceName,
  start,
  end,
  environment,
  filters = {},
  indices,
  page,
}: Pick<
  ApplicationSearchParams,
  'serviceName' | 'start' | 'end' | 'environment' | 'filters' | 'indices'
> & { page: string }) => {
  const route = summaryPageOf(page);
  return {
    index: indices.browserSessions,
    ignore_unavailable: true,
    allow_no_indices: true,
    allow_partial_search_results: false,
    size: 0,
    track_total_hits: true,
    query: {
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
    },
    aggs: {
      withRoutes: { filter: { exists: { field: 'journey_routes' } } },
      viewed: { filter: { term: { journey_routes: route } } },
      started: {
        filter: { term: { entry_route: route } },
        aggs: { bounced: { filter: { term: { bounced: true } } } },
      },
    },
  };
};

interface PageSessionsAggregations {
  withRoutes: { doc_count: number };
  viewed: { doc_count: number };
  started: { doc_count: number; bounced: { doc_count: number } };
}

interface SegmentBucket {
  key: string | number;
  lcp: { doc_count: number; poor: { doc_count: number } };
  inp: { doc_count: number; poor: { doc_count: number } };
  cls: { doc_count: number; poor: { doc_count: number } };
}

/** The segments of each attribute, from the buckets the page's search returned. */
export const toPageSegments = (
  page: Partial<Record<PageSegmentDimension, { buckets: SegmentBucket[] }>> | undefined
): Record<PageSegmentDimension, PageSegment[]> =>
  Object.fromEntries(
    PAGE_SEGMENT_DIMENSIONS.map((dimension) => [
      dimension,
      (page?.[dimension]?.buckets ?? []).map((bucket) => ({
        name: String(bucket.key),
        vitals: Object.fromEntries(
          PAGE_SEGMENT_VITALS.map((vital) => [
            vital,
            { samples: bucket[vital].doc_count, poor: bucket[vital].poor.doc_count },
          ])
        ) as PageSegment['vitals'],
      })),
    ])
  ) as Record<PageSegmentDimension, PageSegment[]>;

/** The sessions of the page, or why they are not known; never zeros that mean "unknown". */
export const toPageSessions = (
  aggregations: PageSessionsAggregations | undefined,
  total: number
): Pick<ApplicationPageDetailsResponse, 'sessions' | 'sessionsGap'> => {
  if (!aggregations) {
    return { sessions: null, sessionsGap: 'noSummaries' };
  }
  if (total > 0 && aggregations.withRoutes.doc_count === 0) {
    return { sessions: null, sessionsGap: 'summariesWithoutRoutes' };
  }
  return {
    sessions: {
      viewed: aggregations.viewed.doc_count,
      started: aggregations.started.doc_count,
      bounced: aggregations.started.bounced.doc_count,
    },
    sessionsGap: null,
  };
};

const sessionsGapOf = (
  { start, end, filters = {}, kuery }: ApplicationSearchParams,
  summaries: SummariesReach | null
): PageSessionsGap | null => {
  // The page filters of the Overview are replaced by the page; a KQL query reads single events
  if (!canReadSummaries(omit(filters, PAGE_FILTER_NAMES), kuery)) return 'unsupportedFilter';
  return summariesCoverPeriod(start, end, summaries) ? null : 'noSummaries';
};

/** A vital without measurements, for a page whose search returned none. */
const EMPTY_VITAL: VitalAggregation = {
  doc_count: 0,
  p75: { values: [{ key: 75, value: null }] },
  upToGood: { doc_count: 0 },
  upToNeedsImprovement: { doc_count: 0 },
};

/**
 * The details of one page of Top pages: its web vitals with their ratings, from the events, and its
 * sessions, from the session summaries, in the Overview's time range, environment and filters.
 */
export const getPageDetails = async ({
  esClient,
  summaries,
  page,
  ...search
}: ApplicationSearch & {
  page: string;
  /** How far the session summaries reach (`getSummariesReach`); `null` without them. */
  summaries: SummariesReach | null;
}): Promise<ApplicationPageDetailsResponse> => {
  const gap = sessionsGapOf(search, summaries);
  const [vitals, sessions] = await Promise.all([
    esClient.search(PAGE_DETAILS_SEARCH_SPAN_NAME, pageVitalsSearch({ ...search, page })),
    gap
      ? undefined
      : esClient.search(PAGE_SESSIONS_SEARCH_SPAN_NAME, pageSessionsSearch({ ...search, page })),
  ]);
  const ofPage = vitals.aggregations?.page;
  const vitalsOfPage: Record<'lcp' | 'inp' | 'cls' | 'fcp' | 'ttfb', VitalAggregation> | undefined =
    ofPage;
  const total = sessions?.hits.total;
  return {
    webVitals: {
      lcp: toDurationVital(vitalsOfPage?.lcp ?? EMPTY_VITAL),
      inp: toDurationVital(vitalsOfPage?.inp ?? EMPTY_VITAL),
      cls: toScoreVital(vitalsOfPage?.cls ?? EMPTY_VITAL),
      fcp: toDurationVital(vitalsOfPage?.fcp ?? EMPTY_VITAL),
      ttfb: toDurationVital(vitalsOfPage?.ttfb ?? EMPTY_VITAL),
    },
    segments: toPageSegments(ofPage),
    ...(gap
      ? { sessions: null, sessionsGap: gap }
      : toPageSessions(
          sessions?.aggregations,
          typeof total === 'number' ? total : (total?.value ?? 0)
        )),
  };
};
