/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { schema } from '@kbn/config-schema';
import type { RouterRoute, VersionedRouterRoute } from '@kbn/core-http-server';
import { extractRouteSchemas } from './extract_route_schemas';

describe('extractRouteSchemas', () => {
  it('returns an empty object when a route has no validation schemas', () => {
    const route = {
      path: '/api/example',
      method: 'get',
      isVersioned: false,
      options: {},
      handler: jest.fn(),
    } as unknown as RouterRoute;

    expect(extractRouteSchemas(route)).toEqual({});
  });

  it('extracts enum, boolean, and free-form query parameters', () => {
    const route = {
      path: '/api/example',
      method: 'get',
      isVersioned: false,
      options: {},
      handler: jest.fn(),
      validationSchemas: {
        request: {
          query: schema.object({
            perPage: schema.number(),
            sortOrder: schema.oneOf([schema.literal('asc'), schema.literal('desc')]),
            internal: schema.boolean(),
            search: schema.maybe(schema.string()),
          }),
        },
      },
    } as unknown as RouterRoute;

    expect(extractRouteSchemas(route).queryParams).toEqual(
      expect.arrayContaining([
        { name: 'perPage' },
        { name: 'sortOrder', options: ['asc', 'desc'] },
        { name: 'internal', flag: true },
        { name: 'search' },
      ])
    );
  });

  it('extracts enum path parameters and omits free-form path parameters', () => {
    const route = {
      path: '/api/items/{type}/{id}',
      method: 'get',
      isVersioned: false,
      options: {},
      handler: jest.fn(),
      validationSchemas: {
        request: {
          params: schema.object({
            type: schema.oneOf([schema.literal('dashboard'), schema.literal('lens')]),
            id: schema.string(),
          }),
        },
      },
    } as unknown as RouterRoute;

    expect(extractRouteSchemas(route).pathParams).toEqual([
      { name: 'type', options: ['dashboard', 'lens'] },
    ]);
  });

  it('extracts request body fields with booleans, enums, arrays, and nested objects capped at depth 3', () => {
    const route = {
      path: '/api/example',
      method: 'post',
      isVersioned: false,
      options: {},
      handler: jest.fn(),
      validationSchemas: {
        request: {
          body: schema.object({
            name: schema.string(),
            enabled: schema.boolean(),
            count: schema.number(),
            mode: schema.oneOf([schema.literal('fast'), schema.literal('safe')]),
            tags: schema.arrayOf(schema.string()),
            level1: schema.object({
              level2: schema.object({
                level3: schema.object({
                  tooDeep: schema.string(),
                }),
              }),
            }),
          }),
        },
      },
    } as unknown as RouterRoute;

    expect(extractRouteSchemas(route).requestBody).toEqual({
      name: '',
      enabled: { __one_of: [true, false] },
      count: 0,
      mode: { __one_of: ['fast', 'safe'] },
      tags: [''],
      level1: {
        level2: {
          level3: {},
        },
      },
    });
  });

  it('preserves JSON scalar types for nullable booleans and merges object union branches', () => {
    const route = {
      path: '/api/union',
      method: 'post',
      isVersioned: false,
      options: {},
      handler: jest.fn(),
      validationSchemas: {
        request: {
          body: schema.oneOf([
            schema.object({
              kind: schema.literal('a'),
              flag: schema.nullable(schema.boolean()),
              shared: schema.object({ aField: schema.string() }),
            }),
            schema.object({
              kind: schema.literal('b'),
              shared: schema.object({ bField: schema.number() }),
            }),
          ]),
        },
      },
    } as unknown as RouterRoute;

    expect(extractRouteSchemas(route).requestBody).toEqual({
      kind: { __one_of: ['a', 'b'] },
      flag: { __one_of: [true, false] },
      shared: {
        aField: '',
        bField: 0,
      },
    });
  });

  it('extracts schemas from the newest version of a versioned route', () => {
    const route = {
      path: '/api/versioned',
      method: 'post',
      isVersioned: true,
      options: { access: 'public' },
      handlers: [
        {
          options: {
            version: '2023-10-31',
            validate: {
              request: {
                query: schema.object({ space: schema.maybe(schema.string()) }),
                body: schema.object({ title: schema.string() }),
              },
            },
          },
          handler: jest.fn(),
        },
      ],
    } as unknown as VersionedRouterRoute;

    expect(extractRouteSchemas(route)).toEqual({
      queryParams: [{ name: 'space' }],
      requestBody: { title: '' },
    });
  });
});
