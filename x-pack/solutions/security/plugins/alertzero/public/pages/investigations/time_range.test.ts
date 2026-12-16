/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getHistogramBucketCount,
  isAtNow,
  moveTimeRange,
  resolveTimeRange,
  type ResolvedTimeRange,
} from './time_range';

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

describe('moveTimeRange', () => {
  const day = range('2026-06-10T00:00:00.000Z', '2026-06-11T00:00:00.000Z');

  it('moves back by the length of the range', () => {
    expect(moveTimeRange(day, 'previous', NOW)).toEqual({
      createdFrom: '2026-06-09T00:00:00.000Z',
      createdTo: '2026-06-10T00:00:00.000Z',
    });
  });

  it('moves forward by the length of the range', () => {
    expect(moveTimeRange(day, 'next', NOW)).toEqual({
      createdFrom: '2026-06-11T00:00:00.000Z',
      createdTo: '2026-06-12T00:00:00.000Z',
    });
  });

  it('doubles the range around its centre when zooming out', () => {
    expect(moveTimeRange(day, 'zoomOut', NOW)).toEqual({
      createdFrom: '2026-06-09T12:00:00.000Z',
      createdTo: '2026-06-11T12:00:00.000Z',
    });
  });

  it('slides a move that would pass now back, keeping its length', () => {
    const recent = range('2026-06-14T00:00:00.000Z', '2026-06-15T00:00:00.000Z');

    expect(moveTimeRange(recent, 'next', NOW)).toEqual({
      createdFrom: '2026-06-14T12:00:00.000Z',
      createdTo: '2026-06-15T12:00:00.000Z',
    });
  });

  it('zooms out of a range that ends now by extending it into the past only', () => {
    const lastWeek = range('2026-06-08T12:00:00.000Z', '2026-06-15T12:00:00.000Z');

    expect(moveTimeRange(lastWeek, 'zoomOut', NOW)).toEqual({
      createdFrom: '2026-06-01T12:00:00.000Z',
      createdTo: '2026-06-15T12:00:00.000Z',
    });
  });
});

describe('isAtNow', () => {
  it('is true for a range that reaches now and false for an earlier one', () => {
    expect(isAtNow(range('2026-06-08T12:00:00.000Z', '2026-06-15T12:00:00.000Z'), NOW)).toBe(true);
    expect(isAtNow(range('2026-06-08T12:00:00.000Z', '2026-06-15T11:00:00.000Z'), NOW)).toBe(false);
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
