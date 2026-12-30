/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NO_CONCLUSION_ERROR } from '../../utils/investigation_types';
import { example, output } from '../../utils/test_helpers/checkout';
import { createGoalPassEvaluator } from '.';

describe('goal_pass', () => {
  it('grades a run without a verdict on its hypotheses and labels it no_verdict', async () => {
    const prompt = jest.fn().mockResolvedValue({ score: 4, summary: 'Close.' });
    const result = await createGoalPassEvaluator(prompt).evaluate({
      ...example,
      output: output({ execution_error: NO_CONCLUSION_ERROR }),
    });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      score: 0.75,
      label: 'pass',
      explanation: expect.stringMatching(/^No verdict was recorded/),
      metadata: { no_verdict: true },
    });
  });

  it('fails any other execution error without calling the judge', async () => {
    const prompt = jest.fn().mockResolvedValue({ score: 5, summary: 'Unused.' });
    const result = await createGoalPassEvaluator(prompt).evaluate({
      ...example,
      output: output({ execution_error: 'Investigation was still in progress after 30 minutes' }),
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
  const invoke = jest.fn().mockResolvedValue({ score: raw, summary: 'Graded.' });
  const result = await createGoalPassEvaluator(invoke).evaluate({ ...example, output: output() });
  expect(result.score).toBe(expected);
});
