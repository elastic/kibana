/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { flattenObjectKeys } from './flatten_object_keys';

const noCharge = (): void => {};

describe('flattenObjectKeys', () => {
  it('joins the path to each leaf with dots', () => {
    expect(
      flattenObjectKeys(
        { session: { user_agents: ['curl'], source_ips: ['10.0.0.1'] }, n: 3 },
        noCharge
      )
    ).toEqual({ 'session.user_agents': ['curl'], 'session.source_ips': ['10.0.0.1'], n: 3 });
  });

  it('treats arrays, null and empty objects as leaves', () => {
    expect(flattenObjectKeys({ a: [{ b: 1 }], c: null, d: {} }, noCharge)).toEqual({
      a: [{ b: 1 }],
      c: null,
      d: {},
    });
  });

  it('keeps the last value when a dotted key and a nested path spell the same name', () => {
    expect(flattenObjectKeys({ 'a.b': 1, a: { b: 2 } }, noCharge)).toEqual({ 'a.b': 2 });
    expect(flattenObjectKeys({ a: { b: 2 }, 'a.b': 1 }, noCharge)).toEqual({ 'a.b': 1 });
  });

  it('keeps an empty key as part of the dotted name instead of treating it as the root', () => {
    expect(flattenObjectKeys({ '': { a: 1 }, a: 2 }, noCharge)).toEqual({ '.a': 1, a: 2 });
    expect(flattenObjectKeys({ a: { '': 1 } }, noCharge)).toEqual({ 'a.': 1 });
  });

  it('charges the length of every path it builds', () => {
    const charges: number[] = [];
    flattenObjectKeys({ ab: { c: 1, de: 2 } }, (size) => charges.push(size));
    // `ab`, `ab.c`, `ab.de`
    expect(charges).toEqual([2, 4, 5]);
  });

  it('stops before building more paths once the charge throws', () => {
    const chargeMemory = jest.fn((size: number): void => {
      if (size > 3) {
        throw new RangeError('memory alloc limit exceeded');
      }
    });
    expect(() => flattenObjectKeys({ ab: { c: 1, de: 2 } }, chargeMemory)).toThrow(RangeError);
    expect(chargeMemory).toHaveBeenCalledTimes(2);
  });

  it('returns a value that is not a plain object unchanged', () => {
    expect(flattenObjectKeys(undefined, noCharge)).toBeUndefined();
    expect(flattenObjectKeys('text', noCharge)).toBe('text');
    expect(flattenObjectKeys(['a'], noCharge)).toEqual(['a']);
  });
});
