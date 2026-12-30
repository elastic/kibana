/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** A count out of a total: the sessions, or the people, that did something. */
export interface CountOfTotal {
  count: number;
  total: number;
}

/** The z of a two-sided test at 95%: a change beyond it is unlikely to be chance. */
const SIGNIFICANT_Z = 1.96;

/**
 * Whether a share of `count` of `total` changed from `baseline` by more than chance, by a
 * two-proportion z-test at 95%. A side of fewer than `minTotal` is too small to tell: not
 * significant.
 */
export const isSignificantProportionChange = (
  { count, total }: CountOfTotal,
  { count: countBefore, total: totalBefore }: CountOfTotal,
  minTotal: number
): boolean => {
  if (total < minTotal || totalBefore < minTotal) {
    return false;
  }
  const pooled = (count + countBefore) / (total + totalBefore);
  const error = Math.sqrt(pooled * (1 - pooled) * (1 / total + 1 / totalBefore));
  return error > 0 && Math.abs(count / total - countBefore / totalBefore) / error >= SIGNIFICANT_Z;
};
