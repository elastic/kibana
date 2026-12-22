/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { findMissingRange } from './backfill_series';
import { MINUTE_MS } from '../../../../common/time';

const START = Date.UTC(2026, 11, 14, 4, 0);
const END = START + 360 * MINUTE_MS;

/** A stored series with a count at each of `minutes`, in minutes from the window start. */
const createStored = (minutes: number[]) => ({
  series: 'series-1',
  counts: new Map(minutes.map((minute) => [START + minute * MINUTE_MS, 2])),
  levelChanges: [],
});
/** Minutes `[from, to)` from the window start. */
const minutesOf = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => from + index);

describe('findMissingRange', () => {
  it('returns the whole window of a series with no count', () => {
    expect(findMissingRange({ start: START, end: END })).toEqual({ from: START, to: END });
  });

  // Runs a rule missed for longer than its one-minute overlap leave a hole, counted once.
  it('returns the minutes from the first hole to the last before the newest count', () => {
    const minutes = [...minutesOf(0, 100), ...minutesOf(130, 200), ...minutesOf(240, 358)];

    expect(findMissingRange({ stored: createStored(minutes), start: START, end: END })).toEqual({
      from: START + 100 * MINUTE_MS,
      to: START + 240 * MINUTE_MS,
    });
  });

  // The minutes after the newest count are the rule's next run's to count.
  it('returns nothing for a series that only lacks the minutes after its newest count', () => {
    const stored = createStored(minutesOf(0, 355));

    expect(findMissingRange({ stored, start: START, end: END })).toBeUndefined();
  });
});
