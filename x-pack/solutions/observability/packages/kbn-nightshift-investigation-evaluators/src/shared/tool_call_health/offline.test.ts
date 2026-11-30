/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { example, output } from '../../utils/test_helpers/tool_trajectory';
import { createToolCallHealthEvaluators } from './offline';

describe('tool call health', () => {
  it('counts failed and no-data calls from one judge call, ignoring invalid steps', async () => {
    const prompt = jest.fn().mockResolvedValue({
      failed_calls: [1, 1, 99],
      failed_summary: 'Unknown column.',
      empty_calls: [1, 3],
      empty_summary: 'Empty index list.',
    });
    const [failed, empty] = createToolCallHealthEvaluators(prompt);
    const params = { ...example, output: output() };
    const failedResult = await failed.evaluate(params);
    const emptyResult = await empty.evaluate(params);
    expect(failedResult).toMatchObject({ score: 1, label: 'failed', metadata: { steps: [1] } });
    expect(emptyResult).toMatchObject({ score: 1, label: 'no-data', metadata: { steps: [3] } });
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('scores zero when nothing went wrong and is n/a without a trajectory', async () => {
    const prompt = jest.fn().mockResolvedValue({ failed_calls: [], empty_calls: [] });
    const [failed] = createToolCallHealthEvaluators(prompt);
    expect(await failed.evaluate({ ...example, output: output() })).toMatchObject({
      score: 0,
      label: 'none',
    });
    expect(
      await failed.evaluate({ ...example, output: output({ tool_call_trajectory: undefined }) })
    ).toMatchObject({ score: null, label: 'n/a' });
  });
});

describe('tool call health on a truncated trajectory', () => {
  it('abstains, without calling the judge, when fewer calls were captured than were made', async () => {
    const prompt = jest.fn().mockResolvedValue({ failed_calls: [], empty_calls: [] });
    for (const evaluator of createToolCallHealthEvaluators(prompt)) {
      const result = await evaluator.evaluate({
        ...example,
        output: output({ tool_call_count: 40 }),
      });
      expect(result).toMatchObject({ score: null, label: 'n/a' });
    }
    expect(prompt).not.toHaveBeenCalled();
  });
});
