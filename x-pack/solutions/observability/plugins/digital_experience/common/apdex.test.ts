/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  apdexRating,
  apdexScore,
  formatApdexThreshold,
  isValidApdexThresholdMs,
  MAX_APDEX_THRESHOLD_MS,
  MIN_APDEX_THRESHOLD_MS,
} from './apdex';

describe('apdexScore', () => {
  it('is (satisfied + tolerating / 2) / timed page loads (E1)', () => {
    expect(apdexScore({ satisfied: 700, tolerating: 200, frustrated: 100 })).toBeCloseTo(0.8);
  });

  it('is 1 when every page load is satisfied and 0 when every one is frustrated', () => {
    expect(apdexScore({ satisfied: 10, tolerating: 0, frustrated: 0 })).toBe(1);
    expect(apdexScore({ satisfied: 0, tolerating: 0, frustrated: 10 })).toBe(0);
  });

  it('is null without any timed page load, not 0 or 1', () => {
    expect(apdexScore({ satisfied: 0, tolerating: 0, frustrated: 0 })).toBeNull();
  });
});

describe('isValidApdexThresholdMs', () => {
  it('accepts integers within the bounds, bounds included', () => {
    expect(isValidApdexThresholdMs(MIN_APDEX_THRESHOLD_MS)).toBe(true);
    expect(isValidApdexThresholdMs(3000)).toBe(true);
    expect(isValidApdexThresholdMs(MAX_APDEX_THRESHOLD_MS)).toBe(true);
  });

  it('rejects values out of the bounds, fractions and non-numbers', () => {
    expect(isValidApdexThresholdMs(MIN_APDEX_THRESHOLD_MS - 1)).toBe(false);
    expect(isValidApdexThresholdMs(MAX_APDEX_THRESHOLD_MS + 1)).toBe(false);
    expect(isValidApdexThresholdMs(2500.5)).toBe(false);
    expect(isValidApdexThresholdMs(NaN)).toBe(false);
    expect(isValidApdexThresholdMs(Infinity)).toBe(false);
  });
});

describe('formatApdexThreshold', () => {
  it('shows seconds to the millisecond, without trailing zeros', () => {
    expect(formatApdexThreshold(3000)).toBe('3 s');
    expect(formatApdexThreshold(2500)).toBe('2.5 s');
    expect(formatApdexThreshold(100)).toBe('0.1 s');
    expect(formatApdexThreshold(60000)).toBe('60 s');
    expect(formatApdexThreshold(2540)).toBe('2.54 s');
    expect(formatApdexThreshold(2549)).toBe('2.549 s');
  });
});

describe('apdexRating', () => {
  it('rates good from 0.85, fair from 0.70 and poor below', () => {
    expect(apdexRating(1)).toBe('good');
    expect(apdexRating(0.85)).toBe('good');
    expect(apdexRating(0.8499)).toBe('fair');
    expect(apdexRating(0.7)).toBe('fair');
    expect(apdexRating(0.6999)).toBe('poor');
    expect(apdexRating(0)).toBe('poor');
  });
});
