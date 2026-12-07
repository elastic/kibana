/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { toCanonicalJson } from './canonical_json';

const canonical = (data: unknown) => toCanonicalJson(JSON.stringify(data));

describe('toCanonicalJson', () => {
  it('ignores the order of object keys, at any depth', () => {
    expect(canonical({ a: 1, b: { c: [{ d: 1, e: 2 }] } })).toBe(
      canonical({ b: { c: [{ e: 2, d: 1 }] }, a: 1 })
    );
  });

  it('sorts every key by code unit, integer-like keys included', () => {
    expect(canonical({ b: 1, 10: 2, 9: 3, a: 4 })).toBe('{"10":2,"9":3,"a":4,"b":1}');
  });

  it('tells apart data that differs in values or in array order', () => {
    expect(canonical({ a: 1 })).not.toBe(canonical({ a: 2 }));
    expect(canonical([1, 2])).not.toBe(canonical([2, 1]));
  });

  it('keeps arrays and scalars, which phase 1 accepts as event data', () => {
    expect(canonical([1, 'two', { b: true, a: null }])).toBe('[1,"two",{"a":null,"b":true}]');
    expect(canonical('text')).not.toBe(canonical(42));
    expect(canonical(null)).not.toBe(canonical(false));
  });
});
