/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isFilterOnlyQuery } from '@kbn/streams-schema';
import type { KIQueryGenerationEvaluator } from '../types';
import { getQueriesFromOutput } from '../types';

/** Share of generated queries that are filter-only; generation must emit nothing else. */
export const queryTypeDistributionEvaluator: KIQueryGenerationEvaluator = {
  name: 'query_type_distribution',
  kind: 'CODE' as const,
  direction: 'maximize',
  evaluate: async ({ output }) => {
    const queries = getQueriesFromOutput(output);
    if (queries.length === 0) {
      return { score: null, explanation: 'No queries to check as no queries were generated' };
    }

    const filterOnly = queries.filter((query) => isFilterOnlyQuery(query.esql)).length;
    const other = queries.length - filterOnly;

    return {
      score: filterOnly / queries.length,
      explanation:
        other > 0
          ? `${other} of ${queries.length} queries are not filter-only (FROM plus WHERE)`
          : `All ${filterOnly} queries are filter-only`,
      metadata: { filter_only: filterOnly, other },
    };
  },
};
