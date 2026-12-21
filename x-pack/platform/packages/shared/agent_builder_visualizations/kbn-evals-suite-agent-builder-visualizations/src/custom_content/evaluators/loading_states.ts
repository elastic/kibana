/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CUSTOM_CONTENT_LIQUID_OPTIONS } from '@kbn/custom-content-common';
import { createSafeLiquidEngine } from '@kbn/liquid-engine';
import { skippedResult } from '../../evaluator_utils';
import { getQueries } from '../custom_content_output';
import type { CustomContentEvaluator } from '../types';
import { readColumnReferencesByQuery } from './template_column_references';

export const CUSTOM_CONTENT_LOADING_STATES_EVALUATOR_NAME = 'Custom Content Loading States';

const liquid = createSafeLiquidEngine(CUSTOM_CONTENT_LIQUID_OPTIONS);

/** The positions of the queries whose `queries[n].loading` the template reads. */
const readLoadingFlags = (template: string): Set<number> => {
  try {
    const { globals } = liquid.analyzeSync(liquid.parse(template), { partials: false });
    return new Set(
      (globals.queries ?? [])
        .filter(({ segments: [, , field] }) => field === 'loading')
        .map(({ segments: [, position] }) => Number(position))
        .filter(Number.isInteger)
    );
  } catch {
    return new Set();
  }
};

/**
 * Every query after the first that a template reads has a loading state, so the panel can show the
 * first query while the others are still being fetched.
 */
export const createLoadingStatesEvaluator = (): CustomContentEvaluator => ({
  name: CUSTOM_CONTENT_LOADING_STATES_EVALUATOR_NAME,
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output }) => {
    const queries = getQueries(output.after);
    const { template } = output.after ?? {};
    if (queries.length < 2 || !template) {
      return skippedResult(
        'The panel has fewer than two queries, so nothing loads after the first.'
      );
    }

    const read = [...readColumnReferencesByQuery(template).keys()].filter(
      (position) => position > 0
    );
    if (read.length === 0) {
      return skippedResult('The template reads only the first query.');
    }

    const flags = readLoadingFlags(template);
    const missing = read.filter((position) => !flags.has(position));
    return missing.length === 0
      ? {
          score: 1,
          label: 'all-gated',
          explanation: 'Every later query the template reads has a loading state.',
        }
      : {
          score: (read.length - missing.length) / read.length,
          label: 'no-loading-state',
          explanation: `The template reads ${missing
            .map((position) => `queries[${position}]`)
            .join(', ')} without checking its .loading, so the panel waits for ${
            missing.length === 1 ? 'that query' : 'those queries'
          } before it shows anything.`,
          metadata: { missing, read },
        };
  },
});
