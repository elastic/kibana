/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import type { TracedElasticsearchClient } from '@kbn/traced-es-client';
import { ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import {
  mobileExperienceRating,
  type ExperienceRating,
} from '../../../../common/experience_rating';
import { clusterOfIndex, type DigitalExperienceIndices } from '../../../../common/indices';
import type { MobileFilters } from '../../../../common/mobile/mobile_filters';
import type {
  MobileSessionListKpiCounts,
  MobileSessionListResponse,
  MobileSessionSortField,
  MobileSessionSummary,
  MobileSessionsHistogramResponse,
} from '../../../../common/mobile/sessions';
import type { MobilePlatform } from '../../../../common/types/applications';
import { MAX_ENVIRONMENTS } from '../../../lib/constants';
import {
  mobileExperienceAggregation,
  mobileExperienceQuery,
} from '../../../lib/helpers/experience_rating';
import { bucketKeys, type TermsAggregation } from '../../../lib/helpers/aggregations';
import { environmentFilter, sortEnvironments } from '../../../lib/helpers/environment';
import { sessionOverlapFilters } from '../../../lib/helpers/session_overlap';
import { numberOr, stringOrNull, totalHitsOf } from '../../../lib/helpers/values';
import { containsQuery, summarySearchQuery } from '../../../lib/helpers/wildcard';
import { mobileFilterClauses } from '../../../lib/mobile/summary_queries';
import type { MobileSessionDocument } from '../../../services/sessions/mobile_sessions_index';
import { histogramIntervalOf, previousPeriodOf } from '../../sessions/list_sessions';
import { getMobileSessionFilterOptions } from '../get_mobile_filter_options';

const MAX_RESULT_WINDOW = 10_000;
const ENVIRONMENT_FIELD = 'environment';

export type StoredMobileSessionDocument = Partial<MobileSessionDocument>;

export interface MobileSessionListIssueFilters {
  /** Only the sessions with this rating. */
  experience?: ExperienceRating;
  withCrashes?: boolean;
  withFreezes?: boolean;
  withErrors?: boolean;
  withFailedRequests?: boolean;
  includeBackground?: boolean;
  minDurationMs?: number;
  maxDurationMs?: number;
}

export interface ListMobileSessionsParams {
  serviceName: string;
  start: number;
  end: number;
  environment?: string;
  filters?: MobileFilters;
  kuery?: estypes.QueryDslQueryContainer;
  issueFilters?: MobileSessionListIssueFilters;
  sortField: MobileSessionSortField;
  sortDirection: 'asc' | 'desc';
  page: number;
  perPage: number;
  indices: DigitalExperienceIndices;
}

export type MobileSessionsHistogramParams = Omit<
  ListMobileSessionsParams,
  'sortField' | 'sortDirection' | 'page' | 'perPage'
>;

const WITH_CRASHES: estypes.QueryDslQueryContainer = {
  range: { crash_count: { gt: 0 } },
};

const WITH_FREEZES: estypes.QueryDslQueryContainer = {
  bool: {
    should: [{ range: { anr_count: { gt: 0 } } }, { range: { hang_count: { gt: 0 } } }],
    minimum_should_match: 1,
  },
};

const WITH_ERRORS: estypes.QueryDslQueryContainer = {
  range: { exception_count: { gt: 0 } },
};

const WITH_FAILED_REQUESTS: estypes.QueryDslQueryContainer = {
  range: { http_failed_request_count: { gt: 0 } },
};

const BACKGROUND_ONLY: estypes.QueryDslQueryContainer = {
  term: { background_only: true },
};

const NOT_BACKGROUND_ONLY: estypes.QueryDslQueryContainer = {
  bool: { must_not: [BACKGROUND_ONLY] },
};

/**
 * Matches a term anywhere in `search` and `app.installation_id`. The second only serves summaries
 * built before the install ID went into `search`, and scans a keyword field, so it goes when a
 * version bump rebuilds them.
 */
const searchClause = (term: string): estypes.QueryDslQueryContainer => ({
  bool: {
    should: [
      summarySearchQuery(term),
      containsQuery('app.installation_id', term.trim().toLowerCase()),
    ],
    minimum_should_match: 1,
  },
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * A KQL term with no field, e.g. `maya`, translates to a `multi_match` that reads every field, so
 * it only finds a whole value. The sessions are looked up by part of an ID, an address or a device
 * name, so each such term searches like the lookup of the session list does instead: anywhere in
 * the session's identifying values, whatever the case. Terms that name a field are left alone.
 */
export const withFreeTextTerms = (
  query: estypes.QueryDslQueryContainer
): estypes.QueryDslQueryContainer => {
  const rewrite = (node: unknown): unknown => {
    if (Array.isArray(node)) {
      return node.map(rewrite);
    }
    if (!isRecord(node)) {
      return node;
    }
    const { multi_match: multiMatch } = node;
    if (
      isRecord(multiMatch) &&
      !('fields' in multiMatch) &&
      typeof multiMatch.query === 'string' &&
      multiMatch.query.trim() !== ''
    ) {
      return searchClause(multiMatch.query);
    }
    return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, rewrite(value)]));
  };
  return rewrite(query) as estypes.QueryDslQueryContainer;
};

