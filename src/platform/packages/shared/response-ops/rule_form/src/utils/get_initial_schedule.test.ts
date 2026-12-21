/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { RuleTypeWithDescription } from '@kbn/alerts-ui-shared';
import { getInitialSchedule } from './get_initial_schedule';

const mockRuleType = {
  id: '.index-threshold',
  name: 'Index threshold',
} as RuleTypeWithDescription;

const mockRuleTypeWithDefault = {
  ...mockRuleType,
  defaultScheduleInterval: '30m',
} as RuleTypeWithDescription;

describe('getInitialSchedule', () => {
  it('returns the initial schedule when provided', () => {
    expect(
      getInitialSchedule({
        ruleType: mockRuleTypeWithDefault,
        minimumScheduleInterval: { value: '1m', enforce: true },
        initialSchedule: { interval: '5m' },
      })
    ).toEqual({ interval: '5m' });
  });

  it('uses the rule type default interval even when a minimum interval is configured', () => {
    expect(
      getInitialSchedule({
        ruleType: mockRuleTypeWithDefault,
        minimumScheduleInterval: { value: '1m', enforce: false },
      })
    ).toEqual({ interval: '30m' });
  });

  it('uses the minimum interval when the rule type default is lower than a non-enforced minimum', () => {
    expect(
      getInitialSchedule({
        ruleType: { ...mockRuleType, defaultScheduleInterval: '1m' },
        minimumScheduleInterval: { value: '5m', enforce: false },
      })
    ).toEqual({ interval: '5m' });
  });

  it('uses the minimum interval when the rule type default is lower than an enforced minimum', () => {
    expect(
      getInitialSchedule({
        ruleType: { ...mockRuleType, defaultScheduleInterval: '10s' },
        minimumScheduleInterval: { value: '1m', enforce: true },
      })
    ).toEqual({ interval: '1m' });
  });

  it('uses the minimum interval when it is higher than the default rule interval', () => {
    expect(
      getInitialSchedule({
        ruleType: mockRuleType,
        minimumScheduleInterval: { value: '5m', enforce: true },
      })
    ).toEqual({ interval: '5m' });
  });

  it('uses the default rule interval when the minimum interval is lower', () => {
    expect(
      getInitialSchedule({
        ruleType: mockRuleType,
        minimumScheduleInterval: { value: '10s', enforce: true },
      })
    ).toEqual({ interval: '1m' });
  });

  it('uses the default rule interval when nothing else is set', () => {
    expect(getInitialSchedule({ ruleType: mockRuleType })).toEqual({ interval: '1m' });
  });
});
