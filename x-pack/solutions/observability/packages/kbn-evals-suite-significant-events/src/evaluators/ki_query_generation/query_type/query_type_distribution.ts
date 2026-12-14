/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hasStatsCommand } from '@kbn/streams-schema';
import type { KIQueryGenerationEvaluator } from '../types';
import { getQueriesFromOutput } from '../types';

/** Share of generated queries that are MATCH (no STATS command); generation must emit only MATCH. */
export const queryTypeDistributionEvaluator: KIQueryGenerationEvaluator = {
  name: 'query_type_distribution',
  kind: 'CODE' as const,
  direction: 'maximize',
  evaluate: async ({ output }) => {
    const queries = getQueriesFromOutput(output);
    if (queries.length === 0) {
      return { score: null, explanation: 'No queries to check as no queries were generated' };
    }

    const stats = queries.filter((query) => hasStatsCommand(query.esql)).length;
    const match = queries.length - stats;

    return {
      score: match / queries.length,
      explanation:
        stats > 0
          ? `${stats} of ${queries.length} queries use STATS, which is not a KI query type`
          : `All ${match} queries are MATCH`,
      metadata: { match, stats },
    };
  },
};
