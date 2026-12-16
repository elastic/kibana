/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { KNOWN_FAILURES_SETTINGS } from './constants';
import { measureStoredSeries } from './series_statistics';
import type { StoredSeries } from './stored_series';
import { MINUTE_MS } from '../../../../common/time';

const EVERY = KNOWN_FAILURES_SETTINGS.rule_every_minutes;
/** Minute 0 of the replay, two hours after the series' first count. */
const ZERO = Date.UTC(2026, 11, 16, 12, 0);

/** A series with 2 matches in every minute from two hours before `ZERO` up to `newestMinute`. */
const createStored = (newestMinute: number): StoredSeries => {
  const minutes = Array.from({ length: newestMinute + 121 }, (_, index) => index - 120);
  return {
    series: 'series-1',
    counts: new Map(minutes.map((minute) => [ZERO + minute * MINUTE_MS, 2])),
    levelChanges: [],
  };
};

const judgedMinutes = ({
  newestMinute,
  windowFrom,
}: {
  newestMinute: number;
  windowFrom: number;
}) =>
  (
    measureStoredSeries({
      stored: createStored(newestMinute),
      windowFrom: ZERO + windowFrom * MINUTE_MS,
    })?.minutes ?? []
  ).map(({ minute }) => (minute - ZERO) / MINUTE_MS);

describe('measureStoredSeries', () => {
  it('judges every minute when the rule stores its counts before one tick reads and after the previous one', () => {
    // The tick of window 44..49 reads before the rule run of minute 50 stored its counts, so the
    // series ends at minute 44; the next tick reads after the rule run of minute 55 stored them.
    const previous = judgedMinutes({ newestMinute: 44, windowFrom: 44 });
    const next = judgedMinutes({ newestMinute: 54, windowFrom: 44 + EVERY });

    const judged = new Set([...previous, ...next]);
    const missed = Array.from(
      { length: 54 - previous[0] + 1 },
      (_, index) => previous[0] + index
    ).filter((minute) => !judged.has(minute));
    expect(missed).toEqual([]);
  });
});
