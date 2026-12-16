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
        { exists: { field: 'entry_page' } },
      ])
    );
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
  it('lists the pages with their extrapolated sessions and bounce rate across mixed sampling rates', async () => {
    const client = elasticsearchServiceMock.createElasticsearchClient();
    client.search.mockResolvedValue({
      took: 1,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { total: { value: 50, relation: 'eq' }, hits: [] },
      aggregations: {
        entry_pages: {
          buckets: [
            // e.g. 2 sessions at 0.25 (weight 8) + 2 at 0.5 (weight 4) = 12; 1 bounced at 0.25 (weight 4) + 1 at 1 (weight 1) = 5 -> 5/12
            {
              key: '/',
              doc_count: 5,
              weight: { value: 12.5 },
              bounced: { doc_count: 2, weight: { value: 5 } },
            },
            {
              key: '/products',
              doc_count: 15,
              weight: { value: 30 },
              bounced: { doc_count: 0, weight: { value: 0 } },
            },
          ],
        },
      },
    });

    await expect(getEntryPages(client, PARAMS)).resolves.toEqual({
      entryPages: [
        { page: '/', sessions: 13, bounceRate: 0.4 },
        { page: '/products', sessions: 30, bounceRate: 0 },
      ],
    });
    expect(buildEntryPagesRequest(PARAMS)).toMatchObject({
      runtime_mappings: {
        digital_experience_session_weight: {
          type: 'double',
          script: { params: { field: 'session.sampling_rate' } },
        },
      },
      aggs: {
        entry_pages: {
          terms: { field: 'entry_page', order: { weight: 'desc' } },
          aggs: {
            weight: { sum: { field: 'digital_experience_session_weight' } },
            bounced: { aggs: { weight: { sum: { field: 'digital_experience_session_weight' } } } },
          },
        },
      },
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
    });
  });
});
