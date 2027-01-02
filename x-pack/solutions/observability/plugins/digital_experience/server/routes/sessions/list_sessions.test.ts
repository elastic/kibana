/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES, resolveIndices } from '../../../common/indices';
import type { SearchResponse } from '@elastic/elasticsearch/lib/api/types';
import { ENVIRONMENT_ALL_VALUE, ENVIRONMENT_NOT_DEFINED_VALUE } from '@kbn/apm-types';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { omit } from 'lodash';
import { DEFAULT_APDEX_THRESHOLD_MS } from '../../../common/apdex';
import { emptyFrustration } from '../../../common/frustration';
import { webExperienceQuery } from '../../lib/helpers/experience_rating';
import { SESSIONS_INDEX_PATTERN } from '../../../common/sessions';
import {
  buildListSessionsRequest,
  buildPreviousKpisRequest,
  buildSessionsHistogramRequest,
  getSessionsHistogram,
  histogramIntervalOf,
  listSessions,
  parseListSessionsResponse,
  previousPeriodOf,
  toSessionSummary,
  type KpiAggs,
  type ListSessionsAggs,
  type ListSessionsParams,
  type StoredSessionDocument,
} from './list_sessions';

const baseParams: ListSessionsParams = {
  indices: LOCAL_INDICES,
  serviceName: 'checkout-web',
  start: '2026-10-20T00:00:00.000Z',
  end: '2026-10-21T00:00:00.000Z',
  sortField: 'start_time',
  sortDirection: 'desc',
  page: 0,
  perPage: 25,
};

const scopeFilters = [
  { term: { 'service.name': 'checkout-web' } },
  { range: { start_time: { lte: baseParams.end } } },
  { range: { end_time: { gte: baseParams.start } } },
];

const sessionDoc: StoredSessionDocument = {
  session: { id: 'abc', sampling_rate: 1 },
  service: { name: 'checkout-web' },
  start_time: '2026-10-20T10:00:00.000Z',
  end_time: '2026-10-20T10:05:00.000Z',
  duration_ms: 300_000,
  event_count: 42,
  page_view_count: 3,
  page_load_count: 1,
  click_count: 7,
  js_error_count: 2,
  http_request_count: 12,
  http_failed_request_count: 1,
  bounced: false,
  entry_page: '/',
  exit_page: '/cart',
  journey: ['/', '/products', '/cart'],
  environment: 'production',
  user: { key: 'jane@example.com' },
  user_agent: { browser: 'Chrome', browser_version: '130', os: 'macOS', device: null },
  geo: { country_iso: 'NL', region: 'North Holland', city: 'Amsterdam' },
  web_vitals: { lcp: 1800, inp: null, cls: 0.05, fcp: null, ttfb: null },
  search: ['abc', 'jane@example.com', 'chrome', 'macos', 'nl', '/', '/products', '/cart'],
};

const searchResponse = <TAggs = ListSessionsAggs>(
  overrides: Partial<SearchResponse<StoredSessionDocument, TAggs>> = {}
): SearchResponse<StoredSessionDocument, TAggs> => ({
  took: 1,
  timed_out: false,
  _shards: { total: 1, successful: 1, failed: 0 },
  hits: { total: { value: 0, relation: 'eq' }, hits: [] },
  ...overrides,
});

