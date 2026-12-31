/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  DURATION_ESTIMATE_STEPS,
  estimateMeanDuration,
  estimateSelectedMeanDuration,
  estimateSelectedPercentile,
  getDurationEstimatePoints,
  getSelectionDocumentFilters,
  getSelectionDurationRange,
  getSelectionHistogramAggregations,
  getSelectionWindow,
} from './trace_selection';

const MINUTE = 60_000;
const range = { start: 10 * MINUTE, end: 25 * MINUTE };

describe('getSelectionWindow', () => {
  it('is the range without a selection', () => {
    expect(getSelectionWindow(range)).toEqual(range);
    expect(getSelectionWindow(range, {})).toEqual(range);
  });

  it('is the window of the selection, never outside the range', () => {
    expect(getSelectionWindow(range, { start: 12 * MINUTE, end: 14 * MINUTE })).toEqual({
      start: 12 * MINUTE,
      end: 14 * MINUTE,
    });
    expect(getSelectionWindow(range, { start: 0, end: 60 * MINUTE })).toEqual(range);
  });
});

describe('getSelectionDocumentFilters', () => {
  it('filters nothing without a selection', () => {
    expect(getSelectionDocumentFilters(range)).toEqual([]);
    expect(getSelectionDocumentFilters(range, { minDuration: 5, maxDuration: 10 })).toEqual([]);
  });

  it('ends the window before its last millisecond, where the next minute starts', () => {
    expect(getSelectionDocumentFilters(range, { start: 12 * MINUTE, end: 14 * MINUTE })).toEqual([
      { range: { '@timestamp': { gte: 12 * MINUTE, lt: 14 * MINUTE, format: 'epoch_millis' } } },
    ]);
  });

  it('leaves an end of the window that is the end of the range to the range', () => {
    expect(getSelectionDocumentFilters(range, { start: 12 * MINUTE, end: range.end })).toEqual([
      { range: { '@timestamp': { gte: 12 * MINUTE, lt: undefined, format: 'epoch_millis' } } },
    ]);
    expect(getSelectionDocumentFilters(range, { start: range.start, end: range.end })).toEqual([]);
  });

  it('keeps the failed traces alone for a selection about failures', () => {
    expect(getSelectionDocumentFilters(range, { failedOnly: true })).toEqual([
      { term: { 'event.outcome': 'failure' } },
    ]);
  });
});

describe('getSelectionDurationRange', () => {
  it('is nothing without a duration to narrow to', () => {
    expect(getSelectionDurationRange()).toBeUndefined();
    expect(getSelectionDurationRange({ start: 1, end: 2 })).toBeUndefined();
    // From nothing up: the bottom row of the map, which takes anything faster too.
    expect(getSelectionDurationRange({ minDuration: 0 })).toBeUndefined();
  });

  it('is open on the side the selection has no bound for', () => {
    expect(getSelectionDurationRange({ minDuration: 0, maxDuration: 500 })).toEqual({
      from: undefined,
      to: 500,
    });
    expect(getSelectionDurationRange({ minDuration: 200 })).toEqual({ from: 200, to: undefined });
    expect(getSelectionDurationRange({ minDuration: 200, maxDuration: 500 })).toEqual({
      from: 200,
      to: 500,
    });
  });
});

describe('getDurationEstimatePoints', () => {
  it('steps evenly on a log scale from one bound to the other', () => {
    const points = getDurationEstimatePoints(1000, 1_000_000, 3);
    expect(points).toHaveLength(4);
    expect(points[0]).toBe(1000);
    expect(points[1]).toBeCloseTo(10_000);
    expect(points[2]).toBeCloseTo(100_000);
    expect(points[3]).toBe(1_000_000);
  });

  it('has a point more than it has steps, ascending', () => {
    const points = getDurationEstimatePoints(250, 9_000_000);
    expect(points).toHaveLength(DURATION_ESTIMATE_STEPS + 1);
    expect(points.every((point, index) => index === 0 || point > points[index - 1])).toBe(true);
  });

  it('survives a range of nothing, and one from zero', () => {
    expect(getDurationEstimatePoints(500, 500)).toEqual([500]);
    expect(getDurationEstimatePoints(0, 1000, 3)[0]).toBe(1);
  });
});

describe('estimateMeanDuration', () => {
  /** The percentile rank of each point in a set of durations, as Elasticsearch reports it. */
  const rank = (durations: number[], points: number[]) =>
    points.map(
      (point) => (100 * durations.filter((duration) => duration <= point).length) / durations.length
    );
  const mean = (durations: number[]) =>
    durations.reduce((sum, duration) => sum + duration, 0) / durations.length;

  it('is the duration every transaction inside has', () => {
    const durations = [100, 100, 100, 5000, 5000];
    const points = getDurationEstimatePoints(1000, 10_000);
    const estimate = estimateMeanDuration(points, rank(durations, points));
    // Within half a step of the 32 the range is read in.
    expect(estimate).toBeGreaterThan(5000 / 1.04);
    expect(estimate).toBeLessThan(5000 * 1.04);
  });

  it('weighs the durations inside by how many there are, and leaves out those outside', () => {
    const inside = [2000, 2000, 2000, 8000];
    const durations = [10, 20, 30, ...inside, 500_000];
    const points = getDurationEstimatePoints(1000, 10_000);
    const estimate = estimateMeanDuration(points, rank(durations, points));
    expect(estimate).toBeGreaterThan(mean(inside) / 1.04);
    expect(estimate).toBeLessThan(mean(inside) * 1.04);
  });

  it('stays close over a range of many decades', () => {
    const inside = Array.from({ length: 200 }, (_, index) => 1000 * Math.pow(1.05, index));
    const points = getDurationEstimatePoints(900, 20_000_000);
    const estimate = estimateMeanDuration(points, rank(inside, points));
    expect(Math.abs(estimate! - mean(inside)) / mean(inside)).toBeLessThan(0.1);
  });

  it('is undefined when nothing is inside', () => {
    const points = getDurationEstimatePoints(1000, 10_000);
    expect(estimateMeanDuration(points, rank([10, 20, 500_000], points))).toBeUndefined();
    expect(estimateMeanDuration(points, [])).toBeUndefined();
    expect(estimateMeanDuration([500], [100])).toBeUndefined();
  });

  it('reads a rank Elasticsearch could not tell as no share', () => {
    const points = getDurationEstimatePoints(1000, 10_000, 2);
    expect(estimateMeanDuration(points, [null, null, null])).toBeUndefined();
  });
});

