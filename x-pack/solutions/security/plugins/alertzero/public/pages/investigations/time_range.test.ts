/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getHistogramBucketCount, resolveTimeRange, type ResolvedTimeRange } from './time_range';

const NOW = new Date('2026-06-15T12:00:00.000Z');
const ms = (iso: string): number => new Date(iso).getTime();

const range = (from: string, to: string): ResolvedTimeRange => ({ from: ms(from), to: ms(to) });

describe('resolveTimeRange', () => {
  it('resolves relative bounds against now', () => {
    expect(resolveTimeRange('now-7d', 'now', NOW)).toEqual(
      range('2026-06-08T12:00:00.000Z', '2026-06-15T12:00:00.000Z')
    );
  });

  it('resolves absolute bounds as they are', () => {
    expect(resolveTimeRange('2026-06-01T00:00:00.000Z', '2026-06-02T00:00:00.000Z', NOW)).toEqual(
      range('2026-06-01T00:00:00.000Z', '2026-06-02T00:00:00.000Z')
    );
  });

  it('is undefined for bounds that are not a range', () => {
    expect(resolveTimeRange('now', 'now-1d', NOW)).toBeUndefined();
  });
});

describe('getHistogramBucketCount', () => {
  it.each([
    ['now-7d', 'now', 48],
    ['now-48h', 'now', 48],
    ['now-24h', 'now', 24],
    ['now-90m', 'now', 2],
    ['now-10m', 'now', 1],
  ])('asks for %s to %s in %d buckets', (from, to, expected) => {
    expect(getHistogramBucketCount(from, to, NOW)).toBe(expected);
  });

  it('asks for the default number of buckets when the bounds are not a range', () => {
    expect(getHistogramBucketCount('now', 'now-1d', NOW)).toBe(48);
  });
});
