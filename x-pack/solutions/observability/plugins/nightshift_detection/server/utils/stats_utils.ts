/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** Scales a median absolute deviation to a standard deviation for normally distributed values. */
export const MAD_SCALE = 1.4826;

/** The middle count, or the mean of the two middle ones, as Elasticsearch's `MEDIAN` gives it. */
export const medianOf = (counts: readonly number[]): number => {
  const sorted = [...counts].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

/**
 * The noise a count series has on its own: the mean plus `noiseK` standard deviations of
 * Poisson-like noise, widened by the series' dispersion (variance over mean, at least 1 and at most
 * `maxDispersion`, so one burst cannot hide every later one). A series with a mean of 0 has a
 * dispersion of 1.
 */
export const getCountFloor = ({
  mean,
  variance,
  noiseK,
  maxDispersion,
}: {
  mean: number;
  variance: number;
  noiseK: number;
  maxDispersion: number;
}): { floor: number; dispersion: number } => {
  const dispersion = mean > 0 ? Math.min(maxDispersion, Math.max(1, variance / mean)) : 1;
  return { floor: mean + noiseK * Math.sqrt(dispersion * mean + 1), dispersion };
};

/**
 * The value a reading must exceed to be above normal: the median plus `madK` deviations, and at
 * least `minDelta` more so a flat series with a MAD of 0 does not flag a change nobody would
 * notice, and never under `countFloor` when the series is a count.
 */
export const getBandThreshold = ({
  median,
  mad,
  madK,
  minDelta,
  countFloor = -Infinity,
}: {
  median: number;
  mad: number;
  madK: number;
  minDelta: number;
  countFloor?: number;
}): number => Math.max(median + Math.max(madK * MAD_SCALE * mad, minDelta), countFloor);
