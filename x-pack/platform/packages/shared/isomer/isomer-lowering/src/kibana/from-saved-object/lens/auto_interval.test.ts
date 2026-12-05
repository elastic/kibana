/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { calcAutoIntervalLessThan, calcAutoIntervalNear, dateHistogramSpan } from './auto_interval';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('calcAutoIntervalNear and calcAutoIntervalLessThan', () => {
  // Cases from Kibana's own `calc_auto_interval.test.ts`.
  it.each([
    [100, 200, 2],
    [1000, 1_000, 1],
    [1000, 1000 * HOUR, HOUR],
    [100, HOUR, 30_000],
    [25, DAY, HOUR],
    [1000, 365 * DAY, 12 * HOUR],
    [100000, 365 * DAY, 5 * MINUTE],
  ])('near: %d buckets over %d ms is %d ms', (count, duration, expected) => {
    expect(calcAutoIntervalNear(count, duration)).toBe(expected);
  });

  it.each([
    [1000, 30 * DAY, 30 * MINUTE],
    [1000, 7 * DAY, 10 * MINUTE],
    [100, HOUR, 30_000],
  ])('less than: %d buckets over %d ms is %d ms', (count, duration, expected) => {
    expect(calcAutoIntervalLessThan(count, duration)).toBe(expected);
  });
});

describe('dateHistogramSpan', () => {
  it.each([
    ['15 minutes', 15 * MINUTE, '30s'],
    ['24 hours', DAY, '30m'],
    ['7 days', 7 * DAY, '3h'],
    ['30 days', 30 * DAY, '12h'],
    ['1 year', 365 * DAY, '1w'],
    ['5 years', 5 * 365 * DAY, '30d'],
  ])('sizes auto over %s as Lens does', (_range, duration, span) => {
    expect(dateHistogramSpan('auto', duration)).toBe(span);
    expect(dateHistogramSpan(undefined, duration)).toBe(span);
  });

  it('takes histogram:barTarget and scales up to histogram:maxBars', () => {
    expect(dateHistogramSpan('auto', 7 * DAY, { barTarget: 100, maxBars: 1000 })).toBe('1h');
    expect(dateHistogramSpan('auto', 7 * DAY, { barTarget: 50, maxBars: 10 })).toBe('12h');
  });

  it('keeps an explicit interval unless the range would hold more than maxBars', () => {
    expect(dateHistogramSpan('1d', 7 * DAY)).toBe('1d');
    expect(dateHistogramSpan('d', 7 * DAY)).toBe('1d');
    expect(dateHistogramSpan('1m', 30 * DAY)).toBe('30m');
  });

  it('writes months and years as words, so no reader takes `M` for minutes', () => {
    expect(dateHistogramSpan('1M', 365 * DAY)).toBe('1 month');
    expect(dateHistogramSpan('y', 3 * 365 * DAY)).toBe('1 year');
  });

  it('falls back to 1h with no time range, as Lens does', () => {
    expect(dateHistogramSpan('auto', undefined)).toBe('1h');
    expect(dateHistogramSpan('3h', undefined)).toBe('3h');
  });
});
