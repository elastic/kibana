/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TranscriptTurn } from '@kbn/evals-common';
import type { BoundInferenceClient } from '@kbn/inference-common';
import type { ToolingLog } from '@kbn/tooling-log';
import { createGroundednessAnalysisEvaluator } from '.';

describe('createGroundednessAnalysisEvaluator', () => {
  const lookup = { type: 'tool_call', result: '42 errors' };
  const followUp = { type: 'tool_call', result: '7 warnings' };
  const earlierTurn: TranscriptTurn = {
    id: 't1',
    index: 0,
    conversation_id: 'default',
    message: 'How many errors?',
    reply: '42',
    steps: [lookup],
    trace_ids: ['a'],
    status: 'completed',
  };

  it.each([
    ['adds the tool results of earlier turns', [earlierTurn], [lookup, followUp]],
    ['uses only the steps of the output without earlier turns', undefined, [followUp]],
  ])('%s', async (_, earlierTurns, expected) => {
    const prompt = jest.fn().mockResolvedValue({
      toolCalls: [{ function: { arguments: { summary_verdict: 'GROUNDED', analysis: [] } } }],
    });
    const evaluator = createGroundednessAnalysisEvaluator({
      inferenceClient: { prompt } as unknown as BoundInferenceClient,
      log: {} as ToolingLog,
    });

    await evaluator.evaluate({
      input: { question: 'And warnings?' },
      output: { steps: [followUp], messages: [{ message: '42 errors and 7 warnings' }] },
      expected: undefined,
      metadata: {},
      earlierTurns,
    });

    expect(JSON.parse(prompt.mock.calls[0][0].input.tool_call_history)).toEqual(expected);
  });

  it('leaves out earlier steps that do not fit, but never those of the graded turn', async () => {
    const prompt = jest.fn().mockResolvedValue({
      toolCalls: [{ function: { arguments: { summary_verdict: 'GROUNDED', analysis: [] } } }],
    });
    const warning = jest.fn();
    const evaluator = createGroundednessAnalysisEvaluator({
      inferenceClient: { prompt } as unknown as BoundInferenceClient,
      log: { warning } as unknown as ToolingLog,
    });
    const toStep = (id: string, size: number) => ({ id, result: 'x'.repeat(size) });
    const oldest = toStep('oldest', 60_000);
    const small = toStep('small', 10);
    const oversized = toStep('oversized', 150_000);
    const recent = toStep('recent', 60_000);
    const graded = toStep('graded', 150_000);

    const result = await evaluator.evaluate({
      input: { question: 'And warnings?' },
      output: { steps: [graded], messages: [{ message: '7 warnings' }] },
      expected: undefined,
      metadata: {},
      earlierTurns: [
        { ...earlierTurn, steps: [oldest, small] },
        { ...earlierTurn, id: 't2', index: 1, steps: [oversized, recent] },
      ],
    });

    const history: Array<{ id: string }> = JSON.parse(
      prompt.mock.calls[0][0].input.tool_call_history
    );
    expect(history.map(({ id }) => id)).toEqual(['small', 'recent', 'graded']);
    expect(result.metadata).toMatchObject({ omitted_earlier_steps: 2 });
    expect(warning).toHaveBeenCalledTimes(1);
  });
});
