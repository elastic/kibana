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
import { CORE_WEB_VITALS } from '../../../common/core_web_vitals';
import { clusterOfIndex, type DigitalExperienceIndices } from '../../../common/indices';
import {
  ANONYMOUS_SEARCH_TERM,
  emptyWebVitals,
  type SessionListFacets,
  type SessionListKpiCounts,
  type SessionListResponse,
  type SessionSortField,
  type SessionSummary,
  type SessionsHistogramResponse,
} from '../../../common/sessions';
import { bucketCounts, type CountedTermsAggregation } from '../../lib/helpers/aggregations';
import { environmentFilter } from '../../lib/helpers/environment';
import { numberOr, stringOrNull, totalHitsOf } from '../../lib/helpers/values';
import { sessionOverlapFilters } from '../../lib/helpers/session_overlap';
import type { SessionDocument } from '../../services/sessions/sessions_index';

/** Elasticsearch `index.max_result_window` default. */
const MAX_RESULT_WINDOW = 10_000;
const FACET_SIZE = 10;
const ENVIRONMENT_FIELD = 'environment';

export const SESSION_FACET_FIELDS = {
  browsers: 'user_agent.browser',
  os: 'user_agent.os',
  countries: 'geo.country_iso',
  entryPages: 'entry_page',
} as const satisfies Record<keyof SessionListFacets, string>;

type FacetName = keyof typeof SESSION_FACET_FIELDS;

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
  /** Inclusive lower bound of the session duration. */
  minDurationMs?: number;
  /** Exclusive upper bound of the session duration. */
  maxDurationMs?: number;
}

export interface ListSessionsParams {
  serviceName: string;
  start: string;
  end: string;
  /** All environments when left out. */
  environment?: string;
  query?: string;
  facets?: Partial<Record<FacetName, string>>;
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

const escapeWildcard = (value: string): string => value.replace(/[\\*?]/g, '\\$&');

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
  const matchesValues: QueryDslQueryContainer = {
    wildcard: { search: { value: `*${escapeWildcard(term)}*` } },
  };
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

const facetFilters = (
  facets: ListSessionsParams['facets'] = {},
  exclude?: FacetName
): QueryDslQueryContainer[] =>
  (Object.keys(SESSION_FACET_FIELDS) as FacetName[])
    .filter((name) => name !== exclude && facets[name])
    .map((name) => ({ term: { [SESSION_FACET_FIELDS[name]]: facets[name] } }));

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
    minDurationMs,
    maxDurationMs,
    ...issues
  }: SessionListFilters = {},
  { withIssues = true }: { withIssues?: boolean } = {}
): QueryDslQueryContainer[] => [
  ...(withIssues ? issueFilters(issues) : []),
  ...(withReplay ? [WITH_REPLAY] : []),
  ...(withoutUser ? [WITHOUT_USER] : []),
  ...(frustrationTarget ? [{ term: { frustration_targets: frustrationTarget } }] : []),
  ...(frustrationPage ? [{ term: { frustration_pages: frustrationPage } }] : []),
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
  { facets, filters }: Pick<ListSessionsParams, 'facets' | 'filters'>,
  exclude?: FacetName,
  options?: { withIssues?: boolean }
): QueryDslQueryContainer => ({
  bool: { filter: [...sessionFilters(filters, options), ...facetFilters(facets, exclude)] },
});

/**
 * The sessions the KPI tiles count: those the list's search and filters keep, but for the issue
 * filters, so that a tile keeps showing what selecting each of the others would list.
 */
