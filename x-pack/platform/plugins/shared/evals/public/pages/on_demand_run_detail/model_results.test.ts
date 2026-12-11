/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvaluationExperimentSummary, EvaluatorStats } from '@kbn/evals-common';
import { findCellExperiments, meanScoresByEvaluator } from './model_results';

const experiment = (
  overrides: Partial<EvaluationExperimentSummary>
): EvaluationExperimentSummary => ({
  experiment_id: 'x',
  timestamp: '2026-12-09T00:00:00Z',
  ...overrides,
});

const stat = (evaluator: string, mean: number, count: number): EvaluatorStats => ({
  dataset_id: `ds-${evaluator}-${mean}`,
  dataset_name: 'ds',
  evaluator_name: evaluator,
  example_count: count,
  stats: { mean, median: mean, std_dev: 0, min: mean, max: mean, count },
});

const ids = (found: EvaluationExperimentSummary[]) => found.map(({ experiment_id: id }) => id);

describe('findCellExperiments', () => {
  const experiments = [
    experiment({ experiment_id: 'a', suite_id: 'smoke', task_model: { id: 'eis-x' } }),
    experiment({
      experiment_id: 'b',
      suite_id: 'smoke',
      execution_id: 'bk-1::smoke::openai-gpt-5.6-sol',
    }),
    experiment({ experiment_id: 'c', suite_id: 'other', task_model: { id: 'eis-x' } }),
  ];

  it('matches the execution id the step recorded', () => {
    expect(
      ids(
        findCellExperiments(experiments, {
          suiteId: 'smoke',
          connectorId: 'eis-openai-gpt-5-6-sol',
          executionId: 'bk-1::smoke::openai-gpt-5.6-sol',
        })
      )
    ).toEqual(['b']);
  });

  it('falls back to the suite and task model', () => {
    expect(
      ids(findCellExperiments(experiments, { suiteId: 'smoke', connectorId: 'eis-x' }))
    ).toEqual(['a']);
  });
});

describe('meanScoresByEvaluator', () => {
  it('weights each dataset mean by its score count', () => {
    expect(
      meanScoresByEvaluator([
        stat('correctness', 1, 3),
        stat('correctness', 0, 1),
        stat('goal', 0.5, 2),
      ])
    ).toEqual([
      { evaluator: 'correctness', mean: 0.75, count: 4 },
      { evaluator: 'goal', mean: 0.5, count: 2 },
    ]);
  });
});
