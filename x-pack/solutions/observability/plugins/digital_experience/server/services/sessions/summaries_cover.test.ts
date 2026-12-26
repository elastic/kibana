/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SESSIONS_LOOKBACK_DAYS } from '../../../common/sessions';
import {
  crossingEdgesCondition,
  summariesCover,
  summariesCoverPeriod,
  withinEdgeShare,
} from './summaries_cover';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 10, 20, 12);

/** Summaries that stop at `until`, lagging past `lagThresholdMs` (five minutes by default). */
const reach = (
  until: number,
  lagThresholdMs = 5 * MINUTE,
  // The slack a range as long as the lookback, resolved a moment earlier, is given.
  from = NOW - SESSIONS_LOOKBACK_DAYS * DAY - MINUTE
) => ({ until, lagThresholdMs, from, summarizedFrom: null });
const SUMMARIZED = reach(NOW - 2 * MINUTE);
const upToNow = (length: number) => [NOW - length, NOW] as const;

describe('summariesCoverPeriod', () => {
  it('covers a range of 6 hours or longer that the summaries reach the end of', () => {
    expect(summariesCoverPeriod(NOW - DAY, NOW - DAY + 6 * HOUR, SUMMARIZED)).toBe(true);
    expect(summariesCoverPeriod(NOW - 3 * DAY, NOW - DAY, SUMMARIZED)).toBe(true);
  });

  it('does not cover a range shorter than 6 hours, even one the summaries reach the end of', () => {
    // The sessions crossing its edges would hold too much of it, and the search would only delay
    // the events'.
    expect(summariesCoverPeriod(NOW - 3 * HOUR, NOW - HOUR, SUMMARIZED)).toBe(false);
    expect(summariesCoverPeriod(NOW - DAY, NOW - DAY + 6 * HOUR - MINUTE, SUMMARIZED)).toBe(false);
  });

  it('covers a range up to now only while the summaries lag less than 1% of it', () => {
    // 1% of 8 hours 20 minutes is the five minutes of the lag threshold, of a day 14.4 minutes.
    expect(summariesCoverPeriod(...upToNow(500 * MINUTE), SUMMARIZED)).toBe(true);
    expect(summariesCoverPeriod(...upToNow(499 * MINUTE), SUMMARIZED)).toBe(false);
    expect(summariesCoverPeriod(...upToNow(DAY), SUMMARIZED)).toBe(true);
    expect(summariesCoverPeriod(...upToNow(DAY), reach(NOW - 20 * MINUTE))).toBe(false);
    expect(summariesCoverPeriod(...upToNow(7 * DAY), reach(NOW - 20 * MINUTE))).toBe(true);
  });

  it('does not cover a range up to now whose 1% is shorter than the lag threshold', () => {
    // A 10-minute schedule lags past 31 minutes: 1% of 3 days is 43.2 minutes, of 2 days 28.8.
    const slow = (until: number) => reach(until, 31 * MINUTE);
    expect(summariesCoverPeriod(...upToNow(2 * DAY), slow(NOW - 2 * MINUTE))).toBe(false);
    expect(summariesCoverPeriod(...upToNow(3 * DAY), slow(NOW - 2 * MINUTE))).toBe(true);
  });

  it('covers a range that starts within the 30 days the summaries are kept', () => {
    expect(summariesCoverPeriod(...upToNow(30 * DAY), SUMMARIZED)).toBe(true);
    expect(summariesCoverPeriod(...upToNow(31 * DAY), SUMMARIZED)).toBe(false);
  });

  // Retention below the lookback drops the older weeks, which readers take from the events.
  it('covers only what a shorter retention period keeps', () => {
    const kept = reach(NOW - 2 * MINUTE, 5 * MINUTE, NOW - 7 * DAY);

    expect(summariesCoverPeriod(...upToNow(7 * DAY), kept)).toBe(true);
    expect(summariesCoverPeriod(...upToNow(8 * DAY), kept)).toBe(false);
    // Without it the same range reads the summaries, which no longer hold all of it.
    expect(summariesCoverPeriod(...upToNow(8 * DAY), SUMMARIZED)).toBe(true);
  });

  it('does not cover anything without summaries', () => {
    expect(summariesCoverPeriod(...upToNow(DAY), null)).toBe(false);
  });
});

describe('summariesCover', () => {
  it('covers a range whose previous period starts within the 30 days the summaries are kept', () => {
    // The previous period of the last 15 days starts 30 days ago.
    expect(summariesCover(...upToNow(15 * DAY), SUMMARIZED)).toBe(true);
    expect(summariesCover(...upToNow(16 * DAY), SUMMARIZED)).toBe(false);
  });

  it('does not cover what one period alone would not', () => {
    expect(summariesCover(...upToNow(499 * MINUTE), SUMMARIZED)).toBe(false);
    expect(summariesCover(...upToNow(DAY), null)).toBe(false);
  });
});

describe('crossingEdgesCondition', () => {
  it('matches the sessions that started before the range or end after it', () => {
    expect(crossingEdgesCondition(DAY, 2 * DAY)).toBe(
      'start_time < TO_DATETIME("1970-01-02T00:00:00.000Z") OR end_time > TO_DATETIME("1970-01-03T00:00:00.000Z")'
    );
  });
});

describe('withinEdgeShare', () => {
  it('holds while the crossing sessions hold at most 2% of every count', () => {
    expect(withinEdgeShare([{ total: 1000, crossing: 20 }])).toBe(true);
    expect(withinEdgeShare([{ total: 1000, crossing: 21 }])).toBe(false);
    expect(
      withinEdgeShare([
        { total: 1000, crossing: 5 },
        { total: 200, crossing: 5 },
      ])
    ).toBe(false);
  });

  it('leaves out a count under 50, which one session moves by more than 2%', () => {
    expect(withinEdgeShare([{ total: 49, crossing: 10 }])).toBe(true);
    expect(withinEdgeShare([{ total: 50, crossing: 2 }])).toBe(false);
  });

  it('leaves out a count by what was recorded, not by what it is extrapolated to', () => {
    // 6 sessions sampled at 0.1 count 60, and one crossing session is 10 of them
    expect(withinEdgeShare([{ total: 60, crossing: 10, recorded: 6 }])).toBe(true);
    expect(withinEdgeShare([{ total: 600, crossing: 100, recorded: 60 }])).toBe(false);
    // the share is still bound on the extrapolated counts
    expect(withinEdgeShare([{ total: 600, crossing: 12, recorded: 60 }])).toBe(true);
    expect(withinEdgeShare([{ total: 600, crossing: 13, recorded: 60 }])).toBe(false);
  });

  it('holds without any count', () => {
    expect(withinEdgeShare([])).toBe(true);
  });
});
