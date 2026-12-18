/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findIdleRanges, idleRangeAt, IDLE_THRESHOLD_MS } from './idle_ranges';

describe('findIdleRanges', () => {
  it('finds the gaps between user actions that exceed the threshold', () => {
    const ranges = findIdleRanges({
      activityOffsetsMs: [1_000, 2_000, 12_000, 13_000],
      durationMs: 14_000,
    });

    expect(ranges).toEqual([{ startMs: 2_000, endMs: 12_000 }]);
  });

  it('does not report a gap equal to the threshold', () => {
    const ranges = findIdleRanges({
      activityOffsetsMs: [0, IDLE_THRESHOLD_MS],
      durationMs: IDLE_THRESHOLD_MS,
    });

    expect(ranges).toEqual([]);
  });

  it('counts the start and the end of the recording as activity', () => {
    const ranges = findIdleRanges({ activityOffsetsMs: [6_000, 7_000], durationMs: 13_000 });

    expect(ranges).toEqual([
      { startMs: 0, endMs: 6_000 },
      { startMs: 7_000, endMs: 13_000 },
    ]);
  });

  it('reports a recording without any user action as one inactive stretch', () => {
    expect(findIdleRanges({ activityOffsetsMs: [], durationMs: 10_000 })).toEqual([
      { startMs: 0, endMs: 10_000 },
    ]);
  });

  it('reports nothing for a recording shorter than the threshold', () => {
    expect(findIdleRanges({ activityOffsetsMs: [], durationMs: IDLE_THRESHOLD_MS })).toEqual([]);
  });

  it('honours a custom threshold', () => {
    const ranges = findIdleRanges({
      activityOffsetsMs: [1_000],
      durationMs: 3_000,
      thresholdMs: 500,
    });

    expect(ranges).toEqual([
      { startMs: 0, endMs: 1_000 },
      { startMs: 1_000, endMs: 3_000 },
    ]);
  });

  it('keeps actions outside the recording within it', () => {
    const ranges = findIdleRanges({ activityOffsetsMs: [-5_000, 20_000], durationMs: 10_000 });

    expect(ranges).toEqual([{ startMs: 0, endMs: 10_000 }]);
  });

  it.each([0, -1, Number.NaN])('reports nothing for a duration of %s', (durationMs) => {
    expect(findIdleRanges({ activityOffsetsMs: [1_000], durationMs })).toEqual([]);
  });
});

describe('idleRangeAt', () => {
  const ranges = [
    { startMs: 1_000, endMs: 5_000 },
    { startMs: 8_000, endMs: 20_000 },
    { startMs: 30_000, endMs: 40_000 },
  ];

  it('includes the start of a range and excludes its end', () => {
    expect(idleRangeAt(ranges, 1_000)).toBe(ranges[0]);
    expect(idleRangeAt(ranges, 4_999)).toBe(ranges[0]);
    expect(idleRangeAt(ranges, 5_000)).toBeUndefined();
  });

  it('finds any range among several', () => {
    expect(idleRangeAt(ranges, 12_000)).toBe(ranges[1]);
    expect(idleRangeAt(ranges, 35_000)).toBe(ranges[2]);
  });

  it('returns nothing between ranges, before the first or after the last', () => {
    expect(idleRangeAt(ranges, 0)).toBeUndefined();
    expect(idleRangeAt(ranges, 6_000)).toBeUndefined();
    expect(idleRangeAt(ranges, 99_000)).toBeUndefined();
  });

  it('returns nothing without ranges', () => {
    expect(idleRangeAt([], 1_000)).toBeUndefined();
  });

  it('returns nothing for an offset that is not a finite number', () => {
    expect(idleRangeAt(ranges, NaN)).toBeUndefined();
    expect(idleRangeAt(ranges, Infinity)).toBeUndefined();
  });
});
