/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Frequency } from '@kbn/rrule';
import type { Rrule } from '@kbn/response-ops-scheduling-types';
import { adHocRunStatus } from '../../../common/constants';
import { calculateRruleSchedule } from './calculate_rrule_schedule';
import { MAX_SCHEDULE_ENTRIES } from './calculate_schedule';

const mockDailyAt9: Rrule = {
  freq: Frequency.DAILY,
  interval: 1,
  tzid: 'UTC',
  byhour: [9],
  byminute: [0],
};

const toRuns = (runs: Array<[string, string]>) =>
  runs.map(([runAt, interval]) => ({ status: adHocRunStatus.PENDING, runAt, interval }));

describe('calculateRruleSchedule', () => {
  test('splits the range at each occurrence, with a shorter first and last run', () => {
    const { schedule, truncated } = calculateRruleSchedule({
      rrule: mockDailyAt9,
      ranges: [{ start: '2026-11-16T15:00:00.000Z', end: '2026-11-19T15:00:00.000Z' }],
    });

    expect(truncated).toBe(false);
    expect(schedule).toEqual(
      toRuns([
        ['2026-11-17T09:00:00.000Z', '18h'],
        ['2026-11-18T09:00:00.000Z', '1d'],
        ['2026-11-19T09:00:00.000Z', '1d'],
        ['2026-11-19T15:00:00.000Z', '6h'],
      ])
    );
  });

  test('does not add a run at the start or a short run at the end when they are occurrences', () => {
    const { schedule } = calculateRruleSchedule({
      rrule: mockDailyAt9,
      ranges: [{ start: '2026-11-16T09:00:00.000Z', end: '2026-11-18T09:00:00.000Z' }],
    });

    expect(schedule).toEqual(
      toRuns([
        ['2026-11-17T09:00:00.000Z', '1d'],
        ['2026-11-18T09:00:00.000Z', '1d'],
      ])
    );
  });

  test('adds a single run when there are no occurrences in the range', () => {
    const { schedule } = calculateRruleSchedule({
      rrule: mockDailyAt9,
      ranges: [{ start: '2026-11-16T10:00:00.000Z', end: '2026-11-16T10:30:00.000Z' }],
    });

    expect(schedule).toEqual(toRuns([['2026-11-16T10:30:00.000Z', '30m']]));
  });

  test('keeps the occurrences in step with a dtstart that is after the range', () => {
    const { schedule } = calculateRruleSchedule({
      // Every 2 days, so the occurrences fall on even days of the month
      rrule: { ...mockDailyAt9, interval: 2, dtstart: '2026-12-20T09:00:00.000Z' },
      ranges: [{ start: '2026-12-01T00:00:00.000Z', end: '2026-12-06T00:00:00.000Z' }],
    });

    expect(schedule).toEqual(
      toRuns([
        ['2026-12-02T09:00:00.000Z', '33h'],
        ['2026-12-04T09:00:00.000Z', '2d'],
        ['2026-12-06T00:00:00.000Z', '39h'],
      ])
    );
  });

  test('prefers the rrule dtstart over the fallback one', () => {
    const { schedule } = calculateRruleSchedule({
      rrule: { ...mockDailyAt9, interval: 2, dtstart: '2026-12-20T09:00:00.000Z' },
      fallbackDtstart: '2026-12-21T09:00:00.000Z',
      ranges: [{ start: '2026-12-01T00:00:00.000Z', end: '2026-12-03T00:00:00.000Z' }],
    });

    expect(schedule[0].runAt).toBe('2026-12-02T09:00:00.000Z');
  });

  test('uses the fallback dtstart when the rrule has none', () => {
    const { schedule } = calculateRruleSchedule({
      rrule: { freq: Frequency.HOURLY, interval: 1, tzid: 'UTC' },
      fallbackDtstart: '2026-12-20T10:30:00.000Z',
      ranges: [{ start: '2026-12-01T00:00:00.000Z', end: '2026-12-01T02:00:00.000Z' }],
    });

    expect(schedule).toEqual(
      toRuns([
        ['2026-12-01T00:30:00.000Z', '30m'],
        ['2026-12-01T01:30:00.000Z', '1h'],
        ['2026-12-01T02:00:00.000Z', '30m'],
      ])
    );
  });

  test('follows the rrule timezone across a DST change', () => {
    // Europe/Rome goes from UTC+2 to UTC+1 on 2026-10-25
    const { schedule } = calculateRruleSchedule({
      rrule: { ...mockDailyAt9, tzid: 'Europe/Rome' },
      ranges: [{ start: '2026-10-24T00:00:00.000Z', end: '2026-10-26T12:00:00.000Z' }],
    });

    expect(schedule).toEqual(
      toRuns([
        ['2026-10-24T07:00:00.000Z', '7h'],
        ['2026-10-25T08:00:00.000Z', '25h'],
        ['2026-10-26T08:00:00.000Z', '1d'],
        ['2026-10-26T12:00:00.000Z', '4h'],
      ])
    );
  });

  test('computes the occurrences like Task Manager does', () => {
    // Without byhour, Task Manager runs this every hour at minute 0
    const { schedule } = calculateRruleSchedule({
      rrule: { freq: Frequency.DAILY, interval: 1, tzid: 'UTC', byminute: [0] },
      ranges: [{ start: '2026-11-16T00:30:00.000Z', end: '2026-11-16T03:00:00.000Z' }],
    });

    expect(schedule).toEqual(
      toRuns([
        ['2026-11-16T01:00:00.000Z', '30m'],
        ['2026-11-16T02:00:00.000Z', '1h'],
        ['2026-11-16T03:00:00.000Z', '1h'],
      ])
    );
  });

  test('handles a dtstart long before the range', () => {
    const { schedule } = calculateRruleSchedule({
      rrule: { ...mockDailyAt9, interval: 2, dtstart: '2020-01-01T09:00:00.000Z' },
      ranges: [{ start: '2026-12-01T00:00:00.000Z', end: '2026-12-03T00:00:00.000Z' }],
    });

    // 2026-12-01 is 2526 days after the dtstart, an even number
    expect(schedule).toEqual(
      toRuns([
        ['2026-12-01T09:00:00.000Z', '9h'],
        ['2026-12-03T00:00:00.000Z', '39h'],
      ])
    );
  });

  test('handles multiple ranges', () => {
    const { schedule } = calculateRruleSchedule({
      rrule: mockDailyAt9,
      ranges: [
        { start: '2026-11-16T00:00:00.000Z', end: '2026-11-16T12:00:00.000Z' },
        { start: '2026-11-20T00:00:00.000Z', end: '2026-11-20T09:00:00.000Z' },
      ],
    });

    expect(schedule).toEqual(
      toRuns([
        ['2026-11-16T09:00:00.000Z', '9h'],
        ['2026-11-16T12:00:00.000Z', '3h'],
        ['2026-11-20T09:00:00.000Z', '9h'],
      ])
    );
  });

  test('truncates the schedule to the max number of entries', () => {
    const { schedule, truncated } = calculateRruleSchedule({
      rrule: { freq: Frequency.HOURLY, interval: 1, tzid: 'UTC' },
      ranges: [{ start: '2025-01-01T00:00:00.000Z', end: '2026-12-01T00:00:00.000Z' }],
    });

    expect(truncated).toBe(true);
    expect(schedule).toHaveLength(MAX_SCHEDULE_ENTRIES);
  });
});
