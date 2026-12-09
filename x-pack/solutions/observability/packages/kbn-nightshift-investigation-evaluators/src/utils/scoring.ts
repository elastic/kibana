/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const MIN_SCORE = 1;
const MAX_SCORE = 5;

export const clampFivePointScore = (raw: number): number => {
  if (!Number.isFinite(raw)) return MIN_SCORE;
  return Math.max(MIN_SCORE, Math.min(MAX_SCORE, Math.round(raw)));
};

export const normalizeFivePointScore = (raw: number): number =>
  (clampFivePointScore(raw) - MIN_SCORE) / (MAX_SCORE - MIN_SCORE);

/** Clamp an already-normalized [0, 1] judge score, tolerating out-of-range model output. */
export const clampUnitScore = (raw: number): number => {
  if (!Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(1, raw));
};
