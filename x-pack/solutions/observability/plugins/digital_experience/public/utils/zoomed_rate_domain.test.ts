/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getZoomedRateDomain } from './zoomed_rate_domain';

describe('getZoomedRateDomain', () => {
  it('zooms into sub-percent differences instead of spanning 0% to 100%', () => {
    const lowRates = getZoomedRateDomain([0.005, 0.009]) as { min: number; max: number };
    expect(lowRates.min).toBeGreaterThanOrEqual(0);
    expect(lowRates.max).toBeLessThan(0.02);

    const highRates = getZoomedRateDomain([0.995, 0.999]) as { min: number; max: number };
    expect(highRates.min).toBeGreaterThan(0.99);
    expect(highRates.max).toBeLessThanOrEqual(1);
  });

  it('bounds all-zero rates at [0, 0.01] and all-one rates at [0.99, 1]', () => {
    expect(getZoomedRateDomain([0, 0])).toEqual({ min: 0, max: 0.01 });
    expect(getZoomedRateDomain([1, 1])).toEqual({ min: 0.99, max: 1 });
  });

  it('keeps at least 0.20 percentage points of span so two-decimal ticks never collide', () => {
    const domain = getZoomedRateDomain([0.005, 0.0051]) as { min: number; max: number };
    expect(domain.max - domain.min).toBeGreaterThanOrEqual(0.002 - 1e-9);
    expect(domain.min).toBeGreaterThanOrEqual(0);
    expect(domain.max).toBeLessThanOrEqual(1);
  });

  it('returns undefined when no points are available', () => {
    expect(getZoomedRateDomain([])).toBeUndefined();
  });
});