const issueClauses = (
  filters?: MobileSessionListIssueFilters
): estypes.QueryDslQueryContainer[] => [
  ...(filters?.withCrashes ? [WITH_CRASHES] : []),
  ...(filters?.withFreezes ? [WITH_FREEZES] : []),
  ...(filters?.withErrors ? [WITH_ERRORS] : []),
  ...(filters?.withFailedRequests ? [WITH_FAILED_REQUESTS] : []),
];

const durationClauses = (
  filters?: MobileSessionListIssueFilters
): estypes.QueryDslQueryContainer[] => {
  const { minDurationMs, maxDurationMs } = filters ?? {};
  if (minDurationMs === undefined && maxDurationMs === undefined) return [];
  return [
    {
      range: {
        duration_ms: {
          ...(minDurationMs !== undefined ? { gte: minDurationMs } : {}),
          ...(maxDurationMs !== undefined ? { lt: maxDurationMs } : {}),
        },
      },
    },
  ];
};

const backgroundClauses = (
  filters?: MobileSessionListIssueFilters
): estypes.QueryDslQueryContainer[] => (filters?.includeBackground ? [] : [NOT_BACKGROUND_ONLY]);

const mobileSessionScopeFilters = ({
  serviceName,
  start,
  end,
  environment,
  filters,
  kuery,
}: Pick<
  ListMobileSessionsParams,
  'serviceName' | 'start' | 'end' | 'environment' | 'filters' | 'kuery'
>): estypes.QueryDslQueryContainer[] => [
  { term: { 'service.name': serviceName } },
  ...sessionOverlapFilters({
    start: new Date(start).toISOString(),
    end: new Date(end).toISOString(),
  }),
  ...mobileFilterClauses(filters),
  ...(kuery ? [withFreeTextTerms(kuery)] : []),
  environmentFilter([ENVIRONMENT_FIELD], environment),
];

const nonIssueFilter = (
  issueFilters?: MobileSessionListIssueFilters,
  { withBackgroundExclusion = true } = {}
): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [
      ...durationClauses(issueFilters),
      ...(withBackgroundExclusion ? backgroundClauses(issueFilters) : []),
    ],
  },
});

const experienceClauses = (
  filters?: MobileSessionListIssueFilters
): estypes.QueryDslQueryContainer[] =>
  filters?.experience ? [mobileExperienceQuery(filters.experience)] : [];

const listedFilter = (
  issueFilters?: MobileSessionListIssueFilters
): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [
      ...durationClauses(issueFilters),
      ...backgroundClauses(issueFilters),
      ...issueClauses(issueFilters),
      ...experienceClauses(issueFilters),
    ],
  },
});

