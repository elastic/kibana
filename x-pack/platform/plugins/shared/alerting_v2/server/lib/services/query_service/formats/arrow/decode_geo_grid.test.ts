/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { decodeGeohash, decodeGeohex, decodeGeotile } from './decode_geo_grid';

describe('decodeGeohash', () => {
  it.each([
    ['u', 417n],
    ['u33dc0', 14010750470n],
    ['u33dc0cpke7v', 15043928765091762108n],
    ['zzzzzzzzzzzz', 18446744073709551612n],
  ])('formats the cell id of %s', (geohash, cellId) => {
    expect(decodeGeohash(cellId)).toBe(geohash);
  });

  it.each([0n, 13n])('throws on a cell id whose level is out of range', (cellId) => {
    expect(() => decodeGeohash(cellId)).toThrow();
  });

  it('throws on a value that is not a 64-bit integer', () => {
    expect(() => decodeGeohash(417)).toThrow();
  });
});

describe('decodeGeohex', () => {
  it('formats the H3 index as hexadecimal', () => {
    expect(decodeGeohex(0x8a1fb46622dffffn)).toBe('8a1fb46622dffff');
  });

  it('formats a negative long as its unsigned hexadecimal, as Long.toHexString does', () => {
    expect(decodeGeohex(-1n)).toBe('ffffffffffffffff');
  });

  it('throws on a value that is not a 64-bit integer', () => {
    expect(() => decodeGeohex('8a1fb46622dffff')).toThrow();
  });
});

describe('decodeGeotile', () => {
  it('formats the struct as zoom/x/y', () => {
    expect(decodeGeotile({ zoom: 7, x: 64, y: 43 })).toBe('7/64/43');
  });

  it('formats a tile at the finest zoom', () => {
    expect(decodeGeotile({ zoom: 29, x: 536870911, y: 268435456 })).toBe('29/536870911/268435456');
  });

  it('throws on a struct with a missing component', () => {
    expect(() => decodeGeotile({ zoom: 7, x: 64 })).toThrow();
  });

  it('throws on a struct with a non-integer component', () => {
    expect(() => decodeGeotile({ zoom: 7, x: 64, y: '43' })).toThrow();
  });
});
