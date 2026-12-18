/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { JsonObject } from './json_pointer';
import { getAtTokens, resolveLocalObject, resolveLocalRef, setAtTokens } from './json_pointer';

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

describe('reading and setting by pointer tokens', () => {
  // As JSON.parse reads a vendor spec: `__proto__` is an ordinary key.
  const parsed = (): JsonObject =>
    JSON.parse('{"components":{"__proto__":{"polluted":{"type":"string"}}}}');

  afterEach(() => {
    expect(Object.prototype).not.toHaveProperty('polluted');
  });

  it("reads a spec's __proto__ key as data, and nothing inherited", () => {
    expect(getAtTokens(parsed(), ['components', '__proto__', 'polluted'])).toEqual({
      type: 'string',
    });
    expect(getAtTokens({}, ['constructor'])).toBeUndefined();
  });

  it('sets under a __proto__ key without touching any prototype', () => {
    const projected: JsonObject = {};
    setAtTokens(projected, ['components', '__proto__', 'polluted'], { type: 'string' });
    expect(Object.keys(projected.components as JsonObject)).toEqual(['__proto__']);
    expect(getAtTokens(projected, ['components', '__proto__', 'polluted'])).toEqual({
      type: 'string',
    });
  });
});