describe('buildListSessionsRequest', () => {
  it('reads the summaries of the remote clusters of the settings too', () => {
    const request = buildListSessionsRequest({
      ...baseParams,
      indices: resolveIndices(['eu-west']),
    });

    expect(request.index).toBe(
      'digital-experience-sessions-browser-*,eu-west:digital-experience-sessions-browser-*'
    );
  });

  it('scopes to the application, all its environments and sessions overlapping the range', () => {
    const request = buildListSessionsRequest(baseParams);
    expect(request).toEqual(
      expect.objectContaining({
        index: SESSIONS_INDEX_PATTERN,
        ignore_unavailable: true,
        allow_no_indices: true,
        track_total_hits: true,
      })
    );
    expect(request.query?.bool?.filter).toEqual([...scopeFilters, { match_all: {} }]);
  });

  it.each([undefined, ENVIRONMENT_ALL_VALUE])('reads every environment for %s', (environment) => {
    expect(buildListSessionsRequest({ ...baseParams, environment }).query?.bool?.filter).toEqual([
      ...scopeFilters,
      { match_all: {} },
    ]);
  });

  it('keeps other environments available while scoping hits, facets and KPIs', () => {
    const request = buildListSessionsRequest({ ...baseParams, environment: 'production' });
    expect(request.query?.bool?.filter).toEqual([...scopeFilters, { match_all: {} }]);
    expect(request.aggs?.environments.terms).toMatchObject({
      field: 'environment',
      missing: ENVIRONMENT_NOT_DEFINED_VALUE,
    });
    const filter = {
      bool: { should: [{ term: { environment: 'production' } }], minimum_should_match: 1 },
    };
    for (const scoped of [
      request.post_filter,
      request.aggs?.browsers.filter,
      request.aggs?.kpis.filter,
    ]) {
      expect(scoped?.bool?.filter).toContainEqual(filter);
    }
  });

  it('reads the sessions without an environment for "Not defined"', () => {
    const request = buildListSessionsRequest({
      ...baseParams,
      environment: ENVIRONMENT_NOT_DEFINED_VALUE,
    });

    expect(request.post_filter?.bool?.filter).toContainEqual({
      bool: {
        should: [
          { term: { 'service.environment': ENVIRONMENT_NOT_DEFINED_VALUE } },
          { bool: { must_not: [{ exists: { field: 'environment' } }] } },
        ],
        minimum_should_match: 1,
      },
    });
  });

  it('sorts with a session.id tiebreaker and paginates', () => {
    const request = buildListSessionsRequest({
      ...baseParams,
      sortField: 'js_error_count',
      sortDirection: 'asc',
      page: 2,
      perPage: 10,
    });
    expect(request.sort).toEqual([{ js_error_count: 'asc' }, { 'session.id': 'asc' }]);
    expect(request.from).toBe(20);
    expect(request.size).toBe(10);
  });

  it('never requests past the max result window', () => {
    const request = buildListSessionsRequest({ ...baseParams, page: 1000, perPage: 100 });
    // Elasticsearch rejects `from + size` past the window, so `from` is capped too.
    expect(request.from).toBe(10_000);
    expect(request.size).toBe(0);
    const lastPage = buildListSessionsRequest({ ...baseParams, page: 99, perPage: 101 });
    expect((lastPage.from ?? 0) + (lastPage.size ?? 0)).toBe(10_000);
  });

  it('searches the lowercased term anywhere in the search values, with wildcards escaped', () => {
    const request = buildListSessionsRequest({ ...baseParams, query: ' Ch*ck?ut\\ ' });
    expect(request.query?.bool?.filter).toEqual([
      ...scopeFilters,
      { match_all: {} },
      { wildcard: { search: { value: '*ch\\*ck\\?ut\\\\*' } } },
    ]);
  });

  it.each(['anonymous', ' Anonymous '])(
    'also lists the sessions without a user when searching for %j',
    (query) => {
      const request = buildListSessionsRequest({ ...baseParams, query });
      expect(request.query?.bool?.filter).toEqual([
        ...scopeFilters,
        { match_all: {} },
        {
          bool: {
            should: [
              { wildcard: { search: { value: '*anonymous*' } } },
              { bool: { must_not: { exists: { field: 'user.key' } } } },
            ],
            minimum_should_match: 1,
          },
        },
      ]);
    }
  );

  it('does not widen a search that only contains the anonymous term', () => {
    const request = buildListSessionsRequest({ ...baseParams, query: 'anonymous-user' });
    expect(request.query?.bool?.filter).toEqual([
      ...scopeFilters,
      { match_all: {} },
      { wildcard: { search: { value: '*anonymous-user*' } } },
    ]);
  });

  it.each(['', '   '])('does not search for %j', (query) => {
    expect(buildListSessionsRequest({ ...baseParams, query }).query?.bool?.filter).toHaveLength(4);
  });

  it('applies facet selections as a post filter and excludes each facet from its own counts', () => {
    const request = buildListSessionsRequest({
      ...baseParams,
      facets: { browsers: 'Chrome', countries: 'NL' },
    });
    expect(request.post_filter).toEqual({
      bool: {
        filter: [
          { term: { 'user_agent.browser': 'Chrome' } },
          { term: { 'geo.country_iso': 'NL' } },
        ],
      },
    });
    expect(request.aggs?.browsers.filter).toEqual({
      bool: { filter: [{ term: { 'geo.country_iso': 'NL' } }] },
    });
    expect(request.aggs?.browsers.aggs).toEqual({
      values: { terms: { field: 'user_agent.browser', size: 10 } },
      selected: {
        filters: {
          keyed: false,
          filters: { Chrome: { term: { 'user_agent.browser': 'Chrome' } } },
        },
      },
    });
    expect(request.aggs?.os.filter).toEqual(request.post_filter);
    expect(request.aggs?.kpis.filter).toEqual(request.post_filter);
  });

  it('filters by the app version of the summaries and counts the versions apart from their own selection', () => {
    const browser = { term: { 'user_agent.browser': 'Chrome' } };
    const version = { bool: { must_not: [{ terms: { 'service.version': ['2.1.0'] } }] } };
    const request = buildListSessionsRequest({
      ...baseParams,
      facets: { browsers: 'Chrome', appVersions: [{ value: '2.1.0', exclude: true }] },
    });

    expect(request.post_filter).toEqual({ bool: { filter: [browser, version] } });
    expect(request.aggs?.appVersions.filter).toEqual({ bool: { filter: [browser] } });
    expect(request.aggs?.browsers.filter).toEqual({ bool: { filter: [version] } });
    expect(request.aggs?.appVersions.aggs?.values).toEqual({
      terms: { field: 'service.version', size: 10 },
    });
  });

  it('filters by the device of the summaries and counts devices apart from their own selection', () => {
    const browser = { term: { 'user_agent.browser': 'Chrome' } };
    const device = { term: { 'user_agent.device': 'iPhone' } };
    const request = buildListSessionsRequest({
      ...baseParams,
      facets: { browsers: 'Chrome', devices: 'iPhone' },
    });

    expect(request.post_filter).toEqual({ bool: { filter: [browser, device] } });
    expect(request.aggs?.devices.filter).toEqual({ bool: { filter: [browser] } });
    expect(request.aggs?.browsers.filter).toEqual({ bool: { filter: [device] } });
    expect(request.aggs?.devices.aggs?.values).toEqual({
      terms: { field: 'user_agent.device', size: 10 },
    });
  });

  it('applies mixed selections to the list, chart and KPIs but omits each facet from its own counts', () => {
    const params = {
      ...baseParams,
      facets: {
        browsers: [
          { value: 'Chrome', exclude: false },
          { value: 'Safari', exclude: true },
          { value: 'Firefox', exclude: false },
        ],
        entryPages: [{ value: '/cart', exclude: true }],
      },
    };
    const browsers = [
      { terms: { 'user_agent.browser': ['Chrome', 'Firefox'] } },
      { bool: { must_not: [{ terms: { 'user_agent.browser': ['Safari'] } }] } },
    ];
    // An entry page is its path or its route, as Top pages names it
    const page = {
      bool: {
        must_not: [
          {
            bool: {
              should: [{ terms: { entry_page: ['/cart'] } }, { terms: { entry_route: ['/cart'] } }],
              minimum_should_match: 1,
            },
          },
        ],
      },
    };
    const request = buildListSessionsRequest(params);
    expect(request.post_filter).toEqual({ bool: { filter: [...browsers, page] } });
    expect(request.aggs?.browsers.filter).toEqual({ bool: { filter: [page] } });
    expect(request.aggs?.entryPages.filter).toEqual({ bool: { filter: browsers } });
    expect(request.aggs?.kpis.filter).toEqual(request.post_filter);
    expect(buildSessionsHistogramRequest(params).query?.bool?.filter).toContainEqual(
      request.post_filter
    );
    expect(
      buildPreviousKpisRequest(params, previousPeriodOf(params)).query?.bool?.filter
    ).toContainEqual(request.post_filter);
    expect(request.aggs?.browsers.aggs?.selected.filters?.filters).toEqual({
      Chrome: { term: { 'user_agent.browser': 'Chrome' } },
      Safari: { term: { 'user_agent.browser': 'Safari' } },
      Firefox: { term: { 'user_agent.browser': 'Firefox' } },
    });
    expect(request.aggs?.countries.aggs).not.toHaveProperty('selected');
  });

  it('narrows the list, KPIs and every facet to sessions with JS errors, failed requests and in the duration range', () => {
    const request = buildListSessionsRequest({
      ...baseParams,
      facets: { browsers: 'Chrome' },
      filters: {
        withJsErrors: true,
        withFailedRequests: true,
        minDurationMs: 10_000,
        maxDurationMs: 60_000,
      },
    });
    const filters = [
      { range: { js_error_count: { gte: 1 } } },
      { range: { http_failed_request_count: { gte: 1 } } },
      { range: { duration_ms: { gte: 10_000, lt: 60_000 } } },
    ];
    expect(request.post_filter).toEqual({
      bool: { filter: [...filters, { term: { 'user_agent.browser': 'Chrome' } }] },
    });
    // The tiles count the sessions each issue filter would list: those are not applied to them.
    expect(request.aggs?.kpis.filter).toEqual({
      bool: {
        filter: [
          { range: { duration_ms: { gte: 10_000, lt: 60_000 } } },
          { term: { 'user_agent.browser': 'Chrome' } },
        ],
      },
    });
    expect(request.aggs?.browsers.filter).toEqual({ bool: { filter: filters } });
  });

  it('applies each error filter on its own, and only when set', () => {
    expect(
      buildListSessionsRequest({
        ...baseParams,
        filters: { withJsErrors: false, withFailedRequests: true },
      }).post_filter
    ).toEqual({ bool: { filter: [{ range: { http_failed_request_count: { gte: 1 } } }] } });
  });

  it('filters to sessions with a recording', () => {
    const request = buildListSessionsRequest({ ...baseParams, filters: { withReplay: true } });
    expect(request.post_filter).toEqual({
      bool: { filter: expect.arrayContaining([{ term: { has_replay: true } }]) },
    });
    expect(request.aggs?.kpis.filter).toEqual(request.post_filter);
  });

  it('does not filter on recordings when the filter is off', () => {
    const request = buildListSessionsRequest({ ...baseParams, filters: { withReplay: false } });
    expect(JSON.stringify(request.post_filter)).not.toContain('has_replay');
  });

  it.each(['good', 'tolerating', 'frustrated'] as const)(
    'filters to the %s sessions at the threshold, and every count with them',
    (experience) => {
      const request = buildListSessionsRequest({
        ...baseParams,
        apdexThresholdMs: 2000,
        filters: { experience },
      });
      const clause = webExperienceQuery(experience, 2000);
      expect(request.post_filter).toEqual({ bool: { filter: [clause] } });
      expect(request.aggs?.kpis.filter).toEqual(request.post_filter);
      expect(request.aggs?.browsers.filter).toEqual(request.post_filter);
      expect(JSON.stringify(request.post_filter)).toContain(
        experience === 'frustrated' ? '8000' : '2000'
      );
    }
  );

  it('rates with the default threshold when none is given', () => {
    const request = buildListSessionsRequest({ ...baseParams, filters: { experience: 'good' } });
    expect(request.post_filter).toEqual({
      bool: { filter: [webExperienceQuery('good', DEFAULT_APDEX_THRESHOLD_MS)] },
    });
  });

  it('keeps the rating filter in the KPIs, the previous KPIs and the histogram', () => {
    const params = {
      ...baseParams,
      apdexThresholdMs: 2000,
      filters: { experience: 'frustrated' as const },
    };
    const clause = webExperienceQuery('frustrated', 2000);
    const { start, end } = baseParams;
    expect(JSON.stringify(buildPreviousKpisRequest(params, { start, end }).query)).toContain(
      JSON.stringify(clause)
    );
    expect(JSON.stringify(buildSessionsHistogramRequest(params).query)).toContain(
      JSON.stringify(clause)
    );
  });

  it('filters to sessions with a frustration signal', () => {
    const request = buildListSessionsRequest({ ...baseParams, filters: { withFrustration: true } });
    expect(request.post_filter).toEqual({
      bool: { filter: expect.arrayContaining([{ range: { frustration_count: { gte: 1 } } }]) },
    });
    expect(JSON.stringify(request.aggs?.kpis.filter)).not.toContain('frustration_count');
  });

  it('filters to the sessions without a user', () => {
    const request = buildListSessionsRequest({ ...baseParams, filters: { withoutUser: true } });
    expect(request.post_filter).toEqual({
      bool: { filter: [{ bool: { must_not: { exists: { field: 'user.key' } } } }] },
    });
    expect(request.aggs?.kpis.filter).toEqual(request.post_filter);
  });

  it('filters to the sessions that were frustrated on a target', () => {
    const request = buildListSessionsRequest({
      ...baseParams,
      filters: { frustrationTarget: '#checkout > button.buy' },
    });
    expect(request.post_filter).toEqual({
      bool: { filter: [{ term: { frustration_targets: '#checkout > button.buy' } }] },
    });
  });

  it('filters to the sessions that were frustrated on a page', () => {
    const request = buildListSessionsRequest({
      ...baseParams,
      filters: { frustrationPage: '/cart' },
    });
    expect(request.post_filter).toEqual({
      bool: { filter: [{ term: { frustration_pages: '/cart' } }] },
    });
  });

  it('filters to the sessions that viewed a page, by the route Top pages names it by', () => {
    const request = buildListSessionsRequest({
      ...baseParams,
      filters: { visitedPage: '/products/{slug}' },
    });
    expect(request.post_filter).toEqual({
      bool: { filter: [{ term: { journey_routes: '/products/{slug}' } }] },
    });
  });

  it('filters to the sessions with a failed request on a page, by the route Top pages names it by', () => {
    const request = buildListSessionsRequest({
      ...baseParams,
      filters: { failedRequestPage: '/cart' },
    });
    expect(request.post_filter).toEqual({
      bool: { filter: [{ term: { failed_request_routes: '/cart' } }] },
    });
  });

  it('filters to the sessions that ended on a page, by the route Top pages names it by', () => {
    const request = buildListSessionsRequest({
      ...baseParams,
      filters: { exitPage: '/cart' },
    });
    expect(request.post_filter).toEqual({
      bool: { filter: [{ term: { exit_route: '/cart' } }] },
    });
  });

  it('filters to the sessions of a journey step, by their ids', () => {
    const request = buildListSessionsRequest({
      ...baseParams,
      filters: { sessionIds: ['a', 'b'] },
    });
    expect(request.post_filter).toEqual({
      bool: { filter: [{ terms: { 'session.id': ['a', 'b'] } }] },
    });
  });

  it('counts a selected entry page by its path or by its route, as the list matches it', () => {
    const request = buildListSessionsRequest({
      ...baseParams,
      facets: { entryPages: [{ value: '/products/{slug}', exclude: false }] },
    });
    expect(request.aggs?.entryPages.aggs?.selected.filters?.filters).toEqual({
      '/products/{slug}': {
        bool: {
          should: [
            { terms: { entry_page: ['/products/{slug}'] } },
            { terms: { entry_route: ['/products/{slug}'] } },
          ],
          minimum_should_match: 1,
        },
      },
    });
  });

  it('matches an entry page by its path or by its route', () => {
    const request = buildListSessionsRequest({
      ...baseParams,
      facets: { entryPages: '/products/{slug}' },
    });
    expect(request.post_filter).toEqual({
      bool: {
        filter: [
          {
            bool: {
              should: [
                { terms: { entry_page: ['/products/{slug}'] } },
                { terms: { entry_route: ['/products/{slug}'] } },
              ],
              minimum_should_match: 1,
            },
          },
        ],
      },
    });
  });

  it('sorts by the frustration count even where an index predates its mapping', () => {
    const request = buildListSessionsRequest({
      ...baseParams,
      sortField: 'frustration_count',
      sortDirection: 'desc',
    });
    expect(request.sort).toEqual([
      { frustration_count: { order: 'desc', unmapped_type: 'long' } },
      { 'session.id': 'asc' },
    ]);
  });

  it('applies an open-ended duration range', () => {
    const request = buildListSessionsRequest({ ...baseParams, filters: { minDurationMs: 0 } });
    expect(request.post_filter).toEqual({
      bool: { filter: [{ range: { duration_ms: { gte: 0 } } }] },
    });
  });

  it('counts the sessions with each kind of issue', () => {
    expect(buildListSessionsRequest(baseParams).aggs?.kpis.aggs).toEqual({
      with_js_errors: { filter: { range: { js_error_count: { gte: 1 } } } },
      with_failed_requests: { filter: { range: { http_failed_request_count: { gte: 1 } } } },
      with_frustration: { filter: { range: { frustration_count: { gte: 1 } } } },
    });
  });
});

