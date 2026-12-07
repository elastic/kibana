/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { hashCanonicalJson } from './canonical_json';

const hash = (data: unknown) => hashCanonicalJson(JSON.stringify(data));

describe('hashCanonicalJson', () => {
  it('ignores the order of object keys, at any depth', () => {
    expect(hash({ a: 1, b: { c: [{ d: 1, e: 2 }] } })).toBe(
      hash({ b: { c: [{ e: 2, d: 1 }] }, a: 1 })
    );
  });

  it('tells apart data that differs in values or in array order', () => {
    expect(hash({ a: 1 })).not.toBe(hash({ a: 2 }));
    expect(hash([1, 2])).not.toBe(hash([2, 1]));
  });

  it('hashes arrays and scalars, which phase 1 accepts as event data', () => {
    expect(hash([1, 'two'])).toMatch(/^[0-9a-f]{64}$/);
    expect(hash('text')).not.toBe(hash(42));
    expect(hash(null)).not.toBe(hash(false));
  });
});