const unselectedFilter = (params: Pick<ListSessionsParams, 'facets' | 'filters'>) =>
  listedFilter(params, undefined, { withIssues: false });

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
  const facetAggs = Object.fromEntries(
    (Object.keys(SESSION_FACET_FIELDS) as FacetName[]).map((name) => [
      name,
      {
        // Each facet ignores its own selection so its other values stay selectable.
        filter: listedFilter(params, name),
        aggs: { values: { terms: { field: SESSION_FACET_FIELDS[name], size: FACET_SIZE } } },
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
    query: { bool: { filter: [...sessionScopeFilters(params), ...searchFilter(params.query)] } },
    post_filter: listedFilter(params),
    aggs: {
      ...facetAggs,
      kpis: { filter: unselectedFilter(params), aggs: KPI_AGGS },
    },
  };
};

/** The period before `start` to `end`, as long: what the KPI tiles compare to. */
export const previousPeriodOf = ({
  start,
  end,
}: Pick<ListSessionsParams, 'start' | 'end'>): Pick<ListSessionsParams, 'start' | 'end'> => {
  const startMs = Date.parse(start);
  return {
    start: new Date(startMs - (Date.parse(end) - startMs)).toISOString(),
    end: new Date(startMs).toISOString(),
  };
};

export const buildPreviousKpisRequest = (params: ListSessionsParams): SearchRequest => ({
  index: params.indices.browserSessions,
  ignore_unavailable: true,
  allow_no_indices: true,
  track_total_hits: true,
  size: 0,
  query: {
    bool: {
      filter: [
        ...sessionScopeFilters({ ...params, ...previousPeriodOf(params) }),
        ...searchFilter(params.query),
        unselectedFilter(params),
      ],
    },
  },
  aggs: KPI_AGGS,
});

/** The summary a stored document holds, found in `index`, whose cluster prefix names where it lives. */
export const toSessionSummary = (doc: StoredSessionDocument, index?: string): SessionSummary => {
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
  };
};

interface FacetAggregation {
  values: CountedTermsAggregation;
}

interface DocCount {
  doc_count: number;
}

export interface KpiAggs {
  with_js_errors: DocCount;
  with_failed_requests: DocCount;
  with_frustration: DocCount;
}

export type ListSessionsAggs = Record<FacetName, FacetAggregation> & { kpis: DocCount & KpiAggs };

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
  { page, perPage }: Pick<ListSessionsParams, 'page' | 'perPage'>,
  previous: SearchResponse<StoredSessionDocument, KpiAggs> | undefined
): SessionListResponse => {
  const aggs = response.aggregations;

  return {
    // A summary without ids can't be opened; the task skips empty ids, so this is defensive.
    sessions: response.hits.hits.flatMap(({ _source: doc, _index: index }) =>
      doc?.session?.id && doc.service?.name ? [toSessionSummary(doc, index)] : []
    ),
    total: totalHitsOf(response.hits.total),
    page,
    perPage,
    facets: {
      browsers: bucketCounts(aggs?.browsers.values),
      os: bucketCounts(aggs?.os.values),
      countries: bucketCounts(aggs?.countries.values),
      entryPages: bucketCounts(aggs?.entryPages.values),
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
  params: ListSessionsParams
): Promise<SessionListResponse> => {
  const [response, previous] = await Promise.all([
    client.search<StoredSessionDocument, ListSessionsAggs>(buildListSessionsRequest(params)),
    client.search<StoredSessionDocument, KpiAggs>(buildPreviousKpisRequest(params)),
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

/**
 * The chart's sessions by start time. It counts the sessions the list's search and filters keep,
 * but for the issue filters: those mark the bars' share with issues instead (any of the three
 * signals when none is selected), so the bars still show the sessions around them.
 */
export const buildSessionsHistogramRequest = (params: SessionsHistogramParams): SearchRequest => {
  const { filters } = params;
  const selected = issueFilters(filters);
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
      sessions_over_time: {
        date_histogram: {
          field: 'start_time',
          fixed_interval: `${histogramIntervalOf(params)}ms`,
          min_doc_count: 0,
          extended_bounds: { min: Date.parse(params.start), max: Date.parse(params.end) },
          // A session that started before the range is in it, but its bucket is not. The upper
          // bound is a bucket's start, so the one that holds the end of the range stays.
          hard_bounds: {
            min: Date.parse(params.start),
            max: Date.parse(params.end) + histogramIntervalOf(params),
          },
        },
        aggs: {
          with_issues: {
            filter:
              selected.length > 0
                ? { bool: { filter: selected } }
                : {
                    bool: {
                      should: [WITH_JS_ERRORS, WITH_FAILED_REQUESTS, WITH_FRUSTRATION],
                      minimum_should_match: 1,
                    },
                  },
          },
        },
      },
    },
  };
};

interface HistogramAggs {
  sessions_over_time: {
    buckets: Array<{ key: number; doc_count: number; with_issues: DocCount }>;
  };
}

export const getSessionsHistogram = async (
  client: ElasticsearchClient,
  params: SessionsHistogramParams
): Promise<SessionsHistogramResponse> => {
  const response = await client.search<StoredSessionDocument, HistogramAggs>(
    buildSessionsHistogramRequest(params)
  );
  return {
    intervalMs: histogramIntervalOf(params),
    buckets: (response.aggregations?.sessions_over_time.buckets ?? []).map((bucket) => ({
      timestamp: bucket.key,
      sessions: bucket.doc_count,
      withIssues: bucket.with_issues.doc_count,
    })),
  };
};
