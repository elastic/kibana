/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { APDEX_TOLERATING_FACTOR } from './apdex';
import { CORE_WEB_VITAL_THRESHOLDS } from './core_web_vitals';

export const EXPERIENCE_RATINGS = ['good', 'tolerating', 'frustrated'] as const;

export type ExperienceRating = (typeof EXPERIENCE_RATINGS)[number];

/** A mobile session whose average cold start is above this is at least tolerating. */
export const MOBILE_TOLERATING_COLD_START_MS = 5000;

export interface WebRatingInputs {
  jsErrorCount: number;
  rageClickCount: number;
  deadClickCount: number;
  failedRequestCount: number;
  loadTimeP75Ms: number | null;
  lcp: number | null;
  inp: number | null;
  cls: number | null;
}

// Vitals are stored as floats, so the limits are compared as floats, as `getVitalRating` does.
const isAbove = (value: number | null, limit: number): boolean =>
  value !== null && value > Math.fround(limit);

/** The web session rating with the application's Apdex threshold, `null` fields never matching. */
export const webExperienceRating = (
  {
    jsErrorCount,
    rageClickCount,
    deadClickCount,
    failedRequestCount,
    loadTimeP75Ms,
    lcp,
    inp,
    cls,
  }: WebRatingInputs,
  thresholdMs: number
): ExperienceRating => {
  const { lcp: lcpLimits, inp: inpLimits, cls: clsLimits } = CORE_WEB_VITAL_THRESHOLDS;

  const isFrustrated =
    jsErrorCount >= 1 ||
    rageClickCount >= 1 ||
    deadClickCount >= 1 ||
    (loadTimeP75Ms !== null && loadTimeP75Ms > thresholdMs * APDEX_TOLERATING_FACTOR) ||
    isAbove(lcp, lcpLimits.needsImprovement) ||
    isAbove(inp, inpLimits.needsImprovement) ||
    isAbove(cls, clsLimits.needsImprovement);
  if (isFrustrated) {
    return 'frustrated';
  }

  const isTolerating =
    (loadTimeP75Ms !== null && loadTimeP75Ms > thresholdMs) ||
    isAbove(lcp, lcpLimits.good) ||
    isAbove(inp, inpLimits.good) ||
    isAbove(cls, clsLimits.good) ||
    failedRequestCount >= 1;
  return isTolerating ? 'tolerating' : 'good';
};

export interface MobileRatingInputs {
  nativeCrashCount: number;
  perceivedAnrCount: number;
  hangCount: number;
  exceptionCount: number;
  failedRequestCount: number;
  /** The session's average cold start, `null` without one. */
  coldStartAvgMs: number | null;
}

/**
 * The mobile session rating: frustrated on a crash, a perceived ANR or a hang; tolerating on an
 * exception that is no crash, a failed request or an average cold start above
 * `MOBILE_TOLERATING_COLD_START_MS`; good otherwise. The Overview counts its frustrated and
 * tolerating sessions with the same rule in ES|QL (`MOBILE_FRUSTRATED_CONDITION`), and the sessions
 * list filters with it as a query (`mobileExperienceQuery`): change them together.
 */
export const mobileExperienceRating = ({
  nativeCrashCount,
  perceivedAnrCount,
  hangCount,
  exceptionCount,
  failedRequestCount,
  coldStartAvgMs,
}: MobileRatingInputs): ExperienceRating => {
  if (nativeCrashCount > 0 || perceivedAnrCount > 0 || hangCount > 0) {
    return 'frustrated';
  }
  const isTolerating =
    exceptionCount > nativeCrashCount ||
    failedRequestCount > 0 ||
    (coldStartAvgMs !== null && coldStartAvgMs > MOBILE_TOLERATING_COLD_START_MS);
  return isTolerating ? 'tolerating' : 'good';
};
