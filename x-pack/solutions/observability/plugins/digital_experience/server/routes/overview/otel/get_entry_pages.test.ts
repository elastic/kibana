/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES, resolveIndices } from '../../../../common/indices';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { buildEntryPagesRequest, getEntryPages } from './get_entry_pages';

const HOUR = 60 * 60 * 1000;
const PARAMS = {
  indices: LOCAL_INDICES,
  serviceName: 'storefront-web',
  start: 2 * HOUR,
  end: 3 * HOUR,
};

describe('buildEntryPagesRequest', () => {
  it('reads the summaries of the remote clusters of the settings too', () => {
    const { index } = buildEntryPagesRequest({ ...PARAMS, indices: resolveIndices(['eu-west']) });

    expect(index).toBe(
      'digital-experience-sessions-browser-*,eu-west:digital-experience-sessions-browser-*'
    );
  });

  it('reads the sessions of the application that overlap the time range, with an entry page', () => {
    expect(buildEntryPagesRequest(PARAMS)).toMatchObject({
      query: {
        bool: {
          filter: expect.arrayContaining([
            { term: { 'service.name': 'storefront-web' } },
            { range: { start_time: { lte: new Date(3 * HOUR).toISOString() } } },
            { range: { end_time: { gte: new Date(2 * HOUR).toISOString() } } },
            {
              bool: {
                should: [{ exists: { field: 'entry_route' } }, { exists: { field: 'entry_page' } }],
                minimum_should_match: 1,
              },
            },
          ]),
        },
      },
    });
  });

  it('names a page by its route, and by its path in a summary without routes', () => {
    expect(buildEntryPagesRequest(PARAMS)).toMatchObject({
      aggs: {
        matching: {
          aggs: {
            by_route: { aggs: { pages: { terms: { field: 'entry_route' } } } },
            by_path: {
              filter: { bool: { must_not: [{ exists: { field: 'entry_route' } }] } },
              aggs: { pages: { terms: { field: 'entry_page' } } },
            },
          },
        },
      },
    });
  });

  it('counts the sessions that viewed, failed a request on and ended on each page, by route', () => {
    expect(buildEntryPagesRequest(PARAMS)).toMatchObject({
      aggs: {
        matching: {
          aggs: {
            viewed: { terms: { field: 'journey_routes' } },
            failed_requests: { terms: { field: 'failed_request_routes' } },
            exits: { terms: { field: 'exit_route' } },
          },
        },
      },
    });
  });

  it('keeps the sessions of the environment', () => {
    const { query } = buildEntryPagesRequest({ ...PARAMS, environment: 'production' });

    expect(JSON.stringify(query)).toContain('production');
  });

  it('applies the filters the summaries have, included and excluded, to the pages only', () => {
    const { query, aggs } = buildEntryPagesRequest({
      ...PARAMS,
      filters: {
        browser: [
          { value: 'Chrome', exclude: false },
          { value: 'Firefox', exclude: true },
        ],
        country: [{ value: 'DE', exclude: false }],
        appVersion: [{ value: '1.2.0', exclude: false }],
      },
    });

    expect(aggs).toMatchObject({
      matching: {
        filter: {
          bool: {
            filter: expect.arrayContaining([
              { terms: { 'user_agent.browser': ['Chrome'] } },
              { bool: { must_not: [{ terms: { 'user_agent.browser': ['Firefox'] } }] } },
              { terms: { 'geo.country_iso': ['DE'] } },
              { terms: { 'service.version': ['1.2.0'] } },
            ]),
          },
        },
      },
    });
    // Summaries the filters match none of still say there are summaries
    expect(JSON.stringify(query)).not.toContain('Chrome');
  });

  it('leaves out the filters that read single events', () => {
    const request = JSON.stringify(
      buildEntryPagesRequest({
        ...PARAMS,
        filters: {
          pageUrl: [{ value: '/cart', exclude: false }],
          pageContains: [{ value: 'checkout', exclude: false }],
        },
      })
    );

    expect(request).not.toContain('/cart');
    expect(request).not.toContain('checkout');
  });
});

