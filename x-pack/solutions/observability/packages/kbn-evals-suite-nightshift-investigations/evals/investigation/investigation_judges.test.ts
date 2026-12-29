/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvalConnector } from '@kbn/evals';
import type { BoundInferenceClient } from '@kbn/inference-common';
import { ToolingLog } from '@kbn/tooling-log';
import { createInvestigationJudges } from './investigation_judges';
import { streamedToolCall } from './judges/streamed_tool_call.mock';

it('scores both offline tool-call counts from one call to the registered scoring tool', async () => {
  const prompt = jest
    .fn()
    .mockImplementation(() =>
      streamedToolCall({ failed_calls: [{ step: 1, reason: 'Unknown column' }], empty_calls: [] })
    );
  const judges = await createInvestigationJudges({
    inferenceClient: { prompt } as unknown as BoundInferenceClient,
    evaluationConnector: { id: 'judge' } as EvalConnector,
    log: new ToolingLog(),
  });
  const counts = judges.filter(({ name }) =>
    ['tool_calls_failed', 'tool_calls_empty'].includes(name)
  );
  const results = await Promise.all(
    counts.map(async ({ name, evaluate }) => {
      const { score } = await evaluate({
        input: { question: 'Why did checkout fail?' },
        metadata: { case_id: 'checkout' },
        expected: undefined,
        output: {
          case_id: 'checkout',
          investigation_id: 'run-1',
          query: 'Why did checkout fail?',
          tool_call_trajectory: [{ tool_id: 'search', params: {}, result: 'Unknown column' }],
        },
      });
      return [name, score];
    })
  );
  expect(Object.fromEntries(results)).toEqual({ tool_calls_failed: 1, tool_calls_empty: 0 });
  expect(prompt).toHaveBeenCalledTimes(1);
  expect(prompt.mock.calls[0][0]).toMatchObject({
    prompt: { name: 'nightshift_tool_call_health_judge' },
    input: { question: 'Why did checkout fail?', trajectory: '1. search({})\n   → Unknown column' },
    toolChoice: { function: 'score' },
    stream: true,
  });
});