const KPI_AGGS = {
  total_users: { cardinality: { field: 'app.installation_id' } },
  with_crashes: { filter: WITH_CRASHES },
  with_freezes: { filter: WITH_FREEZES },
  with_errors: { filter: WITH_ERRORS },
  with_failed_requests: { filter: WITH_FAILED_REQUESTS },
} as const;

interface DocCount {
  doc_count: number;
}

interface CardinalityAgg {
  value: number;
}

interface ExperienceAgg {
  buckets?: Partial<Record<ExperienceRating, DocCount>>;
}

interface MobileKpiAggs {
  experience?: ExperienceAgg;
  total_users?: CardinalityAgg;
  with_crashes?: DocCount;
  with_freezes?: DocCount;
  with_errors?: DocCount;
  with_failed_requests?: DocCount;
}

interface ListMobileSessionsAggs {
  environments?: TermsAggregation;
  kpis?: DocCount & MobileKpiAggs;
  background_only_hidden?: DocCount;
}

const kpiCountsOf = (
  aggs: (Partial<DocCount> & MobileKpiAggs) | undefined,
  totalSessions = aggs?.doc_count ?? 0
): MobileSessionListKpiCounts => ({
  totalSessions,
  totalUsers: aggs?.total_users?.value ?? 0,
  sessionsWithCrashes: aggs?.with_crashes?.doc_count ?? 0,
  sessionsWithFreezes: aggs?.with_freezes?.doc_count ?? 0,
  sessionsWithErrors: aggs?.with_errors?.doc_count ?? 0,
  sessionsWithFailedRequests: aggs?.with_failed_requests?.doc_count ?? 0,
});

const experienceCountsOf = (agg?: ExperienceAgg): Record<ExperienceRating, number> => ({
  good: agg?.buckets?.good?.doc_count ?? 0,
  tolerating: agg?.buckets?.tolerating?.doc_count ?? 0,
  frustrated: agg?.buckets?.frustrated?.doc_count ?? 0,
});

const averageOf = (bucket?: { sum_ms?: number; count?: number }): number | null => {
  const count = numberOr(bucket?.count, 0);
  if (count <= 0) return null;
  const sum = numberOr(bucket?.sum_ms, 0);
  return sum / count;
};

const platformOfDoc = (platform: unknown): MobilePlatform | null =>
  platform === 'android' || platform === 'ios' ? platform : null;

/** Maps a stored mobile session summary document into the API response shape. */
export const toMobileSessionSummary = (
  doc: StoredMobileSessionDocument,
  index?: string
): MobileSessionSummary => ({
  experience: mobileExperienceRating({
    nativeCrashCount: numberOr(doc.native_crash_count, 0),
    perceivedAnrCount: numberOr(doc.perceived_anr_count, 0),
    hangCount: numberOr(doc.hang_count, 0),
    exceptionCount: numberOr(doc.exception_count, 0),
    failedRequestCount: numberOr(doc.http_failed_request_count, 0),
    coldStartAvgMs: averageOf(doc.app_start?.cold),
  }),
  sessionId: doc.session?.id ?? '',
  serviceName: doc.service?.name ?? '',
  startTime: doc.start_time ?? '',
  endTime: doc.end_time ?? '',
  durationMs: numberOr(doc.duration_ms, 0),
  eventCount: numberOr(doc.event_count, 0),
  crashCount: numberOr(doc.crash_count, 0),
  nativeCrashCount: numberOr(doc.native_crash_count, 0),
  exceptionCount: numberOr(doc.exception_count, 0),
  anrCount: numberOr(doc.anr_count, 0),
  perceivedAnrCount: numberOr(doc.perceived_anr_count, 0),
  hangCount: numberOr(doc.hang_count, 0),
  coldStartAvgMs: averageOf(doc.app_start?.cold),
  warmStartAvgMs: averageOf(doc.app_start?.warm),
  screenViewCount: numberOr(doc.screen_view_count, 0),
  screenNames: Array.isArray(doc.screen_names) ? doc.screen_names : [],
  tapCount: numberOr(doc.tap_count, 0),
  httpRequestCount: numberOr(doc.http_request_count, 0),
  failedRequestCount: numberOr(doc.http_failed_request_count, 0),
  httpRequestAvgMs: averageOf(doc.http_request_duration),
  backgroundOnly: doc.background_only === true,
  platform: platformOfDoc(doc.platform),
  environment: stringOrNull(doc.environment),
  cluster: (index && clusterOfIndex(index)) || null,
  kibanaUrl: stringOrNull(doc.kibana_url),
  user: stringOrNull(doc.user?.key),
  installationId: stringOrNull(doc.app?.installation_id),
  release: stringOrNull(doc.app?.version),
  buildId: stringOrNull(doc.app?.build_id),
  deviceModel: stringOrNull(doc.device?.model),
  deviceManufacturer: stringOrNull(doc.device?.manufacturer),
  osName: stringOrNull(doc.os?.name),
  osVersion: stringOrNull(doc.os?.version),
  connectionType: stringOrNull(doc.network?.connection_type),
  geo: {
    countryIso: stringOrNull(doc.geo?.country_iso),
    region: stringOrNull(doc.geo?.region),
    city: stringOrNull(doc.geo?.city),
  },
});

