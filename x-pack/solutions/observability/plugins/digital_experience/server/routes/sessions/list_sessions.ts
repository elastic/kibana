/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  QueryDslQueryContainer,
  SearchRequest,
  SearchResponse,
} from '@elastic/elasticsearch/lib/api/types';
import type { ElasticsearchClient } from '@kbn/core/server';
import { ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import { DEFAULT_APDEX_THRESHOLD_MS } from '../../../common/apdex';
import { CORE_WEB_VITALS } from '../../../common/core_web_vitals';
import { webExperienceRating, type ExperienceRating } from '../../../common/experience_rating';
import { partitionFilterValues, type FilterValue } from '../../../common/filter_values';
import { clusterOfIndex, type DigitalExperienceIndices } from '../../../common/indices';
import {
  ANONYMOUS_SEARCH_TERM,
  SESSIONS_LIST_MAX_FACET_LENGTHS,
  emptyWebVitals,
  type SessionListFacets,
  type SessionListKpiCounts,
  type SessionListResponse,
  type SessionSortField,
  type SessionSummary,
  type SessionsHistogramResponse,
} from '../../../common/sessions';
import { MAX_ENVIRONMENTS } from '../../lib/constants';
import {
  bucketKeys,
  facetAggregations,
  facetBuckets,
  type FacetAggregation,
  type TermsAggregation,
} from '../../lib/helpers/aggregations';
import { environmentFilter, sortEnvironments } from '../../lib/helpers/environment';
import { webExperienceQuery } from '../../lib/helpers/experience_rating';
import { numberOr, stringOrNull, totalHitsOf } from '../../lib/helpers/values';
import { sessionOverlapFilters } from '../../lib/helpers/session_overlap';
import { summarySearchQuery } from '../../lib/helpers/wildcard';
import type { SessionDocument } from '../../services/sessions/sessions_index';

/** Elasticsearch `index.max_result_window` default. */
const MAX_RESULT_WINDOW = 10_000;
const FACET_SIZE = 10;
const ENVIRONMENT_FIELD = 'environment';

export const SESSION_FACET_FIELDS = {
  browsers: 'user_agent.browser',
  os: 'user_agent.os',
  devices: 'user_agent.device',
  countries: 'geo.country_iso',
  appVersions: 'service.version',
  entryPages: 'entry_page',
} as const satisfies Record<keyof SessionListFacets, string>;

type FacetName = keyof typeof SESSION_FACET_FIELDS;

const selectableBuckets = (
  aggregation: FacetAggregation | undefined,
  name: keyof typeof SESSIONS_LIST_MAX_FACET_LENGTHS
) =>
  facetBuckets(aggregation).filter(
    ({ key }) => key.length > 0 && key.length <= SESSIONS_LIST_MAX_FACET_LENGTHS[name]
  );

/** Narrow the list and every count; unlike facets, they have no values to pick from. */
export interface SessionListFilters {
  withJsErrors?: boolean;
  withFailedRequests?: boolean;
  withFrustration?: boolean;
  /** Sessions with a recording. */
  withReplay?: boolean;
  /** Sessions with no user, which the list labels "Anonymous". */
  withoutUser?: boolean;
  /** CSS selector of an element with a frustration signal. */
  frustrationTarget?: string;
  /** Path of a page with a frustration signal. */
  frustrationPage?: string;
  /**
   * A page the session viewed, among its first `SESSIONS_JOURNEY_SIZE` pages, as Top pages names
   * it: the route the app reports, or the path of its URL without one.
   */
  visitedPage?: string;
  /** A page with a failed request in the session, as Top pages names it. */
  failedRequestPage?: string;
  /** The page the session ended on, as Top pages names it. */
  exitPage?: string;
  /** Only these sessions, by their ids, e.g. those of a step of a journey. */
  sessionIds?: string[];
  /** Inclusive lower bound of the session duration. */
  minDurationMs?: number;
  /** Exclusive upper bound of the session duration. */
  maxDurationMs?: number;
  /** Sessions with this rating at the application's Apdex threshold. */
  experience?: ExperienceRating;
}

export interface ListSessionsParams {
  serviceName: string;
  /** The application's Apdex threshold, the default when left out. */
  apdexThresholdMs?: number;
  start: string;
  end: string;
  /** All environments when left out. */
  environment?: string;
  query?: string;
  facets?: Partial<Record<FacetName, string | FilterValue[]>>;
  filters?: SessionListFilters;
  sortField: SessionSortField;
  sortDirection: 'asc' | 'desc';
  page: number;
  perPage: number;
  /** The index expressions the summaries are read from: this cluster's and the remote clusters'. */
  indices: DigitalExperienceIndices;
}

/** A summary as read back; written by the summaries task, so missing fields are defensive. */
export type StoredSessionDocument = Partial<SessionDocument>;

/** Sessions of `serviceName` and the environment that overlap the [start, end] range. */
export const sessionScopeFilters = ({
  serviceName,
  start,
  end,
  environment,
}: Pick<
  ListSessionsParams,
  'serviceName' | 'start' | 'end' | 'environment'
>): QueryDslQueryContainer[] => [
  { term: { 'service.name': serviceName } },
  ...sessionOverlapFilters({ start, end }),
  environmentFilter([ENVIRONMENT_FIELD], environment),
];

/** Sessions without a user: an empty one is not stored. */
const WITHOUT_USER: QueryDslQueryContainer = {
  bool: { must_not: { exists: { field: 'user.key' } } },
};

/**
 * Sessions with the search term anywhere in their id, user, user agent, geo or pages. The term
 * `anonymous` also lists the sessions without a user, as the table labels them, since an empty
 * value is not part of the searched values.
 */
const searchFilter = (query: string | undefined): QueryDslQueryContainer[] => {
  const term = query?.trim().toLowerCase();
  if (!term) return [];
  const matchesValues = summarySearchQuery(term);
  if (term !== ANONYMOUS_SEARCH_TERM) return [matchesValues];
  return [
    {
      bool: {
        should: [matchesValues, WITHOUT_USER],
        minimum_should_match: 1,
      },
    },
  ];
};

/**
 * The fields an entry page matches: the path the session started on, or its route, as Top pages
 * names a page, so a page of Top pages opens the sessions that started on it.
 */
const ENTRY_PAGE_FIELDS = [SESSION_FACET_FIELDS.entryPages, 'entry_route'] as const;

const matchesEntryPage = (values: string[]): QueryDslQueryContainer => ({
  bool: {
    should: ENTRY_PAGE_FIELDS.map((field) => ({ terms: { [field]: values } })),
    minimum_should_match: 1,
  },
});

const entryPageClauses = (selection: string | FilterValue[]): QueryDslQueryContainer[] => {
  if (typeof selection === 'string') return [matchesEntryPage([selection])];
  const { include, exclude } = partitionFilterValues(selection);
  return [
    ...(include.length ? [matchesEntryPage(include)] : []),
    ...(exclude.length ? [{ bool: { must_not: [matchesEntryPage(exclude)] } }] : []),
  ];
};

/**
 * A facet's values and the count of each selected value. An entry page is counted as the list
 * matches it, by its path or its route, so a route opened from Top pages isn't counted as 0.
 */
const facetAggregationsOf = (name: FacetName, selection?: string | FilterValue[]) => {
  const aggs = facetAggregations(SESSION_FACET_FIELDS[name], FACET_SIZE, selection);
  if (name !== 'entryPages' || !aggs.selected || !selection) return aggs;
  const keys = typeof selection === 'string' ? [selection] : selection.map(({ value }) => value);
  const filters = Object.fromEntries(keys.map((key) => [key, matchesEntryPage([key])]));
  return { ...aggs, selected: { filters: { filters, keyed: false } } };
};

const facetFilters = (
  facets: ListSessionsParams['facets'] = {},
  exclude?: FacetName
): QueryDslQueryContainer[] =>
  (Object.keys(SESSION_FACET_FIELDS) as FacetName[]).flatMap<QueryDslQueryContainer>((name) => {
    const selection = facets[name];
    if (name === exclude || !selection) return [];
    if (name === 'entryPages') return entryPageClauses(selection);
    const field = SESSION_FACET_FIELDS[name];
    if (typeof selection === 'string') return [{ term: { [field]: selection } }];
    const { include, exclude: excluded } = partitionFilterValues(selection);
    return [
      ...(include.length ? [{ terms: { [field]: include } }] : []),
      ...(excluded.length ? [{ bool: { must_not: [{ terms: { [field]: excluded } }] } }] : []),
    ];
  });

const atLeastOne = (field: string): QueryDslQueryContainer => ({ range: { [field]: { gte: 1 } } });
const WITH_JS_ERRORS = atLeastOne('js_error_count');
const WITH_FAILED_REQUESTS = atLeastOne('http_failed_request_count');
const WITH_FRUSTRATION = atLeastOne('frustration_count');
const WITH_REPLAY: QueryDslQueryContainer = { term: { has_replay: true } };

/** The issue the KPI tiles and the chart count sessions by; the list filters by the selected ones. */
const issueFilters = ({
  withJsErrors,
  withFailedRequests,
  withFrustration,
}: SessionListFilters = {}): QueryDslQueryContainer[] => [
  ...(withJsErrors ? [WITH_JS_ERRORS] : []),
  ...(withFailedRequests ? [WITH_FAILED_REQUESTS] : []),
  ...(withFrustration ? [WITH_FRUSTRATION] : []),
];

const sessionFilters = (
  {
    withReplay,
    withoutUser,
    frustrationTarget,
    frustrationPage,
    visitedPage,
    failedRequestPage,
    exitPage,
    sessionIds,
    minDurationMs,
    maxDurationMs,
    experience,
    ...issues
  }: SessionListFilters = {},
  {
    withIssues = true,
    apdexThresholdMs = DEFAULT_APDEX_THRESHOLD_MS,
  }: { withIssues?: boolean; apdexThresholdMs?: number } = {}
): QueryDslQueryContainer[] => [
  ...(withIssues ? issueFilters(issues) : []),
  ...(experience ? [webExperienceQuery(experience, apdexThresholdMs)] : []),
  ...(withReplay ? [WITH_REPLAY] : []),
  ...(withoutUser ? [WITHOUT_USER] : []),
  ...(frustrationTarget ? [{ term: { frustration_targets: frustrationTarget } }] : []),
  ...(frustrationPage ? [{ term: { frustration_pages: frustrationPage } }] : []),
  ...(visitedPage ? [{ term: { journey_routes: visitedPage } }] : []),
  ...(failedRequestPage ? [{ term: { failed_request_routes: failedRequestPage } }] : []),
  ...(exitPage ? [{ term: { exit_route: exitPage } }] : []),
  ...(sessionIds ? [{ terms: { 'session.id': sessionIds } }] : []),
  ...(minDurationMs !== undefined || maxDurationMs !== undefined
    ? [
        {
          range: {
            duration_ms: {
              ...(minDurationMs !== undefined ? { gte: minDurationMs } : {}),
              ...(maxDurationMs !== undefined ? { lt: maxDurationMs } : {}),
            },
          },
        },
      ]
    : []),
];

/** The listed sessions: selected filters and facets. */
const listedFilter = (
  {
    facets,
    filters,
    apdexThresholdMs,
  }: Pick<ListSessionsParams, 'facets' | 'filters' | 'apdexThresholdMs'>,
  exclude?: FacetName,
  options?: { withIssues?: boolean }
): QueryDslQueryContainer => ({
  bool: {
    filter: [
      ...sessionFilters(filters, { ...options, apdexThresholdMs }),
      ...facetFilters(facets, exclude),
    ],
  },
});

/** Keep the same denominator as issue filters are combined. */
const unselectedFilter = (
  params: Pick<ListSessionsParams, 'facets' | 'filters' | 'apdexThresholdMs'>
) => listedFilter(params, undefined, { withIssues: false });

const KPI_AGGS = {
  with_js_errors: { filter: WITH_JS_ERRORS },
  with_failed_requests: { filter: WITH_FAILED_REQUESTS },
  with_frustration: { filter: WITH_FRUSTRATION },
} as const;

/** `unmapped_type` keeps a sort on the field from failing on an index created before its mapping. */
const sortOf = ({
  sortField,
  sortDirection,
}: Pick<ListSessionsParams, 'sortField' | 'sortDirection'>): SearchRequest['sort'] => [
  {
    [sortField]:
      sortField === 'frustration_count'
        ? { order: sortDirection, unmapped_type: 'long' }
        : sortDirection,
  },
  { 'session.id': 'asc' },
];

export const buildListSessionsRequest = (params: ListSessionsParams): SearchRequest => {
  // Elasticsearch rejects `from + size` past the result window, so a later page is empty instead.
  const from = Math.min(params.page * params.perPage, MAX_RESULT_WINDOW);
  const size = Math.max(0, Math.min(params.perPage, MAX_RESULT_WINDOW - from));
  // The environment picker must still offer the other environments of this application.
  const inEnvironment = (filter: QueryDslQueryContainer): QueryDslQueryContainer =>
    params.environment
      ? { bool: { filter: [environmentFilter([ENVIRONMENT_FIELD], params.environment), filter] } }
      : filter;
  const facetAggs = Object.fromEntries(
    (Object.keys(SESSION_FACET_FIELDS) as FacetName[]).map((name) => [
      name,
      {
        // Each facet ignores its own selection so its other values stay selectable.
        filter: inEnvironment(listedFilter(params, name)),
        aggs: facetAggregationsOf(name, params.facets?.[name]),
      },
    ])
  );

  return {
    index: params.indices.browserSessions,
    ignore_unavailable: true,
    allow_no_indices: true,
    track_total_hits: true,
    from,
    size,
    sort: sortOf(params),
    query: {
      bool: {
        filter: [
          ...sessionScopeFilters({ ...params, environment: undefined }),
          ...searchFilter(params.query),
        ],
      },
    },
    post_filter: inEnvironment(listedFilter(params)),
    aggs: {
      ...facetAggs,
      environments: {
        terms: {
          field: ENVIRONMENT_FIELD,
          size: MAX_ENVIRONMENTS,
          missing: ENVIRONMENT_NOT_DEFINED_VALUE,
        },
      },
      kpis: { filter: inEnvironment(unselectedFilter(params)), aggs: KPI_AGGS },
    },
  };
};

/** Keep the previous period aligned, excluding the same unsummarized tail from both periods. */
export const previousPeriodOf = ({
  start,
  end,
  comparisonLagMs = 0,
}: Pick<ListSessionsParams, 'start' | 'end'> & { comparisonLagMs?: number }): Pick<
  ListSessionsParams,
  'start' | 'end'
> => {
  const startMs = Date.parse(start);
  return {
    start: new Date(startMs - (Date.parse(end) - startMs)).toISOString(),
    end: new Date(startMs - comparisonLagMs).toISOString(),
  };
};

export const buildPreviousKpisRequest = (
  params: ListSessionsParams,
  period: Pick<ListSessionsParams, 'start' | 'end'>
): SearchRequest => ({
  index: params.indices.browserSessions,
  ignore_unavailable: true,
  allow_no_indices: true,
  track_total_hits: true,
  size: 0,
  query: {
    bool: {
      filter: [
        ...sessionScopeFilters({ ...params, ...period }),
        ...searchFilter(params.query),
        unselectedFilter(params),
      ],
    },
  },
  aggs: KPI_AGGS,
});

/** The summary a stored document holds, found in `index`, whose cluster prefix names where it lives. */
export const toSessionSummary = (
  doc: StoredSessionDocument,
  index: string | undefined,
  apdexThresholdMs: number
): SessionSummary => {
  const webVitals = emptyWebVitals();
  for (const vital of CORE_WEB_VITALS) {
    webVitals[vital] = numberOr(doc.web_vitals?.[vital], null);
  }
  const pageViewCount = numberOr(doc.page_view_count, 0);
  return {
    sessionId: doc.session?.id ?? '',
    serviceName: doc.service?.name ?? '',
    startTime: doc.start_time ?? '',
    endTime: doc.end_time ?? '',
    durationMs: numberOr(doc.duration_ms, 0),
    eventCount: numberOr(doc.event_count, 0),
    pageViewCount,
    pageLoadCount: numberOr(doc.page_load_count, 0),
    clickCount: numberOr(doc.click_count, 0),
    jsErrorCount: numberOr(doc.js_error_count, 0),
    httpRequestCount: numberOr(doc.http_request_count, 0),
    failedRequestCount: numberOr(doc.http_failed_request_count, 0),
    frustration: {
      rageClicks: numberOr(doc.rage_click_count, 0),
      deadClicks: numberOr(doc.dead_click_count, 0),
      errorClicks: numberOr(doc.error_click_count, 0),
      total: numberOr(doc.frustration_count, 0),
    },
    bounced: doc.bounced ?? pageViewCount === 1,
    hasReplay: doc.has_replay ?? null,
    entryPage: stringOrNull(doc.entry_page),
    exitPage: stringOrNull(doc.exit_page),
    journey: Array.isArray(doc.journey) ? doc.journey : [],
    jsErrorPages: doc.js_error_pages ?? [],
    failedRequestPages: doc.failed_request_pages ?? [],
    frustrationPages: doc.frustration_pages ?? [],
    environment: stringOrNull(doc.environment),
    release: stringOrNull(doc.service?.version),
    cluster: (index && clusterOfIndex(index)) || null,
    kibanaUrl: stringOrNull(doc.kibana_url),
    user: stringOrNull(doc.user?.key),
    userAgent: {
      browser: stringOrNull(doc.user_agent?.browser),
      browserVersion: stringOrNull(doc.user_agent?.browser_version),
      os: stringOrNull(doc.user_agent?.os),
      device: stringOrNull(doc.user_agent?.device),
    },
    geo: {
      countryIso: stringOrNull(doc.geo?.country_iso),
      region: stringOrNull(doc.geo?.region),
      city: stringOrNull(doc.geo?.city),
    },
    webVitals,
    experience: webExperienceRating(
      {
        jsErrorCount: numberOr(doc.js_error_count, 0),
        rageClickCount: numberOr(doc.rage_click_count, 0),
        deadClickCount: numberOr(doc.dead_click_count, 0),
        failedRequestCount: numberOr(doc.http_failed_request_count, 0),
        loadTimeP75Ms: numberOr(doc.load_time?.p75, null),
        lcp: webVitals.lcp,
        inp: webVitals.inp,
        cls: webVitals.cls,
      },
      apdexThresholdMs
    ),
  };
};

interface DocCount {
  doc_count: number;
}

export interface KpiAggs {
  with_js_errors: DocCount;
  with_failed_requests: DocCount;
  with_frustration: DocCount;
}

export type ListSessionsAggs = Record<FacetName, FacetAggregation> & {
  kpis: DocCount & KpiAggs;
  environments?: TermsAggregation;
};

const kpiCountsOf = (
  kpis: (KpiAggs & Partial<DocCount>) | undefined,
  totalSessions: number | undefined = kpis?.doc_count
): SessionListKpiCounts => ({
  totalSessions: totalSessions ?? 0,
  sessionsWithJsErrors: kpis?.with_js_errors.doc_count ?? 0,
  sessionsWithFailedRequests: kpis?.with_failed_requests.doc_count ?? 0,
  sessionsWithFrustration: kpis?.with_frustration.doc_count ?? 0,
});

export const parseListSessionsResponse = (
  response: SearchResponse<StoredSessionDocument, ListSessionsAggs>,
  {
    page,
    perPage,
    apdexThresholdMs = DEFAULT_APDEX_THRESHOLD_MS,
  }: Pick<ListSessionsParams, 'page' | 'perPage' | 'apdexThresholdMs'>,
  previous: SearchResponse<StoredSessionDocument, KpiAggs> | undefined
): Omit<SessionListResponse, 'apdexThreshold'> => {
  const aggs = response.aggregations;

  return {
    // A summary without ids can't be opened; the task skips empty ids, so this is defensive.
    sessions: response.hits.hits.flatMap(({ _source: doc, _index: index }) =>
      doc?.session?.id && doc.service?.name ? [toSessionSummary(doc, index, apdexThresholdMs)] : []
    ),
    total: totalHitsOf(response.hits.total),
    environments: sortEnvironments(bucketKeys(aggs?.environments)),
    page,
    perPage,
    facets: {
      browsers: selectableBuckets(aggs?.browsers, 'browser'),
      os: selectableBuckets(aggs?.os, 'os'),
      devices: selectableBuckets(aggs?.devices, 'device'),
      countries: selectableBuckets(aggs?.countries, 'country'),
      appVersions: selectableBuckets(aggs?.appVersions, 'appVersion'),
      entryPages: selectableBuckets(aggs?.entryPages, 'entryPage'),
    },
    kpis: {
      ...kpiCountsOf(aggs?.kpis),
      previous: previous
        ? kpiCountsOf(previous.aggregations, totalHitsOf(previous.hits.total))
        : null,
    },
  };
};

export const listSessions = async (
  client: ElasticsearchClient,
  params: ListSessionsParams & { summariesFrom: number | null; comparisonLagMs?: number }
): Promise<Omit<SessionListResponse, 'apdexThreshold'>> => {
  const period = previousPeriodOf(params);
  const compare = params.summariesFrom !== null && Date.parse(period.start) >= params.summariesFrom;
  const [response, previous] = await Promise.all([
    client.search<StoredSessionDocument, ListSessionsAggs>(buildListSessionsRequest(params)),
    compare
      ? client.search<StoredSessionDocument, KpiAggs>(buildPreviousKpisRequest(params, period))
      : undefined,
  ]);
  return parseListSessionsResponse(response, params, previous);
};

const HISTOGRAM_TARGET_BUCKETS = 60;
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const HISTOGRAM_INTERVALS_MS = [
  10 * SECOND_MS,
  30 * SECOND_MS,
  MINUTE_MS,
  5 * MINUTE_MS,
  10 * MINUTE_MS,
  30 * MINUTE_MS,
  HOUR_MS,
  3 * HOUR_MS,
  12 * HOUR_MS,
  24 * HOUR_MS,
] as const;

/** The shortest interval that keeps the range to about 60 buckets. */
export const histogramIntervalOf = ({
  start,
  end,
}: Pick<ListSessionsParams, 'start' | 'end'>): number => {
  const rangeMs = Date.parse(end) - Date.parse(start);
  return (
    HISTOGRAM_INTERVALS_MS.find((interval) => rangeMs / interval <= HISTOGRAM_TARGET_BUCKETS) ??
    HISTOGRAM_INTERVALS_MS[HISTOGRAM_INTERVALS_MS.length - 1]
  );
};

export type SessionsHistogramParams = Omit<
  ListSessionsParams,
  'sortField' | 'sortDirection' | 'page' | 'perPage'
>;

/** Highlight the selected intersection, or technical failures when no issue is selected. */
export const buildSessionsHistogramRequest = (params: SessionsHistogramParams): SearchRequest => {
  const selected = issueFilters(params.filters);
  const interval = histogramIntervalOf(params);
  const firstBucket = Math.floor(Date.parse(params.start) / interval) * interval;
  const end = Date.parse(params.end);
  const aggs = {
    with_issues: {
      filter: {
        bool: selected.length
          ? { filter: selected }
          : { should: [WITH_JS_ERRORS, WITH_FAILED_REQUESTS], minimum_should_match: 1 },
      },
    },
  };
  return {
    index: params.indices.browserSessions,
    ignore_unavailable: true,
    allow_no_indices: true,
    size: 0,
    track_total_hits: false,
    query: {
      bool: {
        filter: [
          ...sessionScopeFilters(params),
          ...searchFilter(params.query),
          unselectedFilter(params),
        ],
      },
    },
    aggs: {
      // Count sessions already active before the first bucket without generating earlier buckets.
      already_active: {
        filter: { range: { start_time: { lt: firstBucket } } },
        aggs,
      },
      sessions_over_time: {
        date_histogram: {
          field: 'start_time',
          fixed_interval: `${interval}ms`,
          min_doc_count: 0,
          extended_bounds: { min: firstBucket, max: end },
          hard_bounds: { min: firstBucket, max: end + interval },
        },
        aggs,
      },
    },
  };
};

interface HistogramCounts extends DocCount {
  with_issues: DocCount;
}

interface HistogramAggs {
  already_active: HistogramCounts;
  sessions_over_time: {
    buckets: Array<HistogramCounts & { key: number }>;
  };
}

export const getSessionsHistogram = async (
  client: ElasticsearchClient,
  params: SessionsHistogramParams
): Promise<SessionsHistogramResponse> => {
  const response = await client.search<StoredSessionDocument, HistogramAggs>(
    buildSessionsHistogramRequest(params)
  );
  const active = response.aggregations?.already_active;
  return {
    intervalMs: histogramIntervalOf(params),
    buckets: (response.aggregations?.sessions_over_time.buckets ?? []).map((bucket, index) => ({
      timestamp: bucket.key,
      sessions: bucket.doc_count + (index === 0 && active ? active.doc_count : 0),
      withIssues:
        bucket.with_issues.doc_count + (index === 0 && active ? active.with_issues.doc_count : 0),
    })),
  };
};