describe('estimateSelectedMeanDuration', () => {
  const points = getDurationEstimatePoints(1000, 10_000);
  const rank = (durations: number[]) =>
    points.map(
      (point) => (100 * durations.filter((duration) => duration <= point).length) / durations.length
    );

  it('is the estimate of the ranks when they tell of durations inside', () => {
    const durations = [2000, 2000, 8000];
    expect(estimateSelectedMeanDuration(points, rank(durations))).toBe(
      estimateMeanDuration(points, rank(durations))
    );
  });

  it('is the lower bound for durations exactly on it, which the ranks tell no share for', () => {
    // All on the lower bound: inside `[from, to)`, outside `(from, to]`.
    expect(estimateSelectedMeanDuration(points, rank([1000, 1000, 1000]))).toBe(points[0]);
  });

  it('weighs the durations on the lower bound in beside the ones above it', () => {
    // One of 500 (outside), 99 of 1,000 (on the bound) and one of 8,000, in a group of 101.
    const durations = [500, ...Array(99).fill(1000), 8000];
    const mean = estimateSelectedMeanDuration(points, rank(durations), {
      selected: 100,
      total: 101,
    });
    expect(mean).toBeCloseTo(1070, -1);
    // The ranks alone would put it near the one duration above the bound.
    expect(estimateSelectedMeanDuration(points, rank(durations))).toBeGreaterThan(5000);
  });

  it('is the estimate of the ranks when none is on the lower bound', () => {
    const durations = [2000, 2000, 8000];
    expect(
      estimateSelectedMeanDuration(points, rank(durations), { selected: 3, total: 3 })
    ).toBeCloseTo(estimateMeanDuration(points, rank(durations)) as number, 6);
  });

  it('is the lower bound for durations all on it, with the population too', () => {
    expect(
      estimateSelectedMeanDuration(points, rank([1000, 1000, 1000]), { selected: 3, total: 3 })
    ).toBe(points[0]);
  });

  it('is undefined when Elasticsearch could not tell the ranks', () => {
    expect(
      estimateSelectedMeanDuration(
        points,
        points.map(() => null)
      )
    ).toBeUndefined();
    expect(estimateSelectedMeanDuration(points, [])).toBeUndefined();
  });
});

describe('estimateSelectedPercentile', () => {
  const points = getDurationEstimatePoints(1000, 10_000);
  const rank = (durations: number[]) =>
    points.map(
      (point) => (100 * durations.filter((duration) => duration <= point).length) / durations.length
    );

  it('is the duration under which the percentile of the ones inside falls', () => {
    const durations = [500, 2000, 2000, 2000, 8000, 20_000];
    // Inside: 2,000 three times and 8,000 once. Half of them are at or under 2,000.
    expect(estimateSelectedPercentile(points, rank(durations), 50)).toBeCloseTo(2000, -2);
    expect(estimateSelectedPercentile(points, rank(durations), 99)).toBeCloseTo(8000, -2);
  });

  it('reads a percentile between two points on the log scale', () => {
    // Evenly spread inside: the median is near the geometric middle of the range.
    const durations = Array.from({ length: 100 }, (_, index) => 1000 * 10 ** (index / 100));
    const median = estimateSelectedPercentile(points, rank(durations), 50) as number;
    expect(median).toBeGreaterThan(2800);
    expect(median).toBeLessThan(3600);
  });

  it('is undefined when no duration is inside, or a rank is unknown', () => {
    expect(estimateSelectedPercentile(points, rank([500, 20_000]), 95)).toBeUndefined();
    expect(
      estimateSelectedPercentile(points, [null, ...rank([2000]).slice(1)], 95)
    ).toBeUndefined();
    expect(estimateSelectedPercentile(points, [], 95)).toBeUndefined();
  });
});

describe('getSelectionHistogramAggregations', () => {
  it('counts the transactions inside the selection and ranks the estimate points', () => {
    const aggregations = getSelectionHistogramAggregations({
      field: 'transaction.duration.histogram',
      durationRange: { from: 1000, to: 10_000 },
      estimatePoints: [1000, 10_000],
      hdr: { hdr: { number_of_significant_value_digits: 2 } },
    });
    expect(aggregations.in_selection.range.ranges).toEqual([
      { key: 'selected', from: 1000, to: 10_000 },
      { key: 'all', from: 0 },
    ]);
    expect(aggregations.duration_ranks.percentile_ranks).toEqual({
      field: 'transaction.duration.histogram',
      values: [1000, 10_000],
      hdr: { number_of_significant_value_digits: 2 },
      keyed: false,
    });
  });
});
