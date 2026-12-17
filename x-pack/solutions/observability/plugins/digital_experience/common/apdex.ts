/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const DEFAULT_APDEX_THRESHOLD_MS = 3000;
export const MIN_APDEX_THRESHOLD_MS = 100;
export const MAX_APDEX_THRESHOLD_MS = 60000;

/** A page load is tolerating up to this many times the threshold, and frustrated beyond it. */
export const APDEX_TOLERATING_FACTOR = 4;

/** Added to the bounds of Elasticsearch `range` aggregations, whose upper bound is exclusive, so "≤" holds. */
export const APDEX_BOUNDARY_EPSILON_MS = 0.001;

export interface ApdexCounts {
  satisfied: number;
  tolerating: number;
  frustrated: number;
}

export interface ApdexThreshold {
  thresholdMs: number;
  isDefault: boolean;
}

/** The threshold of an application that saved none. */
export const DEFAULT_APDEX_THRESHOLD: ApdexThreshold = {
  thresholdMs: DEFAULT_APDEX_THRESHOLD_MS,
  isDefault: true,
};

export interface ApplicationApdex extends ApdexThreshold {
  score: number | null;
  /** The timed page loads the score is over. */
  samples: number;
}

/** The timed page loads of the counts. */
export const apdexSamples = ({ satisfied, tolerating, frustrated }: ApdexCounts): number =>
  satisfied + tolerating + frustrated;

/** (satisfied + tolerating / 2) / timed page loads, or `null` without any timed page load. */
export const apdexScore = (counts: ApdexCounts): number | null => {
  const total = apdexSamples(counts);
  return total > 0 ? (counts.satisfied + counts.tolerating / 2) / total : null;
};

/**
 * Below this many timed page loads a score is shown without its rating: at 30 its 95% interval is
 * up to about ±0.18, wider than a rating band.
 */
export const APDEX_MIN_RATED_SAMPLES = 30;

/** The lowest score rated good. */
export const APDEX_GOOD_MIN = 0.85;

/** The lowest score rated fair; anything below is poor. */
export const APDEX_FAIR_MIN = 0.7;

export type ApdexRating = 'good' | 'fair' | 'poor';

/** Rates a score: good from 0.85, fair from 0.70, poor below. */
export const apdexRating = (score: number): ApdexRating => {
  if (score >= APDEX_GOOD_MIN) {
    return 'good';
  }
  return score >= APDEX_FAIR_MIN ? 'fair' : 'poor';
};

export const isValidApdexThresholdMs = (value: number): boolean =>
  Number.isInteger(value) && value >= MIN_APDEX_THRESHOLD_MS && value <= MAX_APDEX_THRESHOLD_MS;

/** The threshold in seconds to the millisecond it is stored at, e.g. "3 s", "2.5 s" or "2.549 s". */
export const formatApdexThreshold = (thresholdMs: number): string =>
  `${Number((thresholdMs / 1000).toFixed(3))} s`;
