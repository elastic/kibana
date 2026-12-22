/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getCachedQueryColumns } from '@kbn/esql-language';
import type { QueryStep } from '@kbn/esql-utils';

/** The columns that a step adds to, and removes from, those of the step before it. */
export interface StepColumnChanges {
  added: string[];
  removed: string[];
}

/**
 * Compares the columns after a step with those before it, without sending a request. It is undefined
 * for the first step, and when the columns are not known.
 */
export const getStepColumnChanges = async (
  steps: readonly QueryStep[],
  index: number
): Promise<StepColumnChanges | undefined> => {
  const step = steps[index];
  const previousStep = steps[index - 1];
  if (!step || !previousStep) {
    return undefined;
  }
  const [before, after] = await Promise.all([
    getCachedQueryColumns(previousStep.query),
    getCachedQueryColumns(step.query),
  ]);
  if (!before || !after) {
    return undefined;
  }
  const namesBefore = new Set(before);
  const namesAfter = new Set(after);
  return {
    added: after.filter((name) => !namesBefore.has(name)),
    removed: before.filter((name) => !namesAfter.has(name)),
  };
};
