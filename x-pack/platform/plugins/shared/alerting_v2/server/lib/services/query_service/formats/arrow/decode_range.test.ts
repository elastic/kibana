/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { decodeDateRange, decodeDoubleRange } from './decode_range';

describe('decodeDateRange', () => {
  it('formats the bounds as UTC ISO-8601 instants', () => {
    expect(
      decodeDateRange({
        from: Date.parse('2026-01-01T00:00:00.000Z'),
        to: Date.parse('2026-02-01T12:30:00.123Z'),
      })
    ).toBe('2026-01-01T00:00:00.000Z..2026-02-01T12:30:00.123Z');
  });

  it('formats a negative year as Java does', () => {
    expect(decodeDateRange({ from: Date.parse('-000001-06-01T00:00:00.000Z'), to: 0 })).toBe(
      '-0001-06-01T00:00:00.000Z..1970-01-01T00:00:00.000Z'
    );
  });

  it('throws on a struct with a missing bound', () => {
    expect(() => decodeDateRange({ from: 0 })).toThrow();
  });

  it('throws on a bound that is not epoch millis', () => {
    expect(() => decodeDateRange({ from: '2026-01-01', to: 0 })).toThrow();
  });
});

describe('decodeDoubleRange', () => {
  it('formats the bounds in Java double notation', () => {
    expect(decodeDoubleRange({ from: 0.1, to: 1.5e7 })).toBe('0.1..1.5E7');
  });

  it('formats open bounds as infinities', () => {
    expect(decodeDoubleRange({ from: null, to: 1 })).toBe('-Infinity..1.0');
    expect(decodeDoubleRange({ from: 1, to: null })).toBe('1.0..Infinity');
  });

  it('throws on a struct with a missing bound', () => {
    expect(() => decodeDoubleRange({ to: 1 })).toThrow();
  });

  it('throws on a bound that is not a double', () => {
    expect(() => decodeDoubleRange({ from: '1', to: 2 })).toThrow();
  });
});
