/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { stringifyValue } from './stringify_value';

describe('stringifyValue', () => {
  it.each([
    [null, ''],
    [undefined, ''],
    ['text', 'text'],
    ['', ''],
    [42, '42'],
    [1.5, '1.5'],
    [true, 'true'],
    [false, 'false'],
    [BigInt(10), '10'],
  ])('turns %j into %j', (value, expected) => {
    expect(stringifyValue(value)).toBe(expected);
  });

  it('joins the elements of an array with a comma', () => {
    expect(stringifyValue(['a', 'b'])).toBe('a,b');
    expect(stringifyValue([1, true, 'c'])).toBe('1,true,c');
  });

  it('turns empty elements of an array into empty strings', () => {
    expect(stringifyValue([null, 'x', undefined])).toBe(',x,');
  });

  it('flattens nested arrays', () => {
    expect(stringifyValue([['a', 'b'], 'c'])).toBe('a,b,c');
  });

  it('writes an object as JSON', () => {
    expect(stringifyValue({ a: 1, b: { c: 'd' } })).toBe('{"a":1,"b":{"c":"d"}}');
  });

  it('writes an object inside an array as JSON', () => {
    expect(stringifyValue([{ a: 1 }, 'b'])).toBe('{"a":1},b');
  });
});
