/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { example, output } from '../../../utils/test_helpers/tool_trajectory';
import { createToolCallHealthEvaluators } from '.';

describe('tool call health', () => {
  it('counts failed and no-data calls from one judge call, ignoring invalid steps', async () => {
    const prompt = jest.fn().mockResolvedValue({
      failed_calls: [
        { step: 1, reason: 'Unknown column.' },
        { step: 1, reason: 'duplicate' },
        { step: 99, reason: 'out of range' },
      ],
      empty_calls: [
        { step: 1, reason: 'also listed as failed' },
        { step: 3, reason: 'Empty index list.' },
      ],
    });
    const [failed, empty] = createToolCallHealthEvaluators(prompt);
    const params = { ...example, output: output() };
    const failedResult = await failed.evaluate(params);
    const emptyResult = await empty.evaluate(params);
    expect(failedResult).toMatchObject({
      score: 1,
      label: 'failed',
      explanation: 'step 1: Unknown column.',
      metadata: { steps: [1], total_tool_calls: 3 },
    });
    expect(emptyResult).toMatchObject({
      score: 1,
      label: 'no-data',
      explanation: 'step 3: Empty index list.',
      metadata: { steps: [3], total_tool_calls: 3 },
    });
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

  it('treats an omitted issue list as empty', async () => {
    const prompt = jest.fn().mockResolvedValue({
      failed_calls: [{ step: 2, reason: 'Request timed out.' }],
    });
    const [failed, empty] = createToolCallHealthEvaluators(prompt);
    const params = { ...example, output: output() };
    expect(await failed.evaluate(params)).toMatchObject({
      score: 1,
      explanation: 'step 2: Request timed out.',
    });
    expect(await empty.evaluate(params)).toMatchObject({
      score: 0,
      explanation: 'No no-data tool calls.',
    });
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  it('grades all captured steps even when the full trajectory exceeds the online prompt budget', async () => {
    const result = 'x'.repeat(2_000);
    const steps = Array.from({ length: 210 }, () => ({ tool_id: 'search', params: {}, result }));
    const prompt = jest
      .fn()
      .mockResolvedValue({ empty_calls: [{ step: 210, reason: 'No hits.' }] });
    const [, empty] = createToolCallHealthEvaluators(prompt);
    const score = await empty.evaluate({
      ...example,
      output: output({ tool_call_trajectory: steps, tool_call_count: steps.length }),
    });
    expect(prompt.mock.calls[0][2].trajectory).toEqual(
      steps.map((_, i) => `${i + 1}. search({})\n   → ${result}`).join('\n')
    );
    expect(score).toMatchObject({ score: 1, explanation: 'step 210: No hits.' });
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
