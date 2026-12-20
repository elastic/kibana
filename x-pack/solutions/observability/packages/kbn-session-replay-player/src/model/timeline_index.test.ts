/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TimelineIndex } from './timeline_index';

describe('TimelineIndex', () => {
  it('is empty until timestamps are added', () => {
    const index = new TimelineIndex();

    expect(index.size).toBe(0);
    expect(index.startTimestamp).toBeUndefined();
    expect(index.endTimestamp).toBeUndefined();
    expect(index.durationMs).toBe(0);
    expect(index.firstTimestampAfter(0)).toBeUndefined();
  });

  it('tracks start, end and duration across appended pages', () => {
    const index = new TimelineIndex();

    index.add([100, 200]);
    expect(index.durationMs).toBe(100);

    index.add([300, 5_100]);
    expect(index.startTimestamp).toBe(100);
    expect(index.endTimestamp).toBe(5_100);
    expect(index.durationMs).toBe(5_000);
    expect(index.size).toBe(4);
  });

  it('keeps timestamps sorted when a page arrives out of order or overlaps earlier events', () => {
    const index = new TimelineIndex();

    index.add([100, 400]);
    index.add([300, 200]);

    expect(index.firstTimestampAfter(150)).toBe(200);
    expect(index.firstTimestampAfter(250)).toBe(300);
    expect(index.firstTimestampAfter(350)).toBe(400);
  });

  it('ignores empty pages', () => {
    const index = new TimelineIndex();

    index.add([]);

    expect(index.size).toBe(0);
  });

  describe('idleRanges', () => {
    it('reports the gaps between the events the viewer caused, as offsets from the start', () => {
      const index = new TimelineIndex();

      index.add([1_000, 1_500, 2_000, 12_000, 12_500], [1_500, 2_000, 12_000]);

      expect(index.idleRanges()).toEqual([{ startMs: 1_000, endMs: 11_000 }]);
    });

    it('does not count page changes that nobody caused as activity', () => {
      const index = new TimelineIndex();

      index.add([0, 3_000, 6_000, 9_000]);

      expect(index.idleRanges()).toEqual([{ startMs: 0, endMs: 9_000 }]);
    });

    it('extends with later pages, and keeps activity sorted when a page arrives out of order', () => {
      const index = new TimelineIndex();
      index.add([0, 1_000], [1_000]);
      expect(index.idleRanges()).toEqual([]);

      index.add([20_000, 8_000], [20_000, 8_000]);

      expect(index.idleRanges()).toEqual([
        { startMs: 1_000, endMs: 8_000 },
        { startMs: 8_000, endMs: 20_000 },
      ]);
    });

    it('reuses the result until another page is added', () => {
      const index = new TimelineIndex();
      index.add([0, 10_000], [5_000]);

      const first = index.idleRanges();

      expect(index.idleRanges()).toBe(first);
      expect(index.idleRanges(1_000)).not.toBe(first);

      index.add([11_000], [11_000]);
      expect(index.idleRanges(1_000)).not.toBe(first);
    });

    it('reports nothing before anything has loaded', () => {
      expect(new TimelineIndex().idleRanges()).toEqual([]);
    });

    it('marks contiguous video spans active and only long gaps between segments idle', () => {
      const index = new TimelineIndex();
      index.add(
        [1_000, 16_000, 16_000, 31_000],
        [],
        [
          { start: 1_000, end: 16_000 },
          { start: 16_000, end: 31_000 },
        ]
      );
      expect(index.durationMs).toBe(30_000);
      expect(index.idleRanges()).toEqual([]);

      index.add([41_000, 56_000], [], [{ start: 41_000, end: 56_000 }]);
      expect(index.durationMs).toBe(55_000);
      expect(index.idleRanges()).toEqual([{ startMs: 30_000, endMs: 40_000 }]);
    });
  });

  describe('firstTimestampAfter', () => {
    const index = new TimelineIndex();
    index.add([10, 20, 20, 30]);

    it.each([
      [5, 10],
      [10, 20],
      [20, 30],
      [25, 30],
      [30, undefined],
      [99, undefined],
    ])('returns the first timestamp strictly after %d', (timestamp, expected) => {
      expect(index.firstTimestampAfter(timestamp)).toBe(expected);
    });
  });
});
