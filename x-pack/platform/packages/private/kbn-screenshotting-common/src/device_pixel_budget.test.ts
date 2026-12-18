/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  MAX_DEVICE_PIXELS,
  getDevicePixels,
  isWithinDevicePixelBudget,
} from './device_pixel_budget';

describe('device pixel budget', () => {
  it('counts output pixels as width × height × zoom²', () => {
    expect(getDevicePixels({ width: 1440, height: 2000 }, 2)).toBe(11_520_000);
  });

  it('admits a typical dashboard at zoom 2', () => {
    expect(isWithinDevicePixelBudget({ width: 1440, height: 2000 })).toBe(true);
  });

  it('admits a wide window at the budget, at zoom 1', () => {
    // 10000 x 10000 steps down to zoom 1 and is exactly 100Mpx.
    expect(getDevicePixels({ width: 10_000, height: 10_000 }, 1)).toBe(MAX_DEVICE_PIXELS);
    expect(isWithinDevicePixelBudget({ width: 10_000, height: 10_000 })).toBe(true);
  });

  it('refuses a capture over the budget even at zoom 1', () => {
    expect(isWithinDevicePixelBudget({ width: 14_400, height: 7000 })).toBe(false);
  });
});