describe('buildPreviousKpisRequest', () => {
  it('counts the same sessions over the period before the range, as long as it', () => {
    const period = previousPeriodOf(baseParams);
    expect(period).toEqual({
      start: '2026-10-19T00:00:00.000Z',
      end: '2026-10-20T00:00:00.000Z',
    });
    const request = buildPreviousKpisRequest(
      {
        ...baseParams,
        query: 'cart',
        facets: { browsers: 'Chrome' },
        filters: { withJsErrors: true, withReplay: true },
      },
      period
    );
    expect(request.size).toBe(0);
    expect(request.query).toEqual({
      bool: {
        filter: [
          { term: { 'service.name': 'checkout-web' } },
          { range: { start_time: { lte: '2026-10-20T00:00:00.000Z' } } },
          { range: { end_time: { gte: '2026-10-19T00:00:00.000Z' } } },
          expect.anything(),
          { wildcard: { search: { value: '*cart*' } } },
          // Not the issue filter: the tile compares what each issue's count was.
          {
            bool: {
              filter: [
                { term: { has_replay: true } },
                { term: { 'user_agent.browser': 'Chrome' } },
              ],
            },
          },
        ],
      },
    });
    expect(Object.keys(request.aggs ?? {})).toEqual([
      'with_js_errors',
      'with_failed_requests',
      'with_frustration',
    ]);
  });
});

