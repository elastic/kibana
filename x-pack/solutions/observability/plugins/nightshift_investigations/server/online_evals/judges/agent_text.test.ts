/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { BoundInferenceClient } from '@kbn/inference-common';
import { createToolCallHealthJudge } from '@kbn/nightshift-investigation-evaluators';
import { OUR_AGENT_TEXT } from './agent_text';

const toolCallHealthJudge = createToolCallHealthJudge(OUR_AGENT_TEXT);

const judgeReturning = (args: Record<string, unknown>) =>
  jest.fn().mockResolvedValue({ toolCalls: [{ function: { arguments: args } }] });

const evaluate = (
  prompt: jest.Mock,
  steps: Array<{ tool_id: string; result: unknown; arguments?: unknown }>
): ReturnType<typeof toolCallHealthJudge.evaluate> =>
  toolCallHealthJudge.evaluate({
    round: {
      input: { message: 'Investigate the checkout latency alert' },
      steps,
      response: { message: 'The 14:02 deploy of checkout caused the latency.' },
    },
    inferenceClient: { prompt } as unknown as BoundInferenceClient,
    log: loggingSystemMock.createLogger(),
  });

describe('investigation agent guidance', () => {
  it('tags a failure our guidance led to and names it in the explanation', async () => {
    const prompt = judgeReturning({
      failed_calls: [1],
      failed_summary: 'Call 1 read a guide that does not exist.',
      failure_causes: [{ call: 1, cause: 'missing_path' }],
      empty_calls: [],
    });
    const message =
      'Command exited with code 1.\nstderr:\ncat: /workspace/.connector-docs/elastic.md: No such file or directory';

    const { scores } = await evaluate(prompt, [
      {
        tool_id: 'nightshift_sandbox_bash',
        arguments: { command: 'cat /workspace/.connector-docs/elastic.md' },
        result: [{ type: 'error', data: { message } }],
      },
    ]);

    expect(scores[0].metadata).toEqual({ tags: ['failure:missing_path:our_text'] });
    expect(scores[0].explanation).toBe(
      'Our guidance: call 1 used `/workspace/.connector-docs/elastic.md` from investigator instructions, which the sandbox lacked. Call 1 read a guide that does not exist.'
    );
  });

  it('recognizes the sandbox files in the memory instructions and the warning in the Elasticsearch guide', async () => {
    const memoryIndex = '/workspace/memories/.index.json';
    const prompt = judgeReturning({
      failed_calls: [1, 2],
      empty_calls: [],
      failure_causes: [
        { call: 1, cause: 'missing_path', subject: memoryIndex },
        { call: 2, cause: 'query_error', subject: 'first' },
      ],
    });
    const { scores } = await evaluate(prompt, [
      { tool_id: 'bash', arguments: { command: `cat ${memoryIndex}` }, result: [] },
      { tool_id: 'nightshift_sandbox_bash', arguments: { query: 'first' }, result: [] },
    ]);
    expect(scores[0].metadata).toEqual({
      tags: ['failure:missing_path:environment', 'failure:query_error:our_warning'],
    });
    expect(scores[0].explanation).toContain('/workspace/.connector-docs/elastic.md');
    expect(OUR_AGENT_TEXT.map(({ source }) => source)).toEqual(
      expect.arrayContaining([
        '/workspace/connectors.md',
        'nightshift_sandbox_bash description',
        '/workspace/.connector-docs/elastic.md',
      ])
    );
  });
});
