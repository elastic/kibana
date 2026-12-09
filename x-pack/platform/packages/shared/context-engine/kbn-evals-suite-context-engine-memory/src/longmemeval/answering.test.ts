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
  const converse = jest.fn();

  beforeEach(() => converse.mockReset());

  it('returns the answer with the tokens and tool calls of the round', async () => {
    converse.mockResolvedValue({
      message: 'About 7 days.',
      steps: [{ type: 'tool_call', tool_id: 'recall' }, { type: 'reasoning' }],
      traceId: 'trace-1',
      tokensUsed: { prompt: 81_482, completion: 209, total: 81_691, cached: 1_000 },
    });

    const answer = await askQuestion({
      agentBuilderClient: { converse },
      agentId: 'agent-1',
      question: 'How many days?',
      questionDate: '2023/02/01',
    });

    expect(converse).toHaveBeenCalledWith({
      agentId: 'agent-1',
      input: expect.stringContaining('Question: How many days?'),
    });
    expect(answer).toMatchObject({
      message: 'About 7 days.',
      tokens: { inputTokens: 81_482, outputTokens: 209, cachedTokens: 1_000 },
      toolCalls: ['recall'],
      traceId: 'trace-1',
    });
  });

  it('counts no tokens when the response reports none', async () => {
    converse.mockResolvedValue({ message: 'x', steps: [] });

    const answer = await askQuestion({
      agentBuilderClient: { converse },
      agentId: 'agent-1',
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
