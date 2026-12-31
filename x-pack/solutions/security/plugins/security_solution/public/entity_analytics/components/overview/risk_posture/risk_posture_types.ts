/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const POSTURE_LEVELS = ['Critical', 'High', 'Moderate', 'Low'] as const;
export type PostureLevel = (typeof POSTURE_LEVELS)[number];

export type LevelCounts = Record<PostureLevel, number>;

export interface PostureSeriesPoint {
  /** Whole hours before now. */
  hoursBack: number;
  /** Null when no entity had a risk doc then: a gap in the history, not a count of 0. */
  counts: LevelCounts | null;
  /** The entities that had any risk level then, whichever the level. */
  scored: number;
}

export interface PosturePoint {
  /** Epoch ms. */
  x: number;
  /** Null for a gap in the history. */
  counts: LevelCounts | null;
  /** The entities that had any risk level then, whichever the level. */
  scored: number;
}
