/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  computeMetricDelta,
  formatDuration,
  formatMetricValue,
  formatPercentChange,
  formatPerDayRate,
} from './formatters';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('formatDuration', () => {
  it.each([
    [0, '< 1m'],
    [59 * SECOND, '< 1m'],
    [MINUTE, '1m'],
    [42 * MINUTE + 30 * SECOND, '42m'],
    [3 * HOUR, '3h'],
    [3 * HOUR + 20 * MINUTE, '3h 20m'],
    [DAY, '1d'],
    [4 * DAY + 6 * HOUR + 59 * MINUTE, '4d 6h'],
  ])('formats %d ms as %s', (durationMs, expected) => {
    expect(formatDuration(durationMs)).toBe(expected);
  });
});

describe('formatMetricValue', () => {
  it('renders null as an em dash and zero as 0', () => {
    expect(formatMetricValue(null)).toBe('—');
    expect(formatMetricValue(null, 'percent')).toBe('—');
    expect(formatMetricValue(0)).toBe('0');
  });

  it('formats plain numbers by default', () => {
    expect(formatMetricValue(12345.678)).toBe('12,345.68');
  });

  it('formats ratios as percentages', () => {
    expect(formatMetricValue(0.1234, 'percent')).toBe('12.3%');
    expect(formatMetricValue(0, 'percent')).toBe('0%');
  });

  it('formats millisecond durations at the right scale', () => {
    expect(formatMetricValue(850, 'duration_ms')).toBe('850ms');
    expect(formatMetricValue(2450, 'duration_ms')).toBe('2.5s');
    expect(formatMetricValue(3 * HOUR + 20 * MINUTE, 'duration_ms')).toBe('3h 20m');
  });
});

describe('formatPerDayRate', () => {
  it('formats a daily rate', () => {
    expect(formatPerDayRate(12.44)).toBe('12.4/day');
    expect(formatPerDayRate(0)).toBe('0/day');
  });

  it('returns null when the rate is suppressed', () => {
    expect(formatPerDayRate(null)).toBeNull();
  });
});

describe('computeMetricDelta', () => {
  it('returns null when either value is missing', () => {
    expect(computeMetricDelta(null, 5)).toBeNull();
    expect(computeMetricDelta(5, null)).toBeNull();
  });

  it('returns null when both values are zero', () => {
    expect(computeMetricDelta(0, 0)).toBeNull();
  });

  it('computes increases and decreases relative to the previous value', () => {
    expect(computeMetricDelta(150, 100)).toEqual({
      percentChange: 50,
      direction: 'up',
    });
    expect(computeMetricDelta(75, 100)).toEqual({
      percentChange: -25,
      direction: 'down',
    });
    expect(computeMetricDelta(0, 40)).toEqual({
      percentChange: -100,
      direction: 'down',
    });
  });

  it('reports flat when the value did not change', () => {
    expect(computeMetricDelta(7, 7)).toEqual({
      percentChange: 0,
      direction: 'flat',
    });
  });

  it('reports a finite change when growing from zero', () => {
    expect(computeMetricDelta(12, 0)).toEqual({
      percentChange: 100,
      direction: 'up',
    });
  });
});

describe('formatPercentChange', () => {
  it('adds an explicit sign except for zero', () => {
    expect(formatPercentChange(12.5)).toBe('+12.5%');
    expect(formatPercentChange(-25)).toBe('-25%');
    expect(formatPercentChange(0)).toBe('0%');
  });
});
