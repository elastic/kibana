/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BASELINE_SETTINGS } from './constants';
import { getUnitProfile, KNOWN_UNITS } from './unit_profiles';

describe('getUnitProfile', () => {
  it.each([
    ['ms', { scale: 'log', zero_fill: false, count_floor: false, to_ms: 1, known: true }],
    ['us', { scale: 'log', zero_fill: false, count_floor: false, to_ms: 0.001, known: true }],
    ['s', { scale: 'log', zero_fill: false, count_floor: false, to_ms: 1000, known: true }],
    ['ratio', { scale: 'linear', zero_fill: false, count_floor: false, known: true }],
    ['count', { scale: 'linear', zero_fill: true, count_floor: true, known: true }],
  ])('returns the profile of %s', (unit, expected) => {
    expect(getUnitProfile(unit)).toEqual(expected);
  });

  it.each(['widgets', '', 'constructor', 'toString', '__proto__', 'hasOwnProperty'])(
    'falls back to the generic profile for the unit %p',
    (unit) => {
      expect(getUnitProfile(unit)).toEqual({
        scale: 'linear',
        zero_fill: false,
        count_floor: false,
        known: false,
      });
    }
  );

  it('does not share its result between calls', () => {
    const first = getUnitProfile('count');
    first.zero_fill = false;
    expect(getUnitProfile('count').zero_fill).toBe(true);
  });
});

describe('the unit table and the settings', () => {
  it('lists the latency units, ratio and count', () => {
    expect([...KNOWN_UNITS].sort()).toEqual(['count', 'ms', 'ratio', 's', 'us']);
  });

  it.each(KNOWN_UNITS)('has a min_delta of its own for %s', (unit) => {
    expect(Object.hasOwn(BASELINE_SETTINGS.min_delta, unit)).toBe(true);
  });

  it('keeps the same 50 ms floor in every latency unit', () => {
    const { ms, us, s } = BASELINE_SETTINGS.min_delta;

    expect([ms, us / 1_000, s * 1_000]).toEqual([50, 50, 50]);
  });
});
