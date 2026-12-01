/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { YDomainRange } from '@elastic/charts';

/** At least 0.20 pp wide, so 3 ticks formatted with two decimals never show duplicate labels. */
const MIN_RATE_DOMAIN_SPAN = 0.002;

/** Default upper bound (1.00%) when every plotted point is 0.00%. */
const ZERO_RATE_MAX = 0.01;

/** Computes a zoomed [0, 1] y-axis domain around `rates` so sub-percent shifts stay visible. */
export const getZoomedRateDomain = (rates: readonly number[]): YDomainRange | undefined => {
  if (rates.length === 0) {
    return undefined;
  }
  const minRate = Math.min(...rates);
  const maxRate = Math.max(...rates);
  if (minRate === 0 && maxRate === 0) {
    return { min: 0, max: ZERO_RATE_MAX };
  }
  if (minRate === 1 && maxRate === 1) {
    return { min: 1 - ZERO_RATE_MAX, max: 1 };
  }
  const span = maxRate - minRate;
  const padding = Math.max(span > 0 ? span * 0.1 : minRate * 0.1, MIN_RATE_DOMAIN_SPAN / 2);
  let min = Math.max(0, minRate - padding);
  let max = Math.min(1, maxRate + padding);
  if (max - min < MIN_RATE_DOMAIN_SPAN) {
    if (max < 1) {
      max = Math.min(1, min + MIN_RATE_DOMAIN_SPAN);
    }
    if (max - min < MIN_RATE_DOMAIN_SPAN) {
      min = Math.max(0, max - MIN_RATE_DOMAIN_SPAN);
    }
  }
  return { min, max };
};
