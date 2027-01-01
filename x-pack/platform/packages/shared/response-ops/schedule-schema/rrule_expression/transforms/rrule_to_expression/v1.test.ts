/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Frequency } from '@kbn/rrule';
import { transformRruleToRruleExpression } from './v1';

describe('transformRruleToRruleExpression', () => {
  it('returns the expression, the start in the rule timezone and the timezone', () => {
    expect(
      transformRruleToRruleExpression({
        freq: Frequency.WEEKLY,
        interval: 2,
        tzid: 'Europe/Rome',
        dtstart: '2026-11-17T08:00:00.000Z',
        byweekday: ['MO', 'WE'],
        byhour: [9],
        byminute: [0, 30],
      })
    ).toEqual({
      expression: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;BYHOUR=9;BYMINUTE=0,30',
      start: '2026-11-17T09:00:00',
      timezone: 'Europe/Rome',
    });
  });

  it('leaves out INTERVAL when it is 1', () => {
    expect(
      transformRruleToRruleExpression({
        freq: Frequency.DAILY,
        interval: 1,
        tzid: 'UTC',
        dtstart: '2026-11-17T09:00:00.000Z',
        byhour: [8],
        byminute: [0],
      })
    ).toEqual({
      expression: 'FREQ=DAILY;BYHOUR=8;BYMINUTE=0',
      start: '2026-11-17T09:00:00',
      timezone: 'UTC',
    });
  });

  it('leaves out the start when the rule has no dtstart', () => {
    expect(
      transformRruleToRruleExpression({
        freq: Frequency.MONTHLY,
        interval: 1,
        tzid: 'America/New_York',
        bymonthday: [1, 15],
        byhour: [12],
      })
    ).toEqual({
      expression: 'FREQ=MONTHLY;BYMONTHDAY=1,15;BYHOUR=12',
      timezone: 'America/New_York',
    });
  });

  it('keeps the ordinal weekdays', () => {
    expect(
      transformRruleToRruleExpression({
        freq: Frequency.MONTHLY,
        interval: 1,
        tzid: 'UTC',
        byweekday: ['+1MO', '-1FR'],
      }).expression
    ).toBe('FREQ=MONTHLY;BYDAY=+1MO,-1FR');
  });

  it('leaves out empty lists', () => {
    expect(
      transformRruleToRruleExpression({
        freq: Frequency.DAILY,
        interval: 1,
        tzid: 'UTC',
        byweekday: [],
        byhour: [],
        byminute: [],
      }).expression
    ).toBe('FREQ=DAILY');
  });
});
