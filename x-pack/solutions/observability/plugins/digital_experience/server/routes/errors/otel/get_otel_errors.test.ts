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
