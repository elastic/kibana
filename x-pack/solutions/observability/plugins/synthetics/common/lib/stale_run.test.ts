/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getCronRunDeadline, gracePeriodMs, isRunStale } from './stale_run';

describe('getCronRunDeadline', () => {
  const deadline = (cron: string, after: string, type = 'http', timezone = 'UTC') => {
    const ms = getCronRunDeadline({ cron, timezone }, Date.parse(after), gracePeriodMs(type));
    return ms === undefined ? undefined : new Date(ms).toISOString();
  };

  it.each([
    ['half the gap to the following run', '*/10 * * * *', 'http', '2026-12-16T09:15:00.000Z'],
    ['at least a minute', '* * * * *', 'http', '2026-12-16T09:02:00.000Z'],
    ['at least 5 minutes for a browser', '* * * * *', 'browser', '2026-12-16T09:06:00.000Z'],
    ['at most 30 minutes', '0 9 * * *', 'browser', '2026-12-17T09:30:00.000Z'],
  ])('allows %s', (_, cron, type, expected) => {
    expect(deadline(cron, '2026-12-16T09:00:05Z', type)).toBe(expected);
  });

  it('expects runs in the hour that repeats when clocks go back', () => {
    // New York clocks go back at 06:00 UTC on 7 November 2027.
    expect(deadline('*/15 * * * *', '2027-11-07T05:45:00Z', 'http', 'America/New_York')).toBe(
      '2027-11-07T06:07:30.000Z'
    );
  });

  it('is undefined for a schedule that cannot be read', () => {
    expect(deadline('nope', '2026-12-16T09:00:00Z')).toBeUndefined();
    expect(deadline('0 9 * * *', '2026-12-16T09:00:00Z', 'http', 'Nowhere')).toBeUndefined();
  });
});

describe('isRunStale', () => {
  it('uses two intervals with a 15 minute floor for interval monitors', () => {
    const run = '2026-12-16T09:00:00Z';
    expect(isRunStale(run, { schedule: '1' }, '2026-12-16T09:15:00Z')).toBe(false);
    expect(isRunStale(run, { schedule: '1' }, '2026-12-16T09:16:00Z')).toBe(true);
    expect(isRunStale(run, { schedule: 30 }, '2026-12-16T10:00:00Z')).toBe(false);
    expect(isRunStale(run, { schedule: 30 }, '2026-12-16T10:01:00Z')).toBe(true);
    expect(isRunStale(undefined, { schedule: 1 })).toBe(false);
  });

  it('is stale when a weekday monitor misses Monday, however long its weekend gap is', () => {
    const weekdays = { schedule: '4320', cron: '0 9 * * 1-5', timezone: 'UTC' };
    const friday = '2026-12-11T09:00:05Z';
    expect(isRunStale(friday, weekdays, '2026-12-14T09:29:00Z')).toBe(false);
    expect(isRunStale(friday, weekdays, '2026-12-14T09:31:00Z')).toBe(true);
  });

  it('is stale during business hours after 15 minutes, but not overnight', () => {
    const businessHours = { schedule: '905', cron: '*/5 9-17 * * *' };
    expect(isRunStale('2026-12-16T10:00:00Z', businessHours, '2026-12-16T10:15:00Z')).toBe(false);
    expect(isRunStale('2026-12-16T10:00:00Z', businessHours, '2026-12-16T10:16:00Z')).toBe(true);
    expect(isRunStale('2026-12-16T17:55:00Z', businessHours, '2026-12-17T08:59:00Z')).toBe(false);
  });

  it('falls back to the interval rule when the cron expression cannot be read', () => {
    const unreadable = { schedule: 30, cron: 'nope' };
    expect(isRunStale('2026-12-16T09:00:00Z', unreadable, '2026-12-16T09:45:00Z')).toBe(false);
    expect(isRunStale('2026-12-16T09:00:00Z', unreadable, '2026-12-16T10:01:00Z')).toBe(true);
  });
});
