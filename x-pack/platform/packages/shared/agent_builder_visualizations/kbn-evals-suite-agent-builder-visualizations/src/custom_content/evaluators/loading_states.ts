/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CUSTOM_CONTENT_LIQUID_OPTIONS } from '@kbn/custom-content-common';
import { hasLoadingStates } from '@kbn/custom-content-renderer';
import { createSafeLiquidEngine } from '@kbn/liquid-engine';
import { skippedResult } from '../../evaluator_utils';
import { getQueries } from '../custom_content_output';
import type { CustomContentEvaluator } from '../types';
import { readColumnReferencesByQuery } from './template_column_references';

export const CUSTOM_CONTENT_LOADING_STATES_EVALUATOR_NAME = 'Custom Content Loading States';

const liquid = createSafeLiquidEngine(CUSTOM_CONTENT_LIQUID_OPTIONS);

/** The positions of the queries whose `queries[n].loading` the template reads, and whether it reads one by a computed index. */
const readQueryAccesses = (template: string) => {
  try {
    const { globals } = liquid.analyzeSync(liquid.parse(template), { partials: false });
    const positions = (globals.queries ?? []).map(({ segments: [, position, field] }) => ({
      position: Number(position),
      field,
    }));
    return {
      loading: new Set(
        positions
          .filter(({ position, field }) => field === 'loading' && Number.isInteger(position))
          .map(({ position }) => position)
      ),
      hasComputedIndex: positions.some(({ position }) => !Number.isInteger(position)),
    };
  } catch {
    return { loading: new Set<number>(), hasComputedIndex: false };
  }
};

/**
 * Whether the renderer shows the first query while the others are still being fetched: every query
 * after the first that the template reads has a loading state. The verdict is the renderer's own.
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
    const { loading, hasComputedIndex } = readQueryAccesses(template);
    if (read.length === 0 && !hasComputedIndex) {
      return skippedResult('The template reads only the first query.');
    }

    if (await hasLoadingStates(template)) {
      return {
        score: 1,
        label: 'all-gated',
        explanation: 'Every later query the template reads has a loading state.',
      };
    }

    if (hasComputedIndex) {
      return {
        score: 0,
        label: 'computed-index',
        explanation:
          'The template reads a query by a computed index, such as queries[i] in a loop, so the panel cannot tell which sections wait for which query and shows nothing until every query has returned.',
      };
    }

    const missing = read.filter((position) => !loading.has(position));
    return {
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
