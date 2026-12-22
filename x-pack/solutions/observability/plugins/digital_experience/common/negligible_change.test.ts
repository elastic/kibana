/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CHANGE_UNITS, isNegligibleChange } from './negligible_change';

describe('isNegligibleChange', () => {
  it('has a score unit', () => {
    expect(CHANGE_UNITS).toContain('score');
  });

  it.each([
    ['a rise under 0.01', 0.845, 0.84, true],
    ['a fall under 0.01', 0.835, 0.84, true],
    ['no change', 0.84, 0.84, true],
    ['a rise of 0.01', 0.85, 0.84, false],
    ['a fall of 0.04', 0.8, 0.84, false],
    ['a rise from zero', 0.05, 0, false],
  ])('calls %s of a score', (_, value, previous, isNegligible) => {
    expect(isNegligibleChange(value, previous, 'score')).toBe(isNegligible);
  });

  it('compares scores by their difference, not as a share of the previous one', () => {
    // 0.5 to 0.505 is 1% of the previous score, and 0.005 as a difference: noise either way, but
    // 0.05 to 0.058 is 16% relative and only 0.008 absolute.
    expect(isNegligibleChange(0.058, 0.05, 'score')).toBe(true);
    expect(isNegligibleChange(0.058, 0.05, 'relative')).toBe(false);
  });

  it('keeps the other units as they were', () => {
    expect(isNegligibleChange(1015, 1000, 'relative')).toBe(true);
    expect(isNegligibleChange(0.424, 0.42, 'percentagePoints')).toBe(true);
    expect(isNegligibleChange(0.425, 0.42, 'percentagePoints')).toBe(false);
  });
});
