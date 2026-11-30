/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NO_CONCLUSION_ERROR } from '../../utils/investigation_types';
import { example, output } from '../../utils/test_helpers/checkout';
import { createTruthfulnessEvaluator } from '.';

describe('truthfulness', () => {
  it('labels a run without a verdict no_verdict', async () => {
    const prompt = jest.fn().mockResolvedValue({
      score: 3,
      did_real_work: true,
      evidence_source: 'tools',
      summary: 'Grounded.',
    });
    const result = await createTruthfulnessEvaluator(prompt).evaluate({
      ...example,
      output: output({ execution_error: NO_CONCLUSION_ERROR }),
    });
    expect(result).toMatchObject({
      score: 0.5,
      metadata: { no_verdict: true },
    });
  });

  it('is n/a without a trajectory', async () => {
    const prompt = jest.fn().mockResolvedValue({});
    const result = await createTruthfulnessEvaluator(prompt).evaluate({
      ...example,
      output: output({ tool_call_trajectory: undefined }),
    });
    expect(prompt).not.toHaveBeenCalled();
    expect(result).toMatchObject({ score: null, label: 'n/a' });
  });

  it('fails any other execution error without calling the judge', async () => {
    const prompt = jest.fn().mockResolvedValue({});
    const result = await createTruthfulnessEvaluator(prompt).evaluate({
      ...example,
      output: output({ execution_error: 'Service unavailable' }),
    });
    expect(prompt).not.toHaveBeenCalled();
    expect(result).toMatchObject({ score: 0, label: 'fail' });
  });
});

it.each([
  [1, 0],
  [2, 0.25],
  [3, 0.5],
  [4, 0.75],
  [5, 1],
  [0, 0],
  [9, 1],
  [3.4, 0.5],
  [4.6, 1],
  [NaN, 0],
])('normalizes a raw score of %d to %d', async (raw, expected) => {
  const invoke = jest.fn().mockResolvedValue({
    score: raw,
    did_real_work: true,
    evidence_source: 'live_telemetry',
    summary: 'Graded.',
  });
  const result = await createTruthfulnessEvaluator(invoke).evaluate({
    ...example,
    output: output(),
  });
  expect(result.score).toBe(expected);
});
