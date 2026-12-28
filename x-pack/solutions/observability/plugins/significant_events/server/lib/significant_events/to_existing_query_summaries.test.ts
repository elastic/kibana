/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryLink } from '@kbn/significant-events-schema';
import { toExistingQuerySummaries } from './to_existing_query_summaries';

const link = (id: string, esql: string): QueryLink =>
  ({
    query: {
      id,
      title: id,
      description: `${id} description`,
      severity_score: 70,
      esql: { query: esql },
    },
  }) as QueryLink;

describe('toExistingQuerySummaries', () => {
  it('keeps filter-only queries and drops the rest', () => {
    const summaries = toExistingQuerySummaries([
      link('filter', 'FROM logs | WHERE level == "error"'),
      link('stats', 'FROM logs | WHERE level == "error" | STATS c = COUNT(*)'),
    ]);

    expect(summaries).toEqual([
      {
        id: 'filter',
        title: 'filter',
        description: 'filter description',
        severity_score: 70,
        esql: 'FROM logs | WHERE level == "error"',
      },
    ]);
  });
});
