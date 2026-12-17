/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { example, output } from '../../utils/test_helpers/checkout';
import { createDecisionTreeHelpfulnessEvaluator } from '.';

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
    helpfulness_score: raw,
    was_helpful: true,
    contribution_type: 'guided_root_cause',
    reasoning: 'Graded.',
  });
  const result = await createDecisionTreeHelpfulnessEvaluator(invoke).evaluate({
    ...example,
    output: output({
      decision_trees_accessed: [{ tree_id: 'checkout', content: 'Inspect the deploy.' }],
    }),
  });
  expect(result.score).toBe(expected);
});
