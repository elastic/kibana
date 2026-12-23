/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { KIBANA_DYNAMIC_VALUE_TYPES } from '../../common/constants';
import { buildKibanaApiSpec, type RegisteredRouteInfo } from './kibana_api_spec';

const route = (overrides: Partial<RegisteredRouteInfo>): RegisteredRouteInfo => ({
  path: '/api/example',
  method: 'get',
  access: 'public',
  ...overrides,
});

describe('buildKibanaApiSpec', () => {
  it('returns a spec shaped like Console Elasticsearch definitions', () => {
    const spec = buildKibanaApiSpec([route({ path: '/api/data_views' })]);

    expect(spec).toEqual({
      name: 'kibana',
      globals: {},
      endpoints: {
        'GET api/data_views': { patterns: ['api/data_views'], methods: ['GET'] },
      },
    });
  });

  it('keeps methods on the same path separate so query params and body rules do not leak across methods', () => {
    const spec = buildKibanaApiSpec([
      route({
        path: '/api/spaces/space',
        method: 'get',
        queryParams: [{ name: 'include' }],
      }),
      route({
        path: '/api/spaces/space',
        method: 'post',
        requestBody: { id: '', name: '' },
      }),
    ]);

    expect(spec.endpoints['GET api/spaces/space']).toEqual({
      patterns: ['api/spaces/space'],
      methods: ['GET'],
      url_params: { include: '' },
    });
    expect(spec.endpoints['POST api/spaces/space']).toEqual({
      patterns: ['api/spaces/space'],
      methods: ['POST'],
      data_autocomplete_rules: { id: '', name: '' },
    });
  });

  it('attaches enum path params and curated dynamic cluster-value markers', () => {
    const spec = buildKibanaApiSpec([
      route({
        path: '/api/spaces/space/{id}',
        method: 'get',
      }),
      route({
        path: '/api/items/{type}',
        method: 'get',
        pathParams: [{ name: 'type', options: ['a', 'b'] }],
      }),
    ]);

    expect(spec.endpoints['GET api/spaces/space/{id}'].url_components).toEqual({
      id: KIBANA_DYNAMIC_VALUE_TYPES.SPACE_ID,
    });
    expect(spec.endpoints['GET api/items/{type}'].url_components).toEqual({
      type: ['a', 'b'],
    });
  });

  it('maps query parameter flags, enums, and free-form values', () => {
    const spec = buildKibanaApiSpec([
      route({
        path: '/api/search',
        queryParams: [
          { name: 'sort', options: ['asc', 'desc'] },
          { name: 'overwrite', flag: true },
          { name: 'query' },
        ],
      }),
    ]);

    expect(spec.endpoints['GET api/search'].url_params).toEqual({
      sort: ['asc', 'desc'],
      overwrite: '__flag__',
      query: '',
    });
  });
});
