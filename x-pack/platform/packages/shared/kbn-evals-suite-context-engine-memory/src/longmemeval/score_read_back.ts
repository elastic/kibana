/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PersistedScoreLike } from './run_checks';

const SCORE_READ_BACK_ATTEMPTS = 12;
const SCORE_READ_BACK_INTERVAL_MS = 5_000;

/**
 * Score export only logs a warning when it fails, so the scores are read back from the score store
 * until `isComplete` says they are all there, or the attempts run out. Returns the last read.
 */
export const readBackScores = async ({
  read,
  isComplete,
  attempts = SCORE_READ_BACK_ATTEMPTS,
  intervalMs = SCORE_READ_BACK_INTERVAL_MS,
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
}: {
  read: () => Promise<PersistedScoreLike[]>;
  isComplete: (scores: PersistedScoreLike[]) => boolean;
  attempts?: number;
  intervalMs?: number;
  sleep?: (ms: number) => Promise<unknown>;
}): Promise<PersistedScoreLike[]> => {
  let scores: PersistedScoreLike[] = [];
  for (let attempt = 1; attempt <= attempts; attempt++) {
    scores = await read();
    if (isComplete(scores)) {
      return scores;
    }
    if (attempt < attempts) {
      await sleep(intervalMs);
    }
  }
  return scores;
};
