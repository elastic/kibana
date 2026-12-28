/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Frequency, RRule } from '@kbn/rrule';
import type { Rrule } from '@kbn/response-ops-scheduling-types';
import { getRruleFrequency } from './get_rrule_frequency';

const MINUTES_PER_DAY = 24 * 60;
const MINUTES_PER_WEEK = 7 * MINUTES_PER_DAY;
const MINUTES_PER_MONTH = (365.25 / 12) * MINUTES_PER_DAY;

const mockRrule = (rrule: Partial<Rrule> & Pick<Rrule, 'freq'>) =>
  ({ interval: 1, tzid: 'UTC', ...rrule }) as Rrule;

const mockRrules: Array<[string, Rrule, number]> = [
  ['hourly', mockRrule({ freq: Frequency.HOURLY }), 1 / 60],
  ['every 2 hours', mockRrule({ freq: Frequency.HOURLY, interval: 2 }), 1 / 120],
  ['hourly at minutes 0 and 30', mockRrule({ freq: Frequency.HOURLY, byminute: [0, 30] }), 2 / 60],
  ['daily', mockRrule({ freq: Frequency.DAILY }), 1 / MINUTES_PER_DAY],
  [
    'daily at 9:00 and 10:00, at minutes 0 and 30',
    mockRrule({ freq: Frequency.DAILY, byhour: [9, 10], byminute: [0, 30] }),
    4 / MINUTES_PER_DAY,
  ],
  [
    'daily at minutes 0 and 30 of every hour',
    mockRrule({ freq: Frequency.DAILY, byminute: [0, 30] }),
    48 / MINUTES_PER_DAY,
  ],
  [
    'daily on weekdays',
    mockRrule({ freq: Frequency.DAILY, byweekday: ['MO', 'TU', 'WE', 'TH', 'FR'] }),
    5 / MINUTES_PER_WEEK,
  ],
  ['every 3 days', mockRrule({ freq: Frequency.DAILY, interval: 3 }), 1 / (3 * MINUTES_PER_DAY)],
  ['weekly', mockRrule({ freq: Frequency.WEEKLY }), 1 / MINUTES_PER_WEEK],
  [
    'weekly on monday and friday at 9:00',
    mockRrule({ freq: Frequency.WEEKLY, byweekday: ['MO', 'FR'], byhour: [9] }),
    2 / MINUTES_PER_WEEK,
  ],
  [
    'weekly on monday at minute 15 of every hour',
    mockRrule({ freq: Frequency.WEEKLY, byweekday: ['MO'], byminute: [15] }),
    24 / MINUTES_PER_WEEK,
  ],
  ['monthly', mockRrule({ freq: Frequency.MONTHLY }), 1 / MINUTES_PER_MONTH],
  [
    'monthly on the 1st and 15th',
    mockRrule({ freq: Frequency.MONTHLY, bymonthday: [1, 15] }),
    2 / MINUTES_PER_MONTH,
  ],
  [
    'monthly on the 31st, which 5 months skip',
    mockRrule({ freq: Frequency.MONTHLY, bymonthday: [31] }),
    7 / 12 / MINUTES_PER_MONTH,
  ],
  [
    'monthly on the 29th and 30th, which February skips',
    mockRrule({ freq: Frequency.MONTHLY, bymonthday: [29, 30] }),
    (11.25 + 11) / 12 / MINUTES_PER_MONTH,
  ],
  [
    'every 12 months on the 31st, which may only visit months with 31 days',
    mockRrule({ freq: Frequency.MONTHLY, interval: 12, bymonthday: [31] }),
    1 / (12 * MINUTES_PER_MONTH),
  ],
  [
    'monthly on the first monday',
    mockRrule({ freq: Frequency.MONTHLY, byweekday: ['+1MO'] }),
    1 / MINUTES_PER_MONTH,
  ],
  [
    'monthly on every monday',
    mockRrule({ freq: Frequency.MONTHLY, byweekday: ['MO'] }),
    1 / MINUTES_PER_WEEK,
  ],
  [
    'monthly on the 5th and every monday',
    mockRrule({ freq: Frequency.MONTHLY, bymonthday: [5], byweekday: ['MO'] }),
    1 / MINUTES_PER_WEEK,
  ],
  [
    'monthly on the 5th and the first and last monday',
    mockRrule({ freq: Frequency.MONTHLY, bymonthday: [5], byweekday: ['+1MO', '-1MO'] }),
    2 / MINUTES_PER_MONTH,
  ],
  [
    'every 2 months',
    mockRrule({ freq: Frequency.MONTHLY, interval: 2 }),
    1 / (2 * MINUTES_PER_MONTH),
  ],
];

describe('getRruleFrequency', () => {
  it.each(mockRrules)('counts %s', (_, rrule, expected) => {
    expect(getRruleFrequency(rrule)).toBeCloseTo(expected, 10);
  });

  it('counts an interval of 0 as 1', () => {
    expect(getRruleFrequency(mockRrule({ freq: Frequency.HOURLY, interval: 0 }))).toBeCloseTo(
      1 / 60,
      10
    );
  });

  // Task Manager schedules rrule tasks with @kbn/rrule, so the count must match its occurrences
  describe('matches the @kbn/rrule occurrences', () => {
    const start = new Date('2026-01-01T00:00:00.000Z');
    const end = new Date('2027-01-01T00:00:00.000Z');
    const windowMinutes = (end.getTime() - start.getTime()) / 60_000;

    it.each(mockRrules)('%s', (_, rrule) => {
      const occurrences = new RRule({
        ...rrule,
        dtstart: start,
        byweekday: rrule.byweekday as ConstructorParameters<typeof RRule>[0]['byweekday'],
      }).between(start, end);

      // Over a year, the average only differs from the real count by the partial periods
      const tolerance = 0.05 * occurrences.length + 2;
      expect(
        Math.abs(getRruleFrequency(rrule) * windowMinutes - occurrences.length)
      ).toBeLessThanOrEqual(tolerance);
    });
  });
});
