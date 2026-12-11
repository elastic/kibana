/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatJavaDouble, formatJavaInstant, toJavaFloatValue } from './java_format';

describe('formatJavaDouble', () => {
  it.each([
    [1, '1.0'],
    [-12.5, '-12.5'],
    [0, '0.0'],
    [-0, '-0.0'],
    [23.72749998781085, '23.72749998781085'],
    [0.001, '0.001'],
    [0.0001, '1.0E-4'],
    [1.5e-5, '1.5E-5'],
    [9999999.5, '9999999.5'],
    [1e7, '1.0E7'],
    [-123456789.123, '-1.23456789123E8'],
    [1e23, '1.0E23'],
    [Number.MAX_VALUE, '1.7976931348623157E308'],
    [Number.MIN_VALUE, '4.9E-324'],
    [-Number.MIN_VALUE, '-4.9E-324'],
    [2 * Number.MIN_VALUE, '9.9E-324'],
    [NaN, 'NaN'],
    [Infinity, 'Infinity'],
    [-Infinity, '-Infinity'],
  ])('formats %p as Java Double.toString does', (value, formatted) => {
    expect(formatJavaDouble(value)).toBe(formatted);
  });
});

describe('toJavaFloatValue', () => {
  it.each([
    [Math.fround(0.3), 0.3],
    [Math.fround(0.2), 0.2],
    [Math.fround(1e-5), 1e-5],
    [Math.fround(-1.5), -1.5],
    [Math.fround(3.3333333), 3.3333333],
    [Math.fround(16777217), 16777216],
    [Math.fround(3.4028235e38), 3.4028235e38],
    [Math.fround(1.4e-45), 1.4e-45],
    [0, 0],
  ])('reads %p back as the %p Java Float.toString prints', (float, printed) => {
    expect(toJavaFloatValue(float)).toBe(printed);
  });

  it('throws on a number that is not a 32-bit float', () => {
    expect(() => toJavaFloatValue(0.1)).toThrow();
  });
});

describe('formatJavaInstant', () => {
  it.each([
    ['2026-02-01T12:30:00.123Z', '2026-02-01T12:30:00.123Z'],
    ['1969-12-31T23:59:59.999Z', '1969-12-31T23:59:59.999Z'],
    ['0001-01-01T00:00:00.000Z', '0001-01-01T00:00:00.000Z'],
    ['-000001-06-01T00:00:00.000Z', '-0001-06-01T00:00:00.000Z'],
    ['+010000-01-01T00:00:00.000Z', '+10000-01-01T00:00:00.000Z'],
  ])('formats %s as %s', (isoDate, formatted) => {
    expect(formatJavaInstant(Date.parse(isoDate))).toBe(formatted);
  });

  it('throws on millis beyond the range of a JavaScript date', () => {
    expect(() => formatJavaInstant(9e15)).toThrow();
  });
});
