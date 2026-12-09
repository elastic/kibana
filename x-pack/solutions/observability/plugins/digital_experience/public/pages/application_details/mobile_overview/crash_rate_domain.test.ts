/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { crashRateYDomain } from './crash_rate_domain';

describe('crashRateYDomain', () => {
  it('starts at 0 and leaves 10% of headroom above the highest rate', () => {
    const { min, max } = crashRateYDomain([0.002, 0.01, null, 0.004]);

    expect(min).toBe(0);
    expect(max).toBeCloseTo(0.011);
  });

  it('puts a series where nothing crashed on the baseline of a 0%–1% axis', () => {
    expect(crashRateYDomain([0, null, 0])).toEqual({ min: 0, max: 0.01 });
  });

  it('gives the same axis without any rate', () => {
    expect(crashRateYDomain([])).toEqual({ min: 0, max: 0.01 });
  });
});
