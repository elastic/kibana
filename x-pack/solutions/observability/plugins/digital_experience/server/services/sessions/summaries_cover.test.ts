/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { summariesCover, summariesCoverPeriod } from './summaries_cover';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 10, 20, 12);

/** Summaries that stop at `until`, lagging past `lagThresholdMs` (five minutes by default). */
const reach = (until: number, lagThresholdMs = 5 * MINUTE) => ({ until, lagThresholdMs });
const SUMMARIZED = reach(NOW - 2 * MINUTE);
const upToNow = (length: number) => [NOW - length, NOW] as const;

describe('summariesCoverPeriod', () => {
  it('covers a range of a day or longer that the summaries reach the end of', () => {
    expect(summariesCoverPeriod(NOW - 3 * DAY, NOW - 2 * DAY, SUMMARIZED, NOW)).toBe(true);
    expect(summariesCoverPeriod(NOW - 3 * DAY, NOW - DAY, SUMMARIZED, NOW)).toBe(true);
  });

  it('does not cover a range shorter than a day, even one the summaries reach the end of', () => {
    // A session counts with all its events, which a short range doesn't hide.
    expect(summariesCoverPeriod(NOW - 3 * HOUR, NOW - HOUR, SUMMARIZED, NOW)).toBe(false);
    expect(summariesCoverPeriod(NOW - 2 * DAY, NOW - DAY - MINUTE, SUMMARIZED, NOW)).toBe(false);
    expect(summariesCoverPeriod(...upToNow(DAY - MINUTE), SUMMARIZED, NOW)).toBe(false);
  });

  it('covers a range up to now only while the summaries lag less than 1% of it', () => {
    // 1% of a day is 14.4 minutes.
    expect(summariesCoverPeriod(...upToNow(DAY), SUMMARIZED, NOW)).toBe(true);
    expect(summariesCoverPeriod(...upToNow(DAY), reach(NOW - 20 * MINUTE), NOW)).toBe(false);
    expect(summariesCoverPeriod(...upToNow(7 * DAY), reach(NOW - 20 * MINUTE), NOW)).toBe(true);
  });

  it('does not cover a range up to now whose 1% is shorter than the lag threshold', () => {
    // A 10-minute schedule lags past 31 minutes: 1% of 3 days is 43.2 minutes, of 2 days 28.8.
    const slow = (until: number) => reach(until, 31 * MINUTE);
    expect(summariesCoverPeriod(...upToNow(2 * DAY), slow(NOW - 2 * MINUTE), NOW)).toBe(false);
    expect(summariesCoverPeriod(...upToNow(3 * DAY), slow(NOW - 2 * MINUTE), NOW)).toBe(true);
  });

  it('covers a range that starts within the 30 days the summaries are kept', () => {
    expect(summariesCoverPeriod(...upToNow(30 * DAY), SUMMARIZED, NOW)).toBe(true);
    expect(summariesCoverPeriod(...upToNow(31 * DAY), SUMMARIZED, NOW)).toBe(false);
  });

  it('does not cover anything without summaries', () => {
    expect(summariesCoverPeriod(...upToNow(DAY), null, NOW)).toBe(false);
  });
});

describe('summariesCover', () => {
  it('covers a range whose previous period starts within the 30 days the summaries are kept', () => {
    // The previous period of the last 15 days starts 30 days ago.
    expect(summariesCover(...upToNow(15 * DAY), SUMMARIZED, NOW)).toBe(true);
    expect(summariesCover(...upToNow(16 * DAY), SUMMARIZED, NOW)).toBe(false);
  });

  it('does not cover what one period alone would not', () => {
    expect(summariesCover(...upToNow(DAY - MINUTE), SUMMARIZED, NOW)).toBe(false);
    expect(summariesCover(...upToNow(DAY), null, NOW)).toBe(false);
  });
});
