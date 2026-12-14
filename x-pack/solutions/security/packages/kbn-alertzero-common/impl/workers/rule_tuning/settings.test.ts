/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RULE_TUNING_DEFAULT_EXTRAS } from './settings';
import { RuleTuningWorkerExtras } from './settings.gen';

describe('Rule Tuning extras', () => {
  it('closes the Detection-owned Rule Tuning extras', () => {
    expect(RuleTuningWorkerExtras.safeParse({}).success).toBe(false);
    expect(
      RuleTuningWorkerExtras.safeParse({ ...RULE_TUNING_DEFAULT_EXTRAS, extra: 1 }).success
    ).toBe(false);
    expect(RuleTuningWorkerExtras.safeParse(RULE_TUNING_DEFAULT_EXTRAS).success).toBe(true);
  });

  it.each(['analysisWindowDays', 'fpCountThreshold', 'fpRateThresholdPct'] as const)(
    'rejects Rule Tuning extras missing %s',
    (missing) => {
      const incomplete: Record<string, number> = { ...RULE_TUNING_DEFAULT_EXTRAS };
      delete incomplete[missing];

      expect(RuleTuningWorkerExtras.safeParse(incomplete).success).toBe(false);
    }
  );

  // Each field: a non-integer, one below its floor, one above its ceiling.
  it.each([
    ['analysisWindowDays', [7.5, 0, 31]],
    ['fpCountThreshold', [1.5, 1, 101]],
    ['fpRateThresholdPct', [50.5, -1, 101]],
  ] as const)('rejects out-of-range %s', (field, values) => {
    for (const value of values) {
      expect(
        RuleTuningWorkerExtras.safeParse({ ...RULE_TUNING_DEFAULT_EXTRAS, [field]: value }).success
      ).toBe(false);
    }
  });

  it.each([
    [2, 100],
    [100, 0],
  ])('accepts fpCountThreshold %s and fpRateThresholdPct %s at the bounds', (count, rate) => {
    expect(
      RuleTuningWorkerExtras.safeParse({
        ...RULE_TUNING_DEFAULT_EXTRAS,
        fpCountThreshold: count,
        fpRateThresholdPct: rate,
      }).success
    ).toBe(true);
  });
});
