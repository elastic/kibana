/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { Rule } from '../../types';
import { formatRuleRrule, getRuleRrule } from './get_rule_rrule';

describe('getRuleRrule', () => {
  it('returns undefined for interval schedules', () => {
    expect(getRuleRrule({ interval: '1m' })).toBeUndefined();
  });

  it('returns the rrule of rrule schedules', () => {
    const rrule = { expression: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0', timezone: 'UTC' };
    // The rule type only has the interval schedule
    const schedule = { rrule } as unknown as Rule['schedule'];
    expect(getRuleRrule(schedule)).toEqual(rrule);
  });
});

describe('formatRuleRrule', () => {
  it('adds the timezone to the expression', () => {
    expect(
      formatRuleRrule({ expression: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0', timezone: 'Europe/Rome' })
    ).toBe('FREQ=DAILY;BYHOUR=9;BYMINUTE=0 (Europe/Rome)');
  });
});
