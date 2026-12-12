/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import {
  validateKIVisualizations,
  type CandidateKIVisualization,
} from './validate_ki_visualizations';

const VIEW = '$.nightshift.sources.default.checkout';
const signal = new AbortController().signal;
const logger = { debug: jest.fn() } as unknown as Logger;

const columns = (...cols: Array<[string, string]>) => ({
  columns: cols.map(([name, type]) => ({ name, type })),
  values: [],
});

const candidate = (
  overrides: Partial<CandidateKIVisualization> = {}
): CandidateKIVisualization => ({
  title: 'Checkout errors over time',
  description: 'Error lines per bucket for checkout',
  esql: 'FROM logs | WHERE service.name == "checkout" | STATS errors = COUNT(*) WHERE log.level == "error" BY time = BUCKET(@timestamp, 75, ?_tstart, ?_tend)',
  chart_type: 'line',
  x: 'time',
  y: ['errors'],
  feature_ids: ['checkout'],
  ...overrides,
});

const validate = async (visualization: CandidateKIVisualization, response: unknown) => {
  const query = jest.fn().mockResolvedValue(response);
  const result = await validateKIVisualizations({
    visualizations: [visualization],
    features: [{ id: 'checkout', run_id: 'run-1' }],
    targetSources: [VIEW],
    esClient: { esql: { query } } as unknown as ElasticsearchClient,
    signal,
    logger,
  });
  return { ...result, query };
};

describe('validateKIVisualizations', () => {
  it('accepts a chart whose columns exist with chartable types, reading the source view', async () => {
    const { results, acceptedVisualizations, query } = await validate(
      candidate(),
      columns(['errors', 'long'], ['time', 'date'])
    );

    expect(results[0].valid).toBe(true);
    expect(acceptedVisualizations[0]).toEqual(
      expect.objectContaining({
        esql: { query: expect.stringContaining(`FROM ${VIEW}`) },
        features: [{ id: 'checkout', run_id: 'run-1' }],
      })
    );
    const [[{ params }]] = query.mock.calls;
    expect(params).toEqual([{ _tstart: expect.any(String) }, { _tend: expect.any(String) }]);
  });

  it.each<[string, Partial<CandidateKIVisualization>, unknown, RegExp]>([
    [
      'a query that does not aggregate',
      { esql: 'FROM logs | WHERE log.level == "error"' },
      columns(['message', 'text']),
      /must aggregate with STATS/,
    ],
    ['a line chart without x', { x: undefined }, columns(['errors', 'long']), /needs an x column/],
    [
      'an x column the query does not return',
      { x: 'minute' },
      columns(['errors', 'long'], ['time', 'date']),
      /x column "minute" is not in the output/,
    ],
    [
      'a non-numeric y column',
      { y: ['time'] },
      columns(['errors', 'long'], ['time', 'date']),
      /y column "time" is date, not numeric/,
    ],
    [
      'unknown feature ids',
      { feature_ids: ['payments'] },
      columns(['errors', 'long'], ['time', 'date']),
      /Unknown IDs: \[payments\]/,
    ],
  ])('rejects %s', async (_name, overrides, response, error) => {
    const { results, acceptedVisualizations } = await validate(candidate(overrides), response);

    expect(results[0]).toEqual(
      expect.objectContaining({ valid: false, error: expect.stringMatching(error) })
    );
    expect(acceptedVisualizations).toEqual([]);
  });

  it('accepts a metric chart without x', async () => {
    const { results } = await validate(
      candidate({
        chart_type: 'metric',
        x: undefined,
        esql: 'FROM logs | STATS errors = COUNT(*) WHERE log.level == "error"',
      }),
      columns(['errors', 'long'])
    );

    expect(results[0].valid).toBe(true);
  });
});
