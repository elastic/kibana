/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { resolveLocalObject, resolveLocalRef } from './json_pointer';

const document = {
  components: {
    schemas: {
      Id: { $ref: '#/components/schemas/Uuid' },
      Uuid: { type: 'string', format: 'uuid' },
      'a/b': { type: 'integer' },
      Loop: { $ref: '#/components/schemas/Back' },
      Back: { $ref: '#/components/schemas/Loop' },
    },
  },
};

describe('resolveLocalRef', () => {
  it('follows a chain of local refs', () => {
    expect(resolveLocalRef(document, { $ref: '#/components/schemas/Id' })).toEqual({
      type: 'string',
      format: 'uuid',
    });
  });

  it('decodes escaped pointer tokens', () => {
    expect(resolveLocalRef(document, { $ref: '#/components/schemas/a~1b' })).toEqual({
      type: 'integer',
    });
  });

  it('returns a value without a ref, and a non-local ref, as is', () => {
    const external = { $ref: 'other.yaml#/Pet' };
    expect(resolveLocalRef(document, 'text')).toBe('text');
    expect(resolveLocalRef(document, external)).toBe(external);
  });

  it('returns undefined for a dangling ref', () => {
    expect(resolveLocalRef(document, { $ref: '#/components/schemas/Missing' })).toBeUndefined();
  });

  it('stops at the ref that closes a loop', () => {
    expect(resolveLocalRef(document, { $ref: '#/components/schemas/Loop' })).toEqual({
      $ref: '#/components/schemas/Loop',
    });
  });
});

describe('resolveLocalObject', () => {
  it('gives an empty object for what is not one', () => {
    expect(resolveLocalObject(document, { $ref: '#/components/schemas/Missing' })).toEqual({});
    expect(resolveLocalObject(document, ['a'])).toEqual({});
  });
});
