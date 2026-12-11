/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { askQuestion, buildQuestionPrompt, createAnswerAgent } from './answering';
import type { DreamingKbnClient } from './dreaming_events_task';

describe('buildQuestionPrompt', () => {
  it('gives the question date as today, then the question', () => {
    const prompt = buildQuestionPrompt({ question: 'How many days?', questionDate: '2023/02/01' });

    expect(prompt).toContain('Current Date: 2023/02/01');
    expect(prompt).toContain('Question: How many days?');
  });
});

describe('askQuestion', () => {
  const request = jest.fn();
  const kbnClient: DreamingKbnClient = { request };

  beforeEach(() => request.mockReset());

  it('asks the agent through the client and returns the tokens and tool calls of the round', async () => {
    request.mockResolvedValue({
      data: {
        response: { message: 'About 7 days.' },
        steps: [{ type: 'tool_call', tool_id: 'recall' }, { type: 'reasoning' }],
        trace_id: 'trace-1',
        model_usage: {
          input_tokens: 81_482,
          output_tokens: 209,
          cached_input_tokens: 1_000,
          llm_calls: 2,
          last_call_input_tokens: 51_104,
        },
      },
    });

    const answer = await askQuestion({
      kbnClient,
      agentId: 'agent-1',
      connectorId: 'connector-1',
      question: 'How many days?',
      questionDate: '2023/02/01',
    });

    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        path: '/api/agent_builder/converse',
        body: expect.objectContaining({
          agent_id: 'agent-1',
          connector_id: 'connector-1',
          input: expect.stringContaining('Question: How many days?'),
        }),
      })
    );
    expect(answer).toMatchObject({
      message: 'About 7 days.',
      tokens: { inputTokens: 81_482, outputTokens: 209, cachedTokens: 1_000 },
      toolCalls: ['recall'],
      llmCalls: 2,
      lastCallInputTokens: 51_104,
      traceId: 'trace-1',
    });
  });

  it('takes the last trace id of a round that was resumed', async () => {
    request.mockResolvedValue({
      data: { response: { message: 'x' }, trace_id: ['trace-1', 'trace-2'] },
    });

    const answer = await askQuestion({
      kbnClient,
      agentId: 'a',
      connectorId: 'c',
      question: 'q',
      questionDate: 'd',
    });

    expect(answer.traceId).toBe('trace-2');
  });

  it('counts no tokens when the response reports none', async () => {
    request.mockResolvedValue({ data: { response: { message: 'x' } } });

    const answer = await askQuestion({
      kbnClient,
      agentId: 'agent-1',
      connectorId: 'connector-1',
      question: 'q',
      questionDate: 'd',
    });

    expect(answer.tokens).toEqual({ inputTokens: 0, outputTokens: 0, cachedTokens: 0 });
  });
});

describe('createAnswerAgent', () => {
  it('creates an agent that can recall the AI index', async () => {
    const request = jest.fn().mockResolvedValue({ data: {} });
    const kbnClient: DreamingKbnClient = { request };

    await createAnswerAgent({ kbnClient, agentId: 'agent-1', aiIndexId: 'ai-1' });

    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        path: '/api/agent_builder/agents',
        body: expect.objectContaining({
          id: 'agent-1',
          configuration: expect.objectContaining({ ai_indices: ['ai-1'] }),
        }),
      })
    );
  });
});
