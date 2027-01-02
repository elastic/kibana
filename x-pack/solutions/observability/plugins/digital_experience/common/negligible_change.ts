/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * How a value's change is shown: as a share of the previous value for counts and rates, or in
 * percentage points for shares, so a crash-free rate going from 98% to 99% reads "+1 pp", not "+1%",
 * or as an absolute difference for scores, so an Apdex going from 0.84 to 0.80 reads "−0.04".
 */
export const CHANGE_UNITS = ['relative', 'percentagePoints', 'score'] as const;
export type ChangeUnit = (typeof CHANGE_UNITS)[number];

/** The largest relative change, change in percentage points and change in score that is still noise. */
export const NEGLIGIBLE_RELATIVE_CHANGE = 0.02;
export const NEGLIGIBLE_PERCENTAGE_POINTS = 0.5;
export const NEGLIGIBLE_SCORE_CHANGE = 0.01;

// Subtracting shares is inexact, e.g. 0.105 - 0.1 is 0.004999…, so a change right at a cutoff
// would count as noise: the cutoffs allow for that much error.
const FLOAT_TOLERANCE = 1e-9;

/** Whether `change` is smaller than `cutoff`, allowing for the error of subtracting shares. */
export const isBelow = (change: number, cutoff: number): boolean =>
  Math.abs(change) < cutoff - FLOAT_TOLERANCE;

/**
 * Whether the change from `previous` to `value` is too small to call better or worse. A shares
 * unit compares percentage points and a score unit the difference; any other the relative change,
 * where a rise from zero never is.
 */
export const isNegligibleChange = (value: number, previous: number, unit: ChangeUnit): boolean => {
  if (unit === 'score') {
    return isBelow(value - previous, NEGLIGIBLE_SCORE_CHANGE);
  }
  if (unit === 'percentagePoints') {
    return isBelow((value - previous) * 100, NEGLIGIBLE_PERCENTAGE_POINTS);
  }
  if (previous === 0) {
    return value === 0;
  }
  return isBelow((value - previous) / previous, NEGLIGIBLE_RELATIVE_CHANGE);
};
