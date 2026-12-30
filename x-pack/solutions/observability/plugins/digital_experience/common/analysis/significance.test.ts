/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isSignificantProportionChange } from './significance';

describe('isSignificantProportionChange', () => {
  it('tells a change from chance', () => {
    expect(
      isSignificantProportionChange({ count: 60, total: 100 }, { count: 60, total: 80 }, 10)
    ).toBe(true);
    expect(
      isSignificantProportionChange({ count: 4, total: 13 }, { count: 1, total: 12 }, 10)
    ).toBe(false);
  });

  it('is symmetric: a drop is as significant as the same rise', () => {
    const high = { count: 80, total: 100 };
    const low = { count: 50, total: 100 };

    expect(isSignificantProportionChange(high, low, 10)).toBe(true);
    expect(isSignificantProportionChange(low, high, 10)).toBe(true);
  });

  it('does not judge a side of fewer than the minimum, whatever the change', () => {
    const small = { count: 5, total: 9 };
    const large = { count: 0, total: 50 };

    expect(isSignificantProportionChange(small, large, 10)).toBe(false);
    expect(isSignificantProportionChange(large, small, 10)).toBe(false);
    expect(isSignificantProportionChange(small, large, 5)).toBe(true);
  });

  it('is not significant without any variation to measure', () => {
    expect(
      isSignificantProportionChange({ count: 0, total: 20 }, { count: 0, total: 20 }, 10)
    ).toBe(false);
    expect(
      isSignificantProportionChange({ count: 20, total: 20 }, { count: 20, total: 20 }, 10)
    ).toBe(false);
  });
});
