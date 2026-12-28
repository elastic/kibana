/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { Frequency } from '@kbn/rrule';
import { transformRuleScheduleResponse } from './v1';

describe('transformRuleScheduleResponse', () => {
  it('keeps interval schedules', () => {
    expect(transformRuleScheduleResponse({ interval: '1m' })).toEqual({ interval: '1m' });
  });

  it('transforms rrule schedules into expressions', () => {
    expect(
      transformRuleScheduleResponse({
        rrule: {
          freq: Frequency.MONTHLY,
          interval: 1,
          tzid: 'Europe/Rome',
          dtstart: '2026-11-17T08:00:00.000Z',
          bymonthday: [1],
          byhour: [9],
          byminute: [0],
        },
      })
    ).toEqual({
      rrule: {
        expression: 'FREQ=MONTHLY;BYMONTHDAY=1;BYHOUR=9;BYMINUTE=0',
        start: '2026-11-17T09:00:00',
        timezone: 'Europe/Rome',
      },
    });
  });
});