describe('buildSessionsHistogramRequest', () => {
  const { sortField, sortDirection, page, perPage, ...histogramParams } = baseParams;

  it('highlights errors and failed requests, but not frustration alone, by default', () => {
    const request = buildSessionsHistogramRequest(histogramParams);
    expect(request.size).toBe(0);
    expect(request.aggs?.sessions_over_time).toEqual({
      date_histogram: {
        field: 'start_time',
        fixed_interval: `${30 * 60_000}ms`,
        min_doc_count: 0,
        extended_bounds: { min: Date.parse(baseParams.start), max: Date.parse(baseParams.end) },
        hard_bounds: {
          min: Date.parse(baseParams.start),
          max: Date.parse(baseParams.end) + 30 * 60_000,
        },
      },
      aggs: {
        with_issues: {
          filter: {
            bool: {
              should: [
                { range: { js_error_count: { gte: 1 } } },
                { range: { http_failed_request_count: { gte: 1 } } },
              ],
              minimum_should_match: 1,
            },
          },
        },
      },
    });
  });

  it('counts earlier starts only up to the first bucket boundary', () => {
    const request = buildSessionsHistogramRequest({
      ...histogramParams,
      start: '2026-10-20T10:00:21.000Z',
      end: '2026-10-20T10:15:21.000Z',
    });
    const first = Date.parse('2026-10-20T10:00:00.000Z');
    expect(request.aggs?.sessions_over_time.date_histogram?.hard_bounds?.min).toBe(first);
    expect(request.aggs?.already_active).toEqual({
      filter: { range: { start_time: { lt: first } } },
      aggs: request.aggs?.sessions_over_time.aggs,
    });
  });

  it('keeps every session in the chart and highlights the intersection of selected issues', () => {
    const request = buildSessionsHistogramRequest({
      ...histogramParams,
      filters: { withJsErrors: true, withFrustration: true, withReplay: true },
    });
    expect(request.query).toEqual({
      bool: {
        filter: [
          ...scopeFilters,
          expect.anything(),
          { bool: { filter: [{ term: { has_replay: true } }] } },
        ],
      },
    });
    expect(request.aggs?.sessions_over_time.aggs?.with_issues).toEqual({
      filter: {
        bool: {
          filter: [
            { range: { js_error_count: { gte: 1 } } },
            { range: { frustration_count: { gte: 1 } } },
          ],
        },
      },
    });
  });

  it('picks the shortest interval that keeps the range to about 60 buckets', () => {
    const range = (minutes: number) => ({
      start: '2026-10-20T00:00:00.000Z',
      end: new Date(Date.parse('2026-10-20T00:00:00.000Z') + minutes * 60_000).toISOString(),
    });
    expect(histogramIntervalOf(range(15))).toBe(30_000);
    expect(histogramIntervalOf(range(60))).toBe(60_000);
    expect(histogramIntervalOf(range(24 * 60))).toBe(30 * 60_000);
    expect(histogramIntervalOf(range(30 * 24 * 60))).toBe(12 * 3_600_000);
    expect(histogramIntervalOf(range(5 * 365 * 24 * 60))).toBe(24 * 3_600_000);
  });

  it('adds sessions already active to the first bucket only, including their issue count', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.search.mockResolvedValue({
      aggregations: {
        already_active: { doc_count: 3, with_issues: { doc_count: 2 } },
        sessions_over_time: {
          buckets: [
            { key: 1_000, doc_count: 4, with_issues: { doc_count: 1 } },
            { key: 2_000, doc_count: 0, with_issues: { doc_count: 0 } },
          ],
        },
      },
    } as unknown as SearchResponse);

    expect(await getSessionsHistogram(client, histogramParams)).toEqual({
      intervalMs: 30 * 60_000,
      buckets: [
        { timestamp: 1_000, sessions: 7, withIssues: 3 },
        { timestamp: 2_000, sessions: 0, withIssues: 0 },
      ],
    });
  });
});

