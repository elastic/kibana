/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { getOtelErrors } from './get_otel_errors';

const PARAMS = { indices: LOCAL_INDICES, serviceName: 'shop', start: 10, end: 20 };
const HISTOGRAM_RANGE = {
  start: '1970-01-01T00:00:00.010Z',
  end: '1970-01-01T00:00:00.020Z',
};

describe('getOtelErrors', () => {
  it('groups the errors in ES|QL, in the application and environment, and searches the environments', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([]));
    client.search.mockResolvedValue({} as never);

    await getOtelErrors({ esClient, ...PARAMS, environment: 'production' });

    const [[query]] = client.esql.query.mock.calls;
    expect(query?.query).toContain('FROM logs-*.otel-*');
    expect(query?.query).not.toContain('FORK');
    expect(query?.filter?.bool?.filter).toContainEqual({
      range: { '@timestamp': { gte: 10, lte: 20, format: 'epoch_millis' } },
    });
    expect(query?.filter?.bool?.filter).toContainEqual({ term: { 'service.name': 'shop' } });
    expect(JSON.stringify(query?.filter)).toContain('production');
    expect(query).toMatchObject({ allow_partial_results: false });
    const [[request]] = client.search.mock.calls;
    expect(request?.index).toBe('logs-*.otel-*');
    expect(request?.query?.bool?.filter).toContainEqual({ term: { 'service.name': 'shop' } });
    // The picker lists every environment, whichever one the groups are in.
    expect(JSON.stringify(request?.query)).not.toContain('production');
    expect(request?.aggs).not.toHaveProperty('filterOptions');
    expect(request).not.toHaveProperty('runtime_mappings');
  });

  it('filters groups by error type and optional route even without requesting facet counts', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([]));
    client.search.mockResolvedValue({} as never);

    await getOtelErrors({
      esClient,
      ...PARAMS,
      filters: { pageUrl: [{ value: '/products/:id?', exclude: false }] },
      facets: { errorType: [{ value: 'TypeError', exclude: true }] },
    });

    const [[query]] = client.esql.query.mock.calls;
    expect(query?.query).toContain('filter_page_url IN ("/products/:id?")');
    expect(query?.filter?.bool?.filter).toContainEqual({
      bool: { must_not: [{ terms: { 'exception.type': ['TypeError'] } }] },
    });
  });

  it('keeps navigation in the impact denominator when filtering by error type', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([]));
    client.search.mockResolvedValue({} as never);

    await getOtelErrors({
      esClient,
      ...PARAMS,
      includeImpact: true,
      includeFilterOptions: true,
      facets: { errorType: [{ value: 'TypeError', exclude: false }] },
    });

    const [[query]] = client.esql.query.mock.calls;
    expect(query?.filter?.bool?.filter).toContainEqual({
      bool: {
        should: [
          { terms: { event_name: ['browser.navigation', 'browser.navigation_timing'] } },
          { bool: { filter: [{ terms: { 'exception.type': ['TypeError'] } }] } },
        ],
        minimum_should_match: 1,
      },
    });
    expect(client.search.mock.calls[0][0]?.aggs).toHaveProperty('filterOptions');
  });

  it('widens only the impact query and includes all groups in the summary before limiting the table', async () => {
    const { client, esClient } = createTracedEsClientMock();
    const kuery = { term: { 'browser.name': 'Chrome' } };
    const groups = Array.from({ length: 101 }, (_, index) => ({
      fingerprint: `group-${index}`,
      events: 2,
      previous_count: index,
      sessions: 1,
      bucket_0: 2,
      first_seen: HISTOGRAM_RANGE.start,
      last_seen: HISTOGRAM_RANGE.end,
    }));
    client.esql.query.mockResolvedValue(
      esqlResponse([
        { is_current: false, groups: 250 },
        {
          is_current: true,
          total: 240,
          sessions: 4,
          total_sessions: 8,
          nav_views: 12,
          load_views: 7,
          bucket_0: 240,
        },
        { is_current: true, app_version: '2.0', first_seen: HISTOGRAM_RANGE.start },
        ...groups,
        { is_current: false, app_version: '1.0', first_seen: '1970-01-01T00:00:00.005Z' },
        { is_current: true, groups: 120 },
        {
          is_current: false,
          total: 6000,
          sessions: 10,
          total_sessions: 15,
          nav_views: 0,
          load_views: 5,
        },
      ])
    );
    client.search.mockResolvedValue({} as never);

    const response = await getOtelErrors({
      esClient,
      ...PARAMS,
      includeImpact: true,
      environment: 'production',
      kuery,
    });

    const [[query]] = client.esql.query.mock.calls;
    expect(query?.filter?.bool?.filter).toContainEqual({
      range: { '@timestamp': { gte: 0, lte: 20, format: 'epoch_millis' } },
    });
    expect(query?.filter?.bool?.filter).toContainEqual(kuery);
    expect(JSON.stringify(query?.filter)).toContain('production');
    expect(client.search.mock.calls[0][0]?.query?.bool?.filter).toContainEqual({
      range: { '@timestamp': { gte: 10, lte: 20, format: 'epoch_millis' } },
    });
    expect(response.errors).toHaveLength(100);
    expect(response.hasMoreErrors).toBe(true);
    expect(response.errors[0]).toMatchObject({
      fingerprint: 'group-0',
      sessions: 1,
      previousCount: 0,
      firstSeen: HISTOGRAM_RANGE.start,
    });
    expect(response.errors[99]).toMatchObject({ fingerprint: 'group-99', previousCount: 99 });
    expect(response.summary).toEqual({
      current: { total: 240, groups: 120, sessions: 4, totalSessions: 8, pageViews: 12 },
      previous: { total: 6000, groups: 250, sessions: 10, totalSessions: 15, pageViews: 0 },
      releases: [{ version: '2.0', firstSeen: HISTOGRAM_RANGE.start }],
      histogram: [240, ...Array(23).fill(0)],
    });
  });

  it('keeps previous-only errors and current page views when there are no current errors', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(
      esqlResponse([
        { is_current: true, total: 0, sessions: 0, nav_views: 3, load_views: 2 },
        { is_current: false, groups: 1 },
        { is_current: false, total: 5, sessions: 2, nav_views: 0, load_views: 0 },
      ])
    );
    client.search.mockResolvedValue({} as never);

    await expect(
      getOtelErrors({ esClient, ...PARAMS, includeImpact: true })
    ).resolves.toMatchObject({
      errors: [],
      hasMoreErrors: false,
      summary: {
        current: { total: 0, groups: 0, sessions: 0, pageViews: 3 },
        previous: { total: 5, groups: 1, sessions: 2, pageViews: 0 },
        histogram: Array(24).fill(0),
      },
    });
  });

  it('returns the groups of the query, most frequent first', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(
      esqlResponse([
        {
          fingerprint: 'a',
          events: 5,
          last_seen: '2021-01-18T12:30:00.000Z',
          type: 'TypeError',
          message: 'x is undefined',
          stacktrace: 'TypeError: x is undefined\n    at app.js:10:5',
          bucket_0: 2,
          bucket_1: 3,
        },
        { fingerprint: 'b', events: 2, last_seen: '2021-01-18T12:20:00.000Z' },
      ])
    );
    client.search.mockResolvedValue({} as never);

    await expect(getOtelErrors({ esClient, ...PARAMS })).resolves.toEqual({
      serviceName: 'shop',
      errors: [
        {
          fingerprint: 'a',
          type: 'TypeError',
          stacktrace: 'TypeError: x is undefined\n    at app.js:10:5',
          message: 'x is undefined',
          count: 5,
          lastSeen: '2021-01-18T12:30:00.000Z',
          histogram: [2, 3, ...Array(22).fill(0)],
        },
        {
          fingerprint: 'b',
          type: null,
          stacktrace: null,
          message: null,
          count: 2,
          lastSeen: '2021-01-18T12:20:00.000Z',
          histogram: Array(24).fill(0),
        },
      ],
      hasMoreErrors: false,
      environments: [],
      histogramRange: HISTOGRAM_RANGE,
    });
  });

  it('returns no errors and no environments when the indices hold nothing', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([]));
    client.search.mockResolvedValue({} as never);

    await expect(getOtelErrors({ esClient, ...PARAMS })).resolves.toEqual({
      serviceName: 'shop',
      errors: [],
      hasMoreErrors: false,
      environments: [],
      histogramRange: HISTOGRAM_RANGE,
    });
  });

  it('returns contextual counts with exact selected values only on request', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([]));
    client.search.mockResolvedValue({
      aggregations: {
        environments: { buckets: [] },
        environmentNames: { buckets: [] },
        environmentNotDefined: { doc_count: 0 },
        filterOptions: {
          errorType: {
            values: { buckets: [{ key: 'TypeError', doc_count: 2 }] },
            selected: {
              buckets: [
                { key: 'TypeError', doc_count: 3 },
                { key: 'SyntaxError', doc_count: 0 },
              ],
            },
          },
          browser: { values: { buckets: [{ key: 'Chrome', doc_count: 7 }] } },
        },
      },
    } as never);

    const response = await getOtelErrors({ esClient, ...PARAMS, includeFilterOptions: true });
    expect(response.filterOptions).toEqual({
      errorType: [
        { key: 'TypeError', count: 3 },
        { key: 'SyntaxError', count: 0 },
      ],
      browser: [{ key: 'Chrome', count: 7 }],
      os: [],
      device: [],
      country: [],
      appVersion: [],
      pageUrl: [],
    });
    await expect(getOtelErrors({ esClient, ...PARAMS })).resolves.not.toHaveProperty(
      'filterOptions'
    );
  });

  it('lists the environments of the application, "Not defined" first', async () => {
    const { client, esClient } = createTracedEsClientMock();
    client.esql.query.mockResolvedValue(esqlResponse([]));
    client.search.mockResolvedValue({
      aggregations: {
        environments: { buckets: [{ key: 'production' }] },
        environmentNames: { buckets: [{ key: 'staging' }] },
        environmentNotDefined: { doc_count: 1 },
      },
    } as never);

    const { environments } = await getOtelErrors({ esClient, ...PARAMS });

    expect(environments).toEqual(['ENVIRONMENT_NOT_DEFINED', 'production', 'staging']);
  });

  it('fails when a query fails, instead of reporting no errors', async () => {
    const groupsFailure = createTracedEsClientMock();
    groupsFailure.client.esql.query.mockRejectedValue(new Error('esql_exception'));
    groupsFailure.client.search.mockResolvedValue({} as never);
    await expect(getOtelErrors({ esClient: groupsFailure.esClient, ...PARAMS })).rejects.toThrow(
      'esql_exception'
    );

    const searchFailure = createTracedEsClientMock();
    searchFailure.client.esql.query.mockResolvedValue(esqlResponse([]));
    searchFailure.client.search.mockRejectedValue(new Error('search_phase_execution_exception'));
    await expect(getOtelErrors({ esClient: searchFailure.esClient, ...PARAMS })).rejects.toThrow(
      'search_phase_execution_exception'
    );
  });
});