export const buildListMobileSessionsRequest = (
  params: ListMobileSessionsParams
): estypes.SearchRequest => {
  const from = Math.min(params.page * params.perPage, MAX_RESULT_WINDOW);
  const size = Math.max(0, Math.min(params.perPage, MAX_RESULT_WINDOW - from));
  const inEnvironment = (filter: estypes.QueryDslQueryContainer): estypes.QueryDslQueryContainer =>
    params.environment
      ? { bool: { filter: [environmentFilter([ENVIRONMENT_FIELD], params.environment), filter] } }
      : filter;

  return {
    index: params.indices.mobileSessions,
    ignore_unavailable: true,
    allow_no_indices: true,
    track_total_hits: true,
    from,
    size,
    sort: [{ [params.sortField]: params.sortDirection }, { 'session.id': 'asc' }],
    query: {
      bool: {
        filter: mobileSessionScopeFilters({ ...params, environment: undefined }),
      },
    },
    post_filter: inEnvironment(listedFilter(params.issueFilters)),
    aggs: {
      environments: {
        terms: {
          field: ENVIRONMENT_FIELD,
          size: MAX_ENVIRONMENTS,
          missing: ENVIRONMENT_NOT_DEFINED_VALUE,
        },
      },
      kpis: {
        filter: inEnvironment(nonIssueFilter(params.issueFilters)),
        aggs: { ...KPI_AGGS, experience: mobileExperienceAggregation() },
      },
      background_only_hidden: {
        filter: inEnvironment({
          bool: {
            filter: [
              nonIssueFilter(params.issueFilters, { withBackgroundExclusion: false }),
              BACKGROUND_ONLY,
            ],
          },
        }),
      },
    },
  };
};

export const buildPreviousMobileKpisRequest = (
  params: ListMobileSessionsParams,
  period: { start: string; end: string }
): estypes.SearchRequest => ({
  index: params.indices.mobileSessions,
  ignore_unavailable: true,
  allow_no_indices: true,
  track_total_hits: true,
  size: 0,
  query: {
    bool: {
      filter: [
        ...mobileSessionScopeFilters({
          ...params,
          start: Date.parse(period.start),
          end: Date.parse(period.end),
        }),
        nonIssueFilter(params.issueFilters),
      ],
    },
  },
  aggs: KPI_AGGS,
});