const T = 3000;

describe('toSessionSummary', () => {
  const clean: StoredSessionDocument = {
    session: { id: 's', sampling_rate: 1 },
    service: { name: 'a' },
  };

  it('rates a session with one rage click as frustrated (E8)', () => {
    expect(toSessionSummary({ ...clean, rage_click_count: 1 }, undefined, T).experience).toBe(
      'frustrated'
    );
  });

  it('rates a load p75 of 5 s as tolerating at T = 3 s (E9)', () => {
    expect(
      toSessionSummary({ ...clean, load_time: { p75: 5000, count: 1 } }, undefined, T).experience
    ).toBe('tolerating');
  });

  it('rates a load p75 above 4T as frustrated, and one at T as good', () => {
    expect(
      toSessionSummary({ ...clean, load_time: { p75: 12_001, count: 1 } }, undefined, T).experience
    ).toBe('frustrated');
    expect(
      toSessionSummary({ ...clean, load_time: { p75: 3000, count: 1 } }, undefined, T).experience
    ).toBe('good');
  });

  it('rates a clean session, with or without timings, as good (E10)', () => {
    expect(toSessionSummary(clean, undefined, T).experience).toBe('good');
    expect(
      toSessionSummary(
        {
          ...clean,
          load_time: { p75: 1500, count: 1 },
          web_vitals: { lcp: 1800, inp: 100, cls: 0.05, fcp: null, ttfb: null },
        },
        undefined,
        T
      ).experience
    ).toBe('good');
  });

  it('rates a failed request or a vital past its good limit as tolerating', () => {
    expect(
      toSessionSummary({ ...clean, http_failed_request_count: 1 }, undefined, T).experience
    ).toBe('tolerating');
    expect(
      toSessionSummary(
        { ...clean, web_vitals: { lcp: 3000, inp: null, cls: null, fcp: null, ttfb: null } },
        undefined,
        T
      ).experience
    ).toBe('tolerating');
  });

  it('rates with the threshold it is given', () => {
    const doc = { ...clean, load_time: { p75: 5000, count: 1 } };
    expect(toSessionSummary(doc, undefined, 6000).experience).toBe('good');
    expect(toSessionSummary(doc, undefined, 1000).experience).toBe('frustrated');
  });

  it('maps a session document to the API shape', () => {
    expect(toSessionSummary(sessionDoc, undefined, T)).toEqual({
      sessionId: 'abc',
      serviceName: 'checkout-web',
      startTime: '2026-10-20T10:00:00.000Z',
      endTime: '2026-10-20T10:05:00.000Z',
      durationMs: 300_000,
      eventCount: 42,
      pageViewCount: 3,
      pageLoadCount: 1,
      clickCount: 7,
      jsErrorCount: 2,
      httpRequestCount: 12,
      failedRequestCount: 1,
      frustration: emptyFrustration(),
      bounced: false,
      hasReplay: null,
      entryPage: '/',
      exitPage: '/cart',
      journey: ['/', '/products', '/cart'],
      jsErrorPages: [],
      failedRequestPages: [],
      frustrationPages: [],
      environment: 'production',
      release: null,
      cluster: null,
      kibanaUrl: null,
      user: 'jane@example.com',
      userAgent: { browser: 'Chrome', browserVersion: '130', os: 'macOS', device: null },
      geo: { countryIso: 'NL', region: 'North Holland', city: 'Amsterdam' },
      webVitals: { lcp: 1800, inp: null, cls: 0.05, fcp: null, ttfb: null },
      experience: 'frustrated',
    });
  });

  it('names the remote cluster a summary was found on, and the Kibana that built it', () => {
    expect(
      toSessionSummary(
        { ...sessionDoc, kibana_url: 'https://kibana.eu.example.com' },
        'eu-west:digital-experience-sessions-browser-1-2026.12.07',
        T
      )
    ).toEqual(
      expect.objectContaining({ cluster: 'eu-west', kibanaUrl: 'https://kibana.eu.example.com' })
    );
  });

  it("has no cluster for a summary of this cluster's own", () => {
    expect(
      toSessionSummary(sessionDoc, 'digital-experience-sessions-browser-1-2026.12.07', T)
    ).toEqual(expect.objectContaining({ cluster: null, kibanaUrl: null }));
  });

  it('maps the frustration counts', () => {
    expect(
      toSessionSummary(
        {
          ...sessionDoc,
          rage_click_count: 2,
          dead_click_count: 3,
          error_click_count: 1,
          frustration_count: 6,
        },
        undefined,
        T
      ).frustration
    ).toEqual({ rageClicks: 2, deadClicks: 3, errorClicks: 1, total: 6 });
  });

  it('reads missing frustration counts as 0', () => {
    expect(
      toSessionSummary(
        { session: { id: 's', sampling_rate: 1 }, service: { name: 'a' } },
        undefined,
        T
      ).frustration
    ).toEqual(emptyFrustration());
  });

  it('defaults the fields a document lacks', () => {
    expect(
      toSessionSummary(
        { session: { id: 'abc', sampling_rate: 1 }, service: { name: 'web' } },
        undefined,
        T
      )
    ).toEqual({
      sessionId: 'abc',
      serviceName: 'web',
      startTime: '',
      endTime: '',
      durationMs: 0,
      eventCount: 0,
      pageViewCount: 0,
      pageLoadCount: 0,
      clickCount: 0,
      jsErrorCount: 0,
      httpRequestCount: 0,
      failedRequestCount: 0,
      frustration: emptyFrustration(),
      bounced: false,
      hasReplay: null,
      entryPage: null,
      exitPage: null,
      journey: [],
      jsErrorPages: [],
      failedRequestPages: [],
      frustrationPages: [],
      environment: null,
      release: null,
      cluster: null,
      kibanaUrl: null,
      user: null,
      userAgent: { browser: null, browserVersion: null, os: null, device: null },
      geo: { countryIso: null, region: null, city: null },
      webVitals: { lcp: null, inp: null, cls: null, fcp: null, ttfb: null },
      experience: 'good',
    });
  });

  it('tells a session with a replay from one without, and from one the summary does not say', () => {
    expect(toSessionSummary({ ...sessionDoc, has_replay: true }, undefined, T).hasReplay).toBe(
      true
    );
    expect(toSessionSummary({ ...sessionDoc, has_replay: false }, undefined, T).hasReplay).toBe(
      false
    );
    expect(toSessionSummary(omit(sessionDoc, 'has_replay'), undefined, T).hasReplay).toBeNull();
  });

  it('derives bounced from exactly one page view when the document lacks it', () => {
    const withoutBounced = omit(sessionDoc, 'bounced');
    expect(toSessionSummary({ ...withoutBounced, page_view_count: 1 }, undefined, T).bounced).toBe(
      true
    );
    expect(toSessionSummary({ ...withoutBounced, page_view_count: 0 }, undefined, T).bounced).toBe(
      false
    );
  });

  it('maps the pages where problems happened, and the release', () => {
    expect(
      toSessionSummary(
        {
          ...sessionDoc,
          service: { name: 'checkout-web', version: '1.4.0' },
          js_error_pages: ['/cart'],
          failed_request_pages: ['/products'],
          frustration_pages: ['/cart', '/'],
        },
        undefined,
        T
      )
    ).toEqual(
      expect.objectContaining({
        release: '1.4.0',
        jsErrorPages: ['/cart'],
        failedRequestPages: ['/products'],
        frustrationPages: ['/cart', '/'],
      })
    );
  });

  it('treats empty strings as missing', () => {
    const summary = toSessionSummary(
      { ...sessionDoc, environment: '', entry_page: '' },
      undefined,
      T
    );
    expect(summary.environment).toBeNull();
    expect(summary.entryPage).toBeNull();
  });
});

