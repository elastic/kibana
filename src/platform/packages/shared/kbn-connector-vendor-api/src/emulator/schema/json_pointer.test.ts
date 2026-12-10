/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { resolveSchema } from './json_pointer';

const item = { type: 'object', properties: { id: { type: 'string' } } };
const document = {
  openapi: '3.0.3',
  info: { title: 'Items', version: '1' },
  paths: {},
  components: {
    schemas: {
      Item: item,
      Alias: { $ref: '#/components/schemas/Item' },
      Wrapped: { allOf: [{ $ref: '#/components/schemas/Alias' }] },
      Loop: { $ref: '#/components/schemas/Loop' },
    },
    parameters: {
      Shared: { name: 'id', in: 'query', schema: { $ref: '#/components/schemas/Item' } },
    },
  },
};

describe('resolveSchema', () => {
  it('follows a chain of refs to the schema it ends at', () => {
    expect(resolveSchema(document, { $ref: '#/components/schemas/Alias' })).toBe(item);
  });

  it('resolves refs outside components/schemas', () => {
    expect(resolveSchema(document, { $ref: '#/components/parameters/Shared/schema' })).toBe(item);
  });

  it('unwraps an allOf of one schema only when asked', () => {
    const wrapped = { $ref: '#/components/schemas/Wrapped' };

    expect(resolveSchema(document, wrapped, { unwrapAllOf: true })).toBe(item);
    expect(resolveSchema(document, wrapped)).toEqual({
      allOf: [{ $ref: '#/components/schemas/Alias' }],
    });
  });

  it('gives a schema that allows anything for refs that resolve to nothing, and cycles', () => {
    expect(resolveSchema(document, { $ref: '#/components/schemas/Missing' })).toEqual({});
    expect(resolveSchema(document, { $ref: '#/components/schemas/Loop' })).toEqual({});
    expect(resolveSchema(document, 'not a schema')).toEqual({});
  });
});
