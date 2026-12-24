/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

interface SpikeInputPoint {
  /** Epoch ms. */
  x: number;
  /** Critical + High entities. Null for a gap in the history. */
  value: number | null;
}

export interface RiskSpike {
  /** Index, in the input points, of the low the peak rose from: where the climb started. */
  startIndex: number;
  /** Index, in the input points, of the peak, where the marker sits. */
  endIndex: number;
  /** Epoch ms of the low: the start of the period the spike covers. */
  startTime: number;
  /** Epoch ms of the peak: the end of the period the spike covers. */
  endTime: number;
  /** Critical + High entities at the low, before the rise. */
  countBefore: number;
  /** Critical + High entities at the peak. */
  countAfter: number;
  /**
   * True when the peak has been seen to fall back, so it is a spike. False when there is not yet
   * enough data after it to tell (it is the newest point, or too few points or a gap follow it),
   * so it may turn out to be a new level.
   */
  isSettled: boolean;
}

/** The smallest rise from the low before a peak to the peak, in entities. */
const MIN_RISE = 3;
/**
 * A spike is a peak relative to how many entities there are, not only a peak. The same increase
 * means different things: going from 5 to 8 is a lot, going from 2,000 to 2,003 is not. So the
 * rise must also be at least this share of the low it started from.
 */
const MIN_RELATIVE_RISE = 0.1;
/** How many points before a peak are searched for the low it rose from. */
const RISE_LOOKBACK = 3;
/** How many points after a peak are checked for a fall back. */
const FALL_BACK_WINDOW = 2;
const MAX_SPIKES = 3;
/** Fewer points than this have no usual level to rise from. */
const MIN_VALUES = 4;

type Outcome = 'fellBack' | 'stayedHigh' | 'undecided';

/** What happened after a peak, from the few points that follow it. */
const getOutcome = (
  values: ReadonlyArray<number | null>,
  endIndex: number,
  before: number,
  after: number
): Outcome => {
  if (endIndex === values.length - 1) return 'undecided';
  const fallBackTo = before + (after - before) / 2;
  let seen = 0;
  for (let i = endIndex + 1; i < values.length && seen < FALL_BACK_WINDOW; i++) {
    const value = values[i];
    // A gap hides what came next: do not guess.
    if (value === null) return 'undecided';
    if (value <= fallBackTo) return 'fellBack';
    seen++;
  }
  return seen < FALL_BACK_WINDOW ? 'undecided' : 'stayedHigh';
};

/**
 * Finds the sharp, short-lived peaks in a series: a peak that rose by several entities from the
 * lowest of the few points before it, and falls back within a few points. A rise that stays high
 * is a new level, not a spike, and is left out. Points must be in time order.
 */
export const detectRiskSpikes = (points: readonly SpikeInputPoint[]): RiskSpike[] => {
  const values = points.map(({ value }) => value);
  if (values.filter((value) => value !== null).length < MIN_VALUES) return [];

  const events: RiskSpike[] = [];
  values.forEach((peak, index) => {
    const previous = values[index - 1];
    const next = values[index + 1];
    if (peak === null || previous === null || previous === undefined || peak <= previous) return;
    // The first point of a plateau is its peak; a point still climbing is not.
    if (next !== null && next !== undefined && next > peak) return;

    // The low the peak rose from: the lowest of the points just before it, up to a gap.
    let startIndex = index - 1;
    for (let back = 2; back <= RISE_LOOKBACK; back++) {
      const value = values[index - back];
      if (value === null || value === undefined) break;
      if (value < (values[startIndex] ?? Infinity)) startIndex = index - back;
    }
    const before = values[startIndex] ?? 0;
    const rise = peak - before;
    if (rise < MIN_RISE || rise < MIN_RELATIVE_RISE * Math.max(before, 1)) return;

    // A rise that stays high is dropped here, before the cap, so it never uses up a place.
    const outcome = getOutcome(values, index, before, peak);
    if (outcome === 'stayedHigh') return;

    events.push({
      startIndex,
      endIndex: index,
      startTime: points[startIndex].x,
      endTime: points[index].x,
      countBefore: before,
      countAfter: peak,
      isSettled: outcome === 'fellBack',
    });
  });

  return (
    events
      // Biggest rise first, the newest on a tie.
      .sort(
        (a, b) =>
          b.countAfter - b.countBefore - (a.countAfter - a.countBefore) || b.endIndex - a.endIndex
      )
      .slice(0, MAX_SPIKES)
      .sort((a, b) => a.endIndex - b.endIndex)
  );
};
