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
  /** A client whose search finds `total` summaries, of which the filters match `matching`. */
  const clientWith = (
    total: number,
    matching?: {
      withRoutes: number;
      byRoute: ReturnType<typeof terms>;
      byPath: ReturnType<typeof terms>;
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
        { page: '/', sessions: 30, bounceRate: 0.4 },
        { page: '/products/{slug}', sessions: 15, bounceRate: 0 },
      ],
      isComplete: true,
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
        { page: '/products/jacket', sessions: 40, bounceRate: 0.1 },
        { page: '/cart', sessions: 20, bounceRate: 0.5 },
      ],
      isComplete: true,
      summariesWithoutRoutes: false,
    });
  });

  it('is empty without summaries', async () => {
    await expect(getEntryPages(clientWith(0), PARAMS)).resolves.toEqual({
      hasSummaries: false,
      entryPages: [],
      isComplete: true,
      summariesWithoutRoutes: false,
    });
  });

  it('has summaries when the filters match none of them', async () => {
    const client = clientWith(20, { withRoutes: 0, byRoute: terms([]), byPath: terms([]) });

    await expect(getEntryPages(client, PARAMS)).resolves.toEqual({
      hasSummaries: true,
      entryPages: [],
      isComplete: true,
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
        { page: '/products/{slug}', sessions: 30, bounceRate: 0 },
        { page: '/', sessions: 13, bounceRate: 0.4 },
      ],
    });
    const { runtime_mappings: runtimeMappings, aggs } = buildEntryPagesRequest(PARAMS);
    expect(runtimeMappings).toMatchObject({
      digital_experience_session_weight: {
        type: 'double',
        script: { params: { field: 'session.sampling_rate' } },
      },
    });
    for (const by of ['by_route', 'by_path']) {
      expect(aggs?.matching).toMatchObject({
        aggs: {
          [by]: {
            aggs: {
              pages: {
                terms: { order: { weight: 'desc' } },
                aggs: {
                  weight: { sum: { field: 'digital_experience_session_weight' } },
                  bounced: {
                    aggs: { weight: { sum: { field: 'digital_experience_session_weight' } } },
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
});
