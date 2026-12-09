/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { crashFreeShareOf, crashRateOf } from './crash_rate';

const START = Date.parse('2021-01-18T12:00:00.000Z');
const END = Date.parse('2021-01-18T13:00:00.000Z');

describe('crashRateOf and crashFreeShareOf', () => {
  it('computes the crash rate and crash-free share from distinct totals and crashed counts', () => {
    expect(crashRateOf(200, 1)).toBeCloseTo(0.005);
    expect(crashFreeShareOf(200, 1)).toBeCloseTo(0.995);
    expect(crashRateOf(10, 0)).toBe(0);
    expect(crashFreeShareOf(10, 0)).toBe(1);
  });

  it('returns null when there are no sessions or installations, as when every ID is empty', () => {
    expect(crashRateOf(0, 0)).toBeNull();
    expect(crashRateOf(0, 1)).toBeNull();
    expect(crashFreeShareOf(0, 0)).toBeNull();
  });

  it('clamps COUNT_DISTINCT estimates into [0, 1] when crashed exceeds total', () => {
    expect(crashRateOf(3000, 3005)).toBe(1);
    expect(crashFreeShareOf(3000, 3005)).toBe(0);
    expect(crashRateOf(100, -1)).toBe(0);
    expect(crashFreeShareOf(100, -1)).toBe(1);
  });
});