describe('parseListSessionsResponse', () => {
  it('replaces approximate counts and adds selected values outside the top terms, including zeros', () => {
    const response = searchResponse({
      aggregations: {
        browsers: {
          values: { buckets: [{ key: 'Chrome', doc_count: 80 }] },
          selected: {
            buckets: [
              { key: 'Chrome', doc_count: 81 },
              { key: 'Safari', doc_count: 0 },
              { key: 'Firefox', doc_count: 2 },
            ],
          },
        },
        os: { values: { buckets: [] } },
        devices: { values: { buckets: [] } },
        countries: { values: { buckets: [] } },
        appVersions: { values: { buckets: [] } },
        entryPages: { values: { buckets: [] } },
        kpis: {
          doc_count: 0,
          with_js_errors: { doc_count: 0 },
          with_failed_requests: { doc_count: 0 },
          with_frustration: { doc_count: 0 },
        },
      },
    });
    expect(parseListSessionsResponse(response, baseParams, undefined).facets.browsers).toEqual([
      { key: 'Chrome', count: 81 },
      { key: 'Safari', count: 0 },
      { key: 'Firefox', count: 2 },
    ]);
  });

  it('returns sessions, facets, KPIs and how long sessions are kept', () => {
    const response = searchResponse({
      hits: {
        total: { value: 120, relation: 'eq' },
        hits: [{ _index: 'digital-experience-sessions-browser-1', _source: sessionDoc }],
      },
      aggregations: {
        environments: { buckets: [{ key: 'staging' }, { key: 'production' }] },
        browsers: { values: { buckets: [{ key: 'Chrome', doc_count: 80 }] } },
        os: { values: { buckets: [] } },
        devices: { values: { buckets: [{ key: 'iPhone', doc_count: 25 }] } },
        countries: {
          values: {
            buckets: [
              { key: 'NL', doc_count: 12 },
              { key: 'too-long-for-the-country-filter', doc_count: 2 },
              { key: '', doc_count: 1 },
            ],
          },
        },
        appVersions: {
          values: {
            buckets: [
              { key: '2.1.0', doc_count: 30 },
              { key: 'v'.repeat(300), doc_count: 2 },
              { key: '', doc_count: 1 },
            ],
          },
        },
        entryPages: { values: { buckets: [] } },
        kpis: {
          doc_count: 100,
          with_js_errors: { doc_count: 5 },
          with_failed_requests: { doc_count: 7 },
          with_frustration: { doc_count: 4 },
        },
      },
    });
    const previous = searchResponse<KpiAggs>({
      hits: { total: { value: 90, relation: 'eq' }, hits: [] },
      aggregations: {
        with_js_errors: { doc_count: 2 },
        with_failed_requests: { doc_count: 9 },
        with_frustration: { doc_count: 4 },
      },
    });

    const parsed = parseListSessionsResponse(response, { page: 2, perPage: 25 }, previous);

    expect(parsed).toEqual({
      sessions: [toSessionSummary(sessionDoc, undefined, T)],
      environments: ['production', 'staging'],
      total: 120,
      page: 2,
      perPage: 25,
      facets: {
        browsers: [{ key: 'Chrome', count: 80 }],
        os: [],
        devices: [{ key: 'iPhone', count: 25 }],
        countries: [{ key: 'NL', count: 12 }],
        appVersions: [{ key: '2.1.0', count: 30 }],
        entryPages: [],
      },
      kpis: {
        totalSessions: 100,
        sessionsWithJsErrors: 5,
        sessionsWithFailedRequests: 7,
        sessionsWithFrustration: 4,
        previous: {
          totalSessions: 90,
          sessionsWithJsErrors: 2,
          sessionsWithFailedRequests: 9,
          sessionsWithFrustration: 4,
        },
      },
    });
  });

  it('leaves out summaries without a session id or service name, which cannot be opened', () => {
    const response = searchResponse({
      hits: {
        total: { value: 3, relation: 'eq' },
        hits: [
          { _index: 'x', _source: sessionDoc },
          { _index: 'x', _source: { ...sessionDoc, session: { id: '', sampling_rate: 1 } } },
          { _index: 'x', _source: omit(sessionDoc, 'service') },
        ],
      },
    });

    const { sessions } = parseListSessionsResponse(response, { page: 0, perPage: 25 }, undefined);
    expect(sessions.map(({ sessionId }) => sessionId)).toEqual(['abc']);
  });

  it('handles an empty or missing sessions index', () => {
    const response = searchResponse({ _shards: { total: 0, successful: 0, failed: 0 } });

    expect(parseListSessionsResponse(response, { page: 0, perPage: 25 }, undefined)).toEqual({
      sessions: [],
      environments: [],
      total: 0,
      page: 0,
      perPage: 25,
      facets: {
        browsers: [],
        os: [],
        devices: [],
        countries: [],
        appVersions: [],
        entryPages: [],
      },
      kpis: {
        totalSessions: 0,
        sessionsWithJsErrors: 0,
        sessionsWithFailedRequests: 0,
        sessionsWithFrustration: 0,
        previous: null,
      },
    });
  });

  it('reads a total that is a plain number', () => {
    const response = searchResponse({ hits: { total: 7, hits: [] } });
    expect(parseListSessionsResponse(response, { page: 0, perPage: 25 }, undefined).total).toBe(7);
  });
});

