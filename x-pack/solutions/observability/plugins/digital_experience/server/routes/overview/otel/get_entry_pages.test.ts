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
    const { query } = buildEntryPagesRequest(PARAMS);

    expect(query.bool.filter).toEqual(
      expect.arrayContaining([
        { term: { 'service.name': 'storefront-web' } },
        { range: { start_time: { lte: new Date(3 * HOUR).toISOString() } } },
        { range: { end_time: { gte: new Date(2 * HOUR).toISOString() } } },
        {
          bool: {
            should: [{ exists: { field: 'entry_route' } }, { exists: { field: 'entry_page' } }],
            minimum_should_match: 1,
          },
        },
      ])
    );
  });

  it('names a page by its route, and by its path in a summary without routes', () => {
    const { aggs } = buildEntryPagesRequest(PARAMS);

    expect(aggs.by_route.aggs.pages.terms.field).toBe('entry_route');
    expect(aggs.by_path.filter).toEqual({
      bool: { must_not: [{ exists: { field: 'entry_route' } }] },
    });
    expect(aggs.by_path.aggs.pages.terms.field).toBe('entry_page');
  });

  it('keeps the sessions of the environment', () => {
    const { query } = buildEntryPagesRequest({ ...PARAMS, environment: 'production' });

    expect(JSON.stringify(query)).toContain('production');
  });

  it('applies the filters the summaries have, included and excluded', () => {
    const { query } = buildEntryPagesRequest({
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

    expect(query.bool.filter).toEqual(
      expect.arrayContaining([
        { terms: { 'user_agent.browser': ['Chrome'] } },
        { bool: { must_not: [{ terms: { 'user_agent.browser': ['Firefox'] } }] } },
        { terms: { 'geo.country_iso': ['DE'] } },
        { terms: { 'service.version': ['1.2.0'] } },
      ])
    );
  });

  it('leaves out the filters that read single events', () => {
    const { query } = buildEntryPagesRequest({
      ...PARAMS,
      filters: {
        pageUrl: [{ value: '/cart', exclude: false }],
        pageContains: [{ value: 'checkout', exclude: false }],
      },
    });

    expect(JSON.stringify(query)).not.toContain('/cart');
    expect(JSON.stringify(query)).not.toContain('checkout');
  });
});

describe('getEntryPages', () => {
  it('lists the pages with their sessions and bounce rate', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.search.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { total: { value: 50, relation: 'eq' }, hits: [] },
      aggregations: {
        with_routes: { doc_count: 45 },
        by_route: {
          doc_count: 45,
          pages: {
            buckets: [
              { key: '/', doc_count: 30, bounced: { doc_count: 12 } },
              { key: '/products/{slug}', doc_count: 15, bounced: { doc_count: 0 } },
            ],
          },
        },
        by_path: { doc_count: 0, pages: { buckets: [], sum_other_doc_count: 0 } },
      },
    });

    await expect(getEntryPages(client, PARAMS)).resolves.toEqual({
      entryPages: [
        { page: '/', sessions: 30, bounceRate: 0.4 },
        { page: '/products/{slug}', sessions: 15, bounceRate: 0 },
      ],
      isComplete: true,
      summariesWithoutRoutes: false,
    });
  });

  it('counts a page once from summaries written before and after routes, most sessions first', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.search.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { total: { value: 60, relation: 'eq' }, hits: [] },
      aggregations: {
        with_routes: { doc_count: 10 },
        by_route: {
          doc_count: 10,
          pages: { buckets: [{ key: '/cart', doc_count: 10, bounced: { doc_count: 2 } }] },
        },
        by_path: {
          doc_count: 50,
          pages: {
            buckets: [
              { key: '/products/jacket', doc_count: 40, bounced: { doc_count: 4 } },
              { key: '/cart', doc_count: 10, bounced: { doc_count: 8 } },
            ],
          },
        },
      },
    });

    await expect(getEntryPages(client, PARAMS)).resolves.toEqual({
      entryPages: [
        { page: '/products/jacket', sessions: 40, bounceRate: 0.1 },
        { page: '/cart', sessions: 20, bounceRate: 0.5 },
      ],
      isComplete: true,
      summariesWithoutRoutes: false,
    });
  });

  it('is empty without summaries', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.search.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 0, successful: 0, skipped: 0, failed: 0 },
      hits: { total: { value: 0, relation: 'eq' }, hits: [] },
    });

    await expect(getEntryPages(client, PARAMS)).resolves.toEqual({
      entryPages: [],
      isComplete: true,
      summariesWithoutRoutes: false,
    });
  });

  it('says when pages were left out of the list', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.search.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { total: { value: 60, relation: 'eq' }, hits: [] },
      aggregations: {
        by_route: {
          pages: {
            buckets: [{ key: '/', doc_count: 50, bounced: { doc_count: 5 } }],
            sum_other_doc_count: 10,
          },
        },
        by_path: { pages: { buckets: [] } },
      },
    });

    await expect(getEntryPages(client, PARAMS)).resolves.toMatchObject({ isComplete: false });
  });

  it('says when every summary was written before they named pages by route', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.search.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { total: { value: 40, relation: 'eq' }, hits: [] },
      aggregations: {
        with_routes: { doc_count: 0 },
        by_route: { doc_count: 0, pages: { buckets: [] } },
        by_path: {
          doc_count: 40,
          pages: {
            buckets: [{ key: '/products/jacket', doc_count: 40, bounced: { doc_count: 4 } }],
          },
        },
      },
    });

    await expect(getEntryPages(client, PARAMS)).resolves.toMatchObject({
      summariesWithoutRoutes: true,
    });
  });
});
