/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TurnScoreCombine } from '@kbn/evals-common';

/** How turn values become the example score: a combine rule, or `sum` for the `summed` scope. */
export type TurnValueCombine = TurnScoreCombine | 'sum';

const isScore = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * Combines the values of graded turns into one example score.
 *
 * `mean` and `min` skip turns without a score and return `null` when no turn has one. `sum`
 * returns `null` when any turn is missing its value, because a partial sum would read as a
 * cheaper or faster conversation than the one that ran.
 */
export const combineTurnValues = (
  values: Array<number | null | undefined>,
  method: TurnValueCombine
): number | null => {
  if (method === 'sum') {
    if (values.length === 0 || !values.every(isScore)) {
      return null;
    }
    return values.reduce((total, value) => total + value, 0);
  }

  const scores = values.filter(isScore);
  if (scores.length === 0) {
    return null;
  }
  if (method === 'min') {
    return Math.min(...scores);
  }
  return scores.reduce((total, value) => total + value, 0) / scores.length;
};
