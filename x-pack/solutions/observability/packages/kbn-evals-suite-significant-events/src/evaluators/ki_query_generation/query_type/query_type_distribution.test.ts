/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { queryTypeDistributionEvaluator } from './query_type_distribution';

const query = (esql: string) => ({
  esql,
  title: 'A',
  category: 'error' as const,
  severity_score: 50,
});

const evaluate = (esqls: string[]) =>
  queryTypeDistributionEvaluator.evaluate({
    input: { sample_logs: [] },
    output: esqls.map(query),
    expected: {},
    metadata: null,
  });

describe('query_type_distribution evaluator', () => {
  it('abstains when no queries were generated', async () => {
    expect((await evaluate([])).score).toBeNull();
  });

  it('scores the MATCH share when STATS queries are generated', async () => {
    const result = await evaluate([
      'FROM logs | WHERE body.text:"error"',
      'FROM logs | STATS metric_value = COUNT(*) BY bucket = BUCKET(@timestamp, 1 minute)',
    ]);

    expect(result.score).toBe(0.5);
    expect(result.explanation).toContain('STATS');
  });
});
