/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { Frequency } from '@kbn/rrule';
import type { Rrule } from '@kbn/response-ops-scheduling-types';
import { validateRruleSchedule } from './validate_rrule_schedule';

const mockDaily: Rrule = {
  freq: Frequency.DAILY,
  interval: 1,
  tzid: 'UTC',
  byhour: [9],
  byminute: [0],
};

describe('validateRruleSchedule', () => {
  it.each<[string, Rrule]>([
    ['a daily rrule', mockDaily],
    [
      'a weekly rrule',
      { freq: Frequency.WEEKLY, interval: 2, tzid: 'UTC', byweekday: ['MO', 'FR'] },
    ],
    [
      'a monthly rrule with ordinal weekdays',
      { freq: Frequency.MONTHLY, interval: 1, tzid: 'UTC', byweekday: ['+1MO', '-1FR'] },
    ],
    [
      'a monthly rrule with month days',
      { freq: Frequency.MONTHLY, interval: 1, tzid: 'UTC', bymonthday: [1, 15], byhour: [0] },
    ],
    [
      'an hourly rrule with minutes only',
      { freq: Frequency.HOURLY, interval: 1, tzid: 'UTC', byminute: [30] },
    ],
  ])('accepts %s', (_, rrule) => {
    expect(validateRruleSchedule({ rrule })).toBeUndefined();
  });

  it.each<[string, Rrule, string]>([
    [
      'an interval out of range',
      { ...mockDaily, interval: 2_147_483_648 },
      'rRule interval must be at most 2147483647',
    ],
    [
      'duplicate hours',
      { ...mockDaily, byhour: [9, 9] },
      'rRule byhour cannot have duplicate values',
    ],
    [
      'duplicate weekdays',
      { freq: Frequency.WEEKLY, interval: 1, tzid: 'UTC', byweekday: ['MO', 'MO'] },
      'rRule byweekday cannot have duplicate values',
    ],
    [
      'minutes without hours',
      { freq: Frequency.DAILY, interval: 1, tzid: 'UTC', byminute: [30] },
      'rRule byminute requires byhour',
    ],
    [
      'plain and ordinal weekdays together',
      { freq: Frequency.MONTHLY, interval: 1, tzid: 'UTC', byweekday: ['MO', '-1FR'] },
      'rRule byweekday cannot mix plain and ordinal weekdays',
    ],
    [
      'month days and weekdays together',
      {
        freq: Frequency.MONTHLY,
        interval: 1,
        tzid: 'UTC',
        bymonthday: [1, 2, 3, 4, 5, 6, 7],
        byweekday: ['MO'],
      },
      'rRule bymonthday and byweekday cannot be used together',
    ],
  ])('rejects %s', (_, rrule, error) => {
    expect(validateRruleSchedule({ rrule })).toBe(error);
  });
});