describe('listSessions', () => {
  const period = previousPeriodOf(baseParams);
  const summariesFrom = Date.parse(period.start);

  it('excludes the same lag from the end of the previous period as the current one', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.search.mockResolvedValue(searchResponse({ hits: { total: 1, hits: [] } }));
    await listSessions(client, { ...baseParams, summariesFrom, comparisonLagMs: 120_000 });
    expect(client.search).toHaveBeenCalledWith(
      buildPreviousKpisRequest(baseParams, {
        start: period.start,
        end: new Date(Date.parse(period.end) - 120_000).toISOString(),
      })
    );
  });

  it('compares when summaries reach the exact start of the previous period', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.search.mockResolvedValue(
      searchResponse({ hits: { total: { value: 1, relation: 'eq' }, hits: [] } })
    );

    const response = await listSessions(client, { ...baseParams, summariesFrom });

    expect(client.search).toHaveBeenCalledWith(buildListSessionsRequest(baseParams));
    expect(client.search).toHaveBeenCalledWith(buildPreviousKpisRequest(baseParams, period));
    expect(response.total).toBe(1);
  });

  it.each([null, summariesFrom + 1])(
    'skips the previous search when its coverage is unknown or partial (summaries from %s)',
    async (from) => {
      const client = elasticsearchServiceMock.createElasticsearchClient();
      client.search.mockResolvedValue(searchResponse({ hits: { total: 2, hits: [] } }));

      const response = await listSessions(client, { ...baseParams, summariesFrom: from });

      expect(client.search).toHaveBeenCalledTimes(1);
      expect(client.search).toHaveBeenCalledWith(buildListSessionsRequest(baseParams));
      expect(response.total).toBe(2);
      expect(response.kpis.previous).toBeNull();
    }
  );

  it('compares to the previous period on every page, as paging does not change the tiles', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.search.mockResolvedValue(searchResponse({ hits: { total: 0, hits: [] } }));

    const response = await listSessions(client, { ...baseParams, page: 1, summariesFrom });

    expect(client.search).toHaveBeenCalledWith(
      buildPreviousKpisRequest({ ...baseParams, page: 1 }, period)
    );
    expect(response.kpis.previous).toEqual(expect.objectContaining({ totalSessions: 0 }));
  });
});
