/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  formatMaxAge,
  getBoostInputBounds,
  getHighestAcceptableMaxBoost,
  parseMaxAge,
  validateMaxAge,
  validateMaxBoost,
  validateMinBoost,
} from './profile_validation';
import type { BoostLimits } from './profile_validation';

const LIMITS: BoostLimits = { minBoost: 1, maxBoost: 19, integersOnly: true };
const ELASTICSEARCH_LIMITS: BoostLimits = { minBoost: 0, maxBoost: 5000 };

describe('validateMinBoost', () => {
  it.each([1, 7, 19])('accepts %p', (minBoost) => {
    expect(validateMinBoost(minBoost, LIMITS)).toBeUndefined();
  });

  it('accepts 0 when the limits allow it', () => {
    expect(validateMinBoost(0, ELASTICSEARCH_LIMITS)).toBeUndefined();
  });

  it.each([1.5, 18.99])('rejects %p, which is not a whole number', (minBoost) => {
    expect(validateMinBoost(minBoost, LIMITS)).toEqual({
      code: 'notWholeNumber',
      message: 'Enter a whole number.',
    });
  });

  it('accepts a fractional boost when the limits do not require a whole number', () => {
    expect(validateMinBoost(1.5, { ...LIMITS, integersOnly: false })).toBeUndefined();
  });

  it('requires a min boost', () => {
    expect(validateMinBoost(undefined, LIMITS)).toEqual({
      code: 'required',
      message: 'Enter a minimum boost.',
    });
  });

  it.each([0.99, 19.01, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects %p outside the limits',
    (minBoost) => {
      expect(validateMinBoost(minBoost, LIMITS)).toEqual({
        code: 'outOfRange',
        message: 'Enter a value from 1 to 19.',
      });
    }
  );

  it('asks for the single allowed value when the limits are fixed', () => {
    expect(validateMinBoost(2, { minBoost: 1, maxBoost: 1 })).toEqual({
      code: 'outOfRange',
      message: 'Boost must be 1.',
    });
  });

  it('formats the limits in the message', () => {
    expect(validateMinBoost(6000, ELASTICSEARCH_LIMITS)?.message).toBe(
      'Enter a value from 0 to 5,000.'
    );
  });
});

describe('validateMaxBoost', () => {
  it.each([
    [1, 1],
    [19, 1],
    [5, 5],
  ])('accepts %p with a min boost of %p', (maxBoost, minBoost) => {
    expect(validateMaxBoost(maxBoost, minBoost, LIMITS)).toBeUndefined();
  });

  it('requires a max boost', () => {
    expect(validateMaxBoost(undefined, 1, LIMITS)).toEqual({
      code: 'required',
      message: 'Enter a maximum boost.',
    });
  });

  it.each([0.5, 20, Number.NaN])('rejects %p outside the limits', (maxBoost) => {
    expect(validateMaxBoost(maxBoost, 1, LIMITS)).toEqual({
      code: 'outOfRange',
      message: 'Enter a value from 1 to 19.',
    });
  });

  it.each([1.5, 18.99])('rejects %p, which is not a whole number', (maxBoost) => {
    expect(validateMaxBoost(maxBoost, 1, LIMITS)).toEqual({
      code: 'notWholeNumber',
      message: 'Enter a whole number.',
    });
  });

  it('accepts a fractional max boost when the limits do not require a whole number', () => {
    expect(validateMaxBoost(8.5, 1.5, { ...LIMITS, integersOnly: false })).toBeUndefined();
  });

  it('rejects a max boost of 0, which Elasticsearch never accepts', () => {
    expect(validateMaxBoost(0, 0, ELASTICSEARCH_LIMITS)).toEqual({
      code: 'notPositive',
      message: 'Maximum boost must be greater than 0.',
    });
  });

  it('rejects a max boost below the min boost', () => {
    expect(validateMaxBoost(2, 3, LIMITS)).toEqual({
      code: 'belowMin',
      message: 'Maximum boost must be at least the minimum boost.',
    });
  });

  it.each([undefined, 0, 2.5, 25])(
    'waits for a valid min boost to compare with, given %p',
    (minBoost) => {
      expect(validateMaxBoost(2, minBoost, LIMITS)).toBeUndefined();
    }
  );

  it('keeps the max boost within the ratio to the min boost', () => {
    const limits = { ...LIMITS, maxRatio: 4 };

    expect(validateMaxBoost(8, 2, limits)).toBeUndefined();
    expect(validateMaxBoost(9, 2, limits)).toEqual({
      code: 'aboveRatio',
      message: 'Maximum boost must be at most 4 times the minimum boost.',
    });
  });

  it('has no ratio limit when the ratio is 0', () => {
    expect(validateMaxBoost(19, 1, { ...LIMITS, maxRatio: 0 })).toBeUndefined();
  });
});

describe('getHighestAcceptableMaxBoost', () => {
  const limits = { ...LIMITS, maxRatio: 4 };

  it('caps the max boost at the ratio times the min boost', () => {
    expect(getHighestAcceptableMaxBoost(2, limits)).toBe(8);
  });

  it('keeps the cap within the limits', () => {
    expect(getHighestAcceptableMaxBoost(5, limits)).toBe(19);
  });

  it.each([undefined, 0, 1.5, 25])(
    'ignores the ratio until the min boost is valid, given %p',
    (minBoost) => {
      expect(getHighestAcceptableMaxBoost(minBoost, limits)).toBe(19);
    }
  );

  it('has no ratio limit when the ratio is 0', () => {
    expect(getHighestAcceptableMaxBoost(1, { ...LIMITS, maxRatio: 0 })).toBe(19);
  });
});

describe('getBoostInputBounds', () => {
  it('steps by 1 between the whole numbers inside integer limits', () => {
    expect(getBoostInputBounds(true, 1, 19)).toEqual({
      min: 1,
      max: 19,
      step: 1,
    });
  });

  it('ceils the minimum and floors the maximum when the limits are fractional', () => {
    expect(getBoostInputBounds(true, 1.5, 19.8)).toEqual({
      min: 2,
      max: 19,
      step: 1,
    });
  });

  it.each([false, undefined])(
    'keeps the raw bounds and no step when integersOnly is %p',
    (integersOnly) => {
      expect(getBoostInputBounds(integersOnly ?? false, 1.5, 19.8)).toEqual({
        min: 1.5,
        max: 19.8,
      });
    }
  );

  it('falls back to the raw bounds when no whole number fits', () => {
    expect(getBoostInputBounds(true, 1.2, 1.8)).toEqual({ min: 1.2, max: 1.8 });
  });
});

describe('validateMinBoost against a max boost the user cannot change', () => {
  const limits: BoostLimits = { minBoost: 1, maxBoost: 20, maxRatio: 4 };

  it('rejects a min boost above it', () => {
    expect(validateMinBoost(12, limits, 10)?.code).toBe('aboveMax');
  });

  it('rejects a min boost the max boost is more than the ratio above', () => {
    expect(validateMinBoost(2, limits, 10)?.code).toBe('belowRatio');
  });

  it('accepts a min boost within both', () => {
    expect(validateMinBoost(3, limits, 10)).toBeUndefined();
  });
});

describe('validateMaxAge against a standard max age the user cannot change', () => {
  it('rejects a recent max age above it', () => {
    expect(
      validateMaxAge({ value: 4, unit: 'd' }, undefined, {
        value: 3,
        unit: 'd',
      })?.code
    ).toBe('aboveStandard');
  });

  it('accepts a recent max age up to it', () => {
    expect(
      validateMaxAge({ value: 72, unit: 'h' }, undefined, {
        value: 3,
        unit: 'd',
      })
    ).toBeUndefined();
  });
});

describe('validateMaxAge', () => {
  it.each([
    { value: 0, unit: 'h' },
    { value: 12, unit: 'h' },
    { value: 3650, unit: 'd' },
    { value: 87_600, unit: 'h' },
  ] as const)('accepts %p', (maxAge) => {
    expect(validateMaxAge(maxAge)).toBeUndefined();
  });

  it('requires an age', () => {
    expect(validateMaxAge(undefined)).toEqual({
      code: 'required',
      message: 'Enter an age.',
    });
  });

  it.each([
    { value: -1, unit: 'd' },
    { value: 1.5, unit: 'd' },
    { value: 3651, unit: 'd' },
  ] as const)('rejects %p, with the limit in days', (maxAge) => {
    expect(validateMaxAge(maxAge)).toEqual({
      code: 'outOfRange',
      message: 'Enter a whole number from 0 up to 3,650 days.',
    });
  });

  it.each([
    { value: 1.5, unit: 'h' },
    { value: 87_601, unit: 'h' },
    { value: Number.NaN, unit: 'h' },
  ] as const)('rejects %p, with the limit in hours', (maxAge) => {
    expect(validateMaxAge(maxAge)).toEqual({
      code: 'outOfRange',
      message: 'Enter a whole number from 0 up to 87,600 hours.',
    });
  });

  it('compares a standard max age with the recent one across units', () => {
    expect(validateMaxAge({ value: 24, unit: 'h' }, { value: 1, unit: 'd' })).toBeUndefined();
    expect(validateMaxAge({ value: 23, unit: 'h' }, { value: 1, unit: 'd' })).toEqual({
      code: 'belowRecent',
      message: "Must be at least the recent phase's age.",
    });
  });

  it('ignores an invalid recent max age', () => {
    expect(validateMaxAge({ value: 1, unit: 'd' }, { value: 1.5, unit: 'd' })).toBeUndefined();
  });
});

describe('parseMaxAge', () => {
  it.each([
    ['12h', { value: 12, unit: 'h' }],
    ['7d', { value: 7, unit: 'd' }],
    ['0', { value: 0, unit: 'd' }],
    ['0ms', { value: 0, unit: 'd' }],
  ])('reads %p', (maxAge, expected) => {
    expect(parseMaxAge(maxAge)).toEqual(expected);
  });

  it.each(['90m', '1w', 'abc', ''])('rejects %p', (maxAge) => {
    expect(parseMaxAge(maxAge)).toBeUndefined();
  });
});

describe('formatMaxAge', () => {
  it('writes the max age as Elasticsearch takes it', () => {
    expect(formatMaxAge({ value: 12, unit: 'h' })).toBe('12h');
  });
});