export const listMobileSessions = async (
  client: ElasticsearchClient,
  esClient: TracedElasticsearchClient,
  params: ListMobileSessionsParams & {
    summariesFrom: number | null;
    isPartial: boolean;
  }
): Promise<MobileSessionListResponse> => {
  const period = previousPeriodOf({
    start: new Date(params.start).toISOString(),
    end: new Date(params.end).toISOString(),
  });
  const compare = params.summariesFrom !== null && Date.parse(period.start) >= params.summariesFrom;

  const [response, previous, filterOptions] = await Promise.all([
    client.search<StoredMobileSessionDocument, ListMobileSessionsAggs>(
      buildListMobileSessionsRequest(params)
    ),
    compare
      ? client.search<StoredMobileSessionDocument, MobileKpiAggs>(
          buildPreviousMobileKpisRequest(params, period)
        )
      : undefined,
    getMobileSessionFilterOptions({
      esClient,
      indices: params.indices,
      filters: {
        serviceName: params.serviceName,
        filters: params.filters ?? {},
        ...(params.kuery ? { kuery: withFreeTextTerms(params.kuery) } : {}),
      },
      start: params.start,
      end: params.end,
      environment: params.environment,
    }),
  ]);

  const aggs = response.aggregations;
  return {
    sessions: response.hits.hits.flatMap(({ _source: doc, _index: index }) =>
      doc?.session?.id && doc.service?.name ? [toMobileSessionSummary(doc, index)] : []
    ),
    total: totalHitsOf(response.hits.total),
    environments: sortEnvironments(bucketKeys(aggs?.environments)),
    page: params.page,
    perPage: params.perPage,
    filterOptions,
    kpis: {
      ...kpiCountsOf(aggs?.kpis),
      experienceCounts: experienceCountsOf(aggs?.kpis?.experience),
      previous: previous
        ? kpiCountsOf(previous.aggregations, totalHitsOf(previous.hits.total))
        : null,
      backgroundOnlyHidden: params.issueFilters?.includeBackground
        ? 0
        : (aggs?.background_only_hidden?.doc_count ?? 0),
    },
    isPartial: params.isPartial,
  };
};

export const buildMobileSessionsHistogramRequest = (
  params: MobileSessionsHistogramParams
): estypes.SearchRequest => {
  const startIso = new Date(params.start).toISOString();
  const endIso = new Date(params.end).toISOString();
  const selected = issueClauses(params.issueFilters);
  const interval = histogramIntervalOf({ start: startIso, end: endIso });
  const firstBucket = Math.floor(params.start / interval) * interval;
  const aggs = {
    with_issues: {
      filter: {
        bool: selected.length
          ? { filter: selected }
          : {
              should: [WITH_CRASHES, WITH_FREEZES, WITH_ERRORS, WITH_FAILED_REQUESTS],
              minimum_should_match: 1,
            },
      },
    },
  };

  return {
    index: params.indices.mobileSessions,
    ignore_unavailable: true,
    allow_no_indices: true,
    size: 0,
    track_total_hits: false,
    query: {
      bool: {
        filter: [
          ...mobileSessionScopeFilters(params),
          nonIssueFilter(params.issueFilters),
          // A rating narrows the chart as a duration does; the issues only set which sessions it marks.
          ...experienceClauses(params.issueFilters),
        ],
      },
    },
    aggs: {
      already_active: {
        filter: { range: { start_time: { lt: firstBucket } } },
        aggs,
      },
      sessions_over_time: {
        date_histogram: {
          field: 'start_time',
          fixed_interval: `${interval}ms`,
          min_doc_count: 0,
          extended_bounds: { min: firstBucket, max: params.end },
          hard_bounds: { min: firstBucket, max: params.end + interval },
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

export const getMobileSessionsHistogram = async (
  client: ElasticsearchClient,
  params: MobileSessionsHistogramParams
): Promise<MobileSessionsHistogramResponse> => {
  const startIso = new Date(params.start).toISOString();
  const endIso = new Date(params.end).toISOString();
  const response = await client.search<StoredMobileSessionDocument, HistogramAggs>(
    buildMobileSessionsHistogramRequest(params)
  );
  const active = response.aggregations?.already_active;
  return {
    intervalMs: histogramIntervalOf({ start: startIso, end: endIso }),
    buckets: (response.aggregations?.sessions_over_time.buckets ?? []).map((bucket, index) => ({
      timestamp: bucket.key,
      sessions: bucket.doc_count + (index === 0 && active ? active.doc_count : 0),
      withIssues:
        bucket.with_issues.doc_count + (index === 0 && active ? active.with_issues.doc_count : 0),
    })),
  };
};
