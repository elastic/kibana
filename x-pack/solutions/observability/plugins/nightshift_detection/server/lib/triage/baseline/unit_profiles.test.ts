/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BASELINE_SETTINGS } from './constants';
import { getUnitProfile, KNOWN_UNITS } from './unit_profiles';

describe('getUnitProfile', () => {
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
  it.each(KNOWN_UNITS)('has a min_delta of its own for %s', (unit) => {
    expect(Object.hasOwn(BASELINE_SETTINGS.min_delta, unit)).toBe(true);
  });

  it('keeps the same 50 ms floor in every latency unit', () => {
    const { ms, us, s } = BASELINE_SETTINGS.min_delta;

    expect([ms, us / 1_000, s * 1_000]).toEqual([50, 50, 50]);
  });
});