describe('getEntryPages', () => {
  const NO_PAGE_SESSIONS = {
    pageSessions: [],
    pageSessionsComplete: { viewed: true, failedRequests: true, exits: true },
  };
  /** A page's recorded sessions and bounces; their extrapolated weights default to the same. */
  const bucket = (
    key: string,
    sessions: number,
    bounced: number,
    weights: { sessions: number; bounced: number } = { sessions, bounced }
  ) => ({
    key,
    doc_count: sessions,
    weight: { value: weights.sessions },
    bounced: { doc_count: bounced, weight: { value: weights.bounced } },
  });
  const terms = (buckets: Array<ReturnType<typeof bucket>>, sumOtherDocCount = 0) => ({
    doc_count: buckets.reduce((sum, { doc_count: count }) => sum + count, 0),
    pages: { buckets, sum_other_doc_count: sumOtherDocCount },
  });
  /** The sessions of each page recorded; their extrapolated weights default to the same. */
  const routeTerms = (
    counts: Record<string, number>,
    sumOtherDocCount = 0,
    weights: Record<string, number> = {}
  ) => ({
    buckets: Object.entries(counts).map(([key, count]) => ({
      key,
      doc_count: count,
      weight: { value: weights[key] ?? count },
    })),
    sum_other_doc_count: sumOtherDocCount,
  });
  const NO_ROUTES = {
    viewed: routeTerms({}),
    failed_requests: routeTerms({}),
    exits: routeTerms({}),
  };
  /** A client whose search finds `total` summaries, of which the filters match `matching`. */
  const clientWith = (
    total: number,
    matching?: {
      withRoutes: number;
      byRoute: ReturnType<typeof terms>;
      byPath: ReturnType<typeof terms>;
      pages?: typeof NO_ROUTES;
    }
  ) => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.search.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { total: { value: total, relation: 'eq' }, hits: [] },
      ...(matching && {
        aggregations: {
          matching: {
            doc_count: matching.byRoute.doc_count + matching.byPath.doc_count,
            with_routes: { doc_count: matching.withRoutes },
            by_route: matching.byRoute,
            by_path: matching.byPath,
            ...(matching.pages ?? NO_ROUTES),
          },
        },
      }),
    });
    return client;
  };

  it('lists the pages with their sessions and bounce rate', async () => {
    const client = clientWith(45, {
      withRoutes: 45,
      byRoute: terms([bucket('/', 30, 12), bucket('/products/{slug}', 15, 0)]),
      byPath: terms([]),
    });

    await expect(getEntryPages(client, PARAMS)).resolves.toEqual({
      hasSummaries: true,
      entryPages: [
        { page: '/', sessions: 30, recordedSessions: 30, bounceRate: 0.4 },
        { page: '/products/{slug}', sessions: 15, recordedSessions: 15, bounceRate: 0 },
      ],
      isComplete: true,
      ...NO_PAGE_SESSIONS,
      summariesWithoutRoutes: false,
    });
  });

  it('counts a page once from summaries written before and after routes, most sessions first', async () => {
    const client = clientWith(60, {
      withRoutes: 10,
      byRoute: terms([bucket('/cart', 10, 2)]),
      byPath: terms([bucket('/products/jacket', 40, 4), bucket('/cart', 10, 8)]),
    });

    await expect(getEntryPages(client, PARAMS)).resolves.toEqual({
      hasSummaries: true,
      entryPages: [
        { page: '/products/jacket', sessions: 40, recordedSessions: 40, bounceRate: 0.1 },
        { page: '/cart', sessions: 20, recordedSessions: 20, bounceRate: 0.5 },
      ],
      isComplete: true,
      ...NO_PAGE_SESSIONS,
      summariesWithoutRoutes: false,
    });
  });

  it('is empty without summaries', async () => {
    await expect(getEntryPages(clientWith(0), PARAMS)).resolves.toEqual({
      hasSummaries: false,
      entryPages: [],
      isComplete: true,
      ...NO_PAGE_SESSIONS,
      summariesWithoutRoutes: false,
    });
  });

  it('has summaries when the filters match none of them', async () => {
    const client = clientWith(20, { withRoutes: 0, byRoute: terms([]), byPath: terms([]) });

    await expect(getEntryPages(client, PARAMS)).resolves.toEqual({
      hasSummaries: true,
      entryPages: [],
      isComplete: true,
      ...NO_PAGE_SESSIONS,
      summariesWithoutRoutes: false,
    });
  });

  it('extrapolates the sessions and the bounce rate of the pages across mixed sampling rates', async () => {
    // 2 sessions at 0.25 (weight 8) and 2 at 0.5 (weight 4) are 12; 1 bounce at 0.25 (4) and 1 at 1 (1) are 5
    const client = clientWith(45, {
      withRoutes: 45,
      byRoute: terms([
        bucket('/', 4, 2, { sessions: 12.5, bounced: 5 }),
        bucket('/products/{slug}', 15, 0, { sessions: 30, bounced: 0 }),
      ]),
      byPath: terms([]),
    });

    await expect(getEntryPages(client, PARAMS)).resolves.toMatchObject({
      entryPages: [
        { page: '/products/{slug}', sessions: 30, recordedSessions: 15, bounceRate: 0 },
        { page: '/', sessions: 13, recordedSessions: 4, bounceRate: 0.4 },
      ],
    });
    const { aggs } = buildEntryPagesRequest(PARAMS);
    // Each summary counts for the sessions it stands for: its `1 / session.sampling_rate`
    const weight = {
      sum: { script: { params: { rate: 'session.sampling_rate' } } },
    };
    for (const by of ['by_route', 'by_path']) {
      expect(aggs?.matching).toMatchObject({
        aggs: {
          [by]: {
            aggs: {
              pages: {
                terms: { order: { weight: 'desc' } },
                aggs: {
                  weight,
                  bounced: {
                    aggs: { weight },
                  },
                },
              },
            },
          },
        },
      });
    }
  });

  it('says when pages were left out of the list', async () => {
    const client = clientWith(60, {
      withRoutes: 60,
      byRoute: terms([bucket('/', 50, 5)], 10),
      byPath: terms([]),
    });

    await expect(getEntryPages(client, PARAMS)).resolves.toMatchObject({ isComplete: false });
  });

  it('says when every summary was written before they named pages by route', async () => {
    const client = clientWith(40, {
      withRoutes: 0,
      byRoute: terms([]),
      byPath: terms([bucket('/products/jacket', 40, 4)]),
    });

    await expect(getEntryPages(client, PARAMS)).resolves.toMatchObject({
      summariesWithoutRoutes: true,
    });
  });

  it('lists the sessions that viewed, failed a request on and ended on each page', async () => {
    const client = clientWith(100, {
      withRoutes: 100,
      byRoute: terms([bucket('/', 100, 10)]),
      byPath: terms([]),
      pages: {
        viewed: routeTerms({ '/': 100, '/cart': 60, '/about': 5 }),
        failed_requests: routeTerms({ '/cart': 12 }),
        exits: routeTerms({ '/': 20, '/cart': 30, '/thanks': 4 }),
      },
    });

    await expect(getEntryPages(client, PARAMS)).resolves.toMatchObject({
      // Most views first; a page missing from a list has none in it
      pageSessions: [
        { page: '/', viewed: 100, recordedViewed: 100, failedRequests: 0, exits: 20 },
        { page: '/cart', viewed: 60, recordedViewed: 60, failedRequests: 12, exits: 30 },
        { page: '/about', viewed: 5, recordedViewed: 5, failedRequests: 0, exits: 0 },
        // Exited from beyond the first pages of its journeys, which the views are counted in
        { page: '/thanks', viewed: 0, recordedViewed: 0, failedRequests: 0, exits: 4 },
      ],
      pageSessionsComplete: { viewed: true, failedRequests: true, exits: true },
    });
  });

  it('extrapolates the sessions of each page for sampling, and keeps those recorded', async () => {
    const client = clientWith(100, {
      withRoutes: 100,
      byRoute: terms([bucket('/cart', 10, 0)]),
      byPath: terms([]),
      pages: {
        viewed: routeTerms({ '/cart': 10 }, 0, { '/cart': 100 }),
        failed_requests: routeTerms({ '/cart': 2 }, 0, { '/cart': 20 }),
        exits: routeTerms({ '/cart': 5 }, 0, { '/cart': 49.6 }),
      },
    });

    await expect(getEntryPages(client, PARAMS)).resolves.toMatchObject({
      pageSessions: [
        { page: '/cart', viewed: 100, recordedViewed: 10, failedRequests: 20, exits: 50 },
      ],
    });
  });

  it('says which list left pages out', async () => {
    const client = clientWith(100, {
      withRoutes: 100,
      byRoute: terms([bucket('/', 100, 10)]),
      byPath: terms([]),
      pages: {
        viewed: routeTerms({ '/': 100 }, 7),
        failed_requests: routeTerms({ '/': 1 }),
        exits: routeTerms({ '/': 20 }, 3),
      },
    });

    await expect(getEntryPages(client, PARAMS)).resolves.toMatchObject({
      pageSessionsComplete: { viewed: false, failedRequests: true, exits: false },
    });
  });
});
