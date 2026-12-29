/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  isHttpMethod,
  operationAt,
  parametersOf,
  pathItemEntries,
  pathItemOf,
} from './openapi_paths';

const document = {
  paths: {
    '/items': { get: { operationId: 'listItems' } },
    '/shared': { $ref: '#/components/pathItems/Shared' },
  },
  'x-ms-paths': { '/?comp=list': { get: { operationId: 'listBlobs' } } },
  components: { pathItems: { Shared: { post: { operationId: 'share' } } } },
};

describe('pathItemEntries', () => {
  it('lists the paths of `paths` and then `x-ms-paths`', () => {
    expect(pathItemEntries(document).map(([path]) => path)).toEqual([
      '/items',
      '/shared',
      '/?comp=list',
    ]);
  });
});

describe('pathItemOf', () => {
  it('follows a Path Item ref, and reads `x-ms-paths`', () => {
    expect(pathItemOf(document, '/shared')).toEqual({ post: { operationId: 'share' } });
    expect(pathItemOf(document, '/?comp=list')).toBeDefined();
    expect(pathItemOf(document, '/missing')).toBeUndefined();
  });
});

describe('operationAt', () => {
  it('finds an operation by method in any case', () => {
    expect(operationAt(document, 'GET', '/items')).toEqual({ operationId: 'listItems' });
    expect(operationAt(document, 'post', '/shared')).toEqual({ operationId: 'share' });
    expect(operationAt(document, 'delete', '/items')).toBeUndefined();
  });
});

describe('isHttpMethod', () => {
  it('tells an operation key from the other keys of a Path Item', () => {
    expect(isHttpMethod('patch')).toBe(true);
    expect(isHttpMethod('parameters')).toBe(false);
  });
});

describe('parametersOf', () => {
  it("follows refs, and lets an operation override its path's parameters", () => {
    const limit = { name: 'limit', in: 'query', schema: { type: 'integer' } };
    const spec = { components: { parameters: { Limit: limit } } };
    const pathItem = {
      parameters: [
        { name: 'id', in: 'path', required: true },
        { name: 'limit', in: 'query', description: "the path's" },
        { name: 'id', in: 'query' },
      ],
    };
    const operation = {
      parameters: [
        { $ref: '#/components/parameters/Limit' },
        { $ref: '#/components/parameters/Missing' },
      ],
    };

    expect(parametersOf(spec, pathItem, operation)).toEqual([
      { name: 'id', in: 'path', required: true },
      limit,
      { name: 'id', in: 'query' },
    ]);
  });

  it('gives none for an operation without parameters', () => {
    expect(parametersOf({}, {}, {})).toEqual([]);
  });
});
