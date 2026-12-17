/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ApdexThreshold } from './apdex';
import type { ExperienceRating } from './experience_rating';

/** The sessions of each experience rating. */
export type ExperienceCounts = Record<ExperienceRating, number>;

export const NO_EXPERIENCE_COUNTS: ExperienceCounts = { good: 0, tolerating: 0, frustrated: 0 };

/** The rated sessions of the counts. */
export const experienceSessions = ({ good, tolerating, frustrated }: ExperienceCounts): number =>
  good + tolerating + frustrated;

/** The Session Apdex: (good + tolerating / 2) / rated sessions, or `null` without a session. */
export const experienceScore = (counts: ExperienceCounts): number | null => {
  const total = experienceSessions(counts);
  return total > 0 ? (counts.good + counts.tolerating / 2) / total : null;
};

/** The ratings of `sessions` of which `frustrated` and `tolerating` are; the rest are good. */
export const experienceCountsOf = (
  sessions: number,
  frustrated: number,
  tolerating: number
): ExperienceCounts => ({
  good: Math.max(0, sessions - frustrated - tolerating),
  tolerating,
  frustrated,
});

/** Below this many sessions a Session Apdex is shown without its rating, as `APDEX_MIN_RATED_SAMPLES`. */
export const EXPERIENCE_SCORE_MIN_RATED_SESSIONS = 30;

/** An application's Session Apdex, with the Apdex threshold T its web sessions are rated with. */
export interface ApplicationExperience extends ApdexThreshold {
  score: number | null;
  /** The estimated sessions of each rating, weighted by `1 / session.sampling_rate`. */
  counts: ExperienceCounts;
  /** The recorded sessions the score is over, which the minimum-sample floor counts. */
  samples: number;
}
