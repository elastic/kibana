/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { ruleScheduleResponseSchema } from './v1';

describe('ruleScheduleResponseSchema', () => {
  it('accepts an interval schedule', () => {
    expect(ruleScheduleResponseSchema.validate({ interval: '5m' })).toEqual({ interval: '5m' });
  });

  it('accepts an rrule schedule', () => {
    const rrule = {
      expression: 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=0',
      start: '2026-01-05T09:00:00',
      timezone: 'Europe/Rome',
    };
    expect(ruleScheduleResponseSchema.validate({ rrule })).toEqual({ rrule });
  });

  it('accepts an rrule schedule without a start', () => {
    const rrule = { expression: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0', timezone: 'UTC' };
    expect(ruleScheduleResponseSchema.validate({ rrule })).toEqual({ rrule });
  });
});
