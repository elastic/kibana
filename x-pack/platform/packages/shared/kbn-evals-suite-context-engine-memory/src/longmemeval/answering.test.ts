/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Answer } from './answering';
import {
  answeredWithoutMemory,
  askQuestion,
  askUntilRecalled,
  buildQuestionPrompt,
  createAnswerAgent,
  lostItsMemory,
} from './answering';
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

describe('recall in a round', () => {
  const ask = async (steps: unknown[]) => {
    const request = jest.fn().mockResolvedValue({
      data: { response: { message: 'ok' }, steps, model_usage: {} },
    });
    return askQuestion({
      kbnClient: { request },
      agentId: 'a',
      connectorId: 'c',
      question: 'q',
      questionDate: 'd',
    });
  };

  it('counts the recall calls, and those whose result is an error', async () => {
    const answer = await ask([
      { type: 'tool_call', tool_id: 'recall', results: [{ type: 'error', data: {} }] },
      { type: 'tool_call', tool_id: 'recall', results: [{ type: 'other', data: {} }] },
      { type: 'tool_call', tool_id: 'other', results: [{ type: 'error', data: {} }] },
    ]);

    expect(answer).toMatchObject({ recallCalls: 2, recallErrors: 1 });
    expect(lostItsMemory(answer)).toBe(false);
  });

  it('counts a recall that found nothing, and keeps the ids of the knowledge it did return', async () => {
    const hit = (id: string, source = 'ai_index:q') => ({ id, source, content: 'c' });
    const answer = await ask([
      {
        type: 'tool_call',
        tool_id: 'recall',
        results: [
          { type: 'other', data: { results: [hit('fact-1'), hit('mem-1', 'session_memory')] } },
        ],
      },
      {
        type: 'tool_call',
        tool_id: 'recall',
        results: [{ type: 'other', data: { results: [hit('fact-1'), hit('fact-2')] } }],
      },
      { type: 'tool_call', tool_id: 'recall', results: [{ type: 'other', data: { results: [] } }] },
    ]);

    expect(answer).toMatchObject({ recallCalls: 3, recallErrors: 0, recallEmpty: 1 });
    expect(answer.recalledItemIds).toEqual(['fact-1', 'fact-2']);
    expect(answeredWithoutMemory(answer)).toBe(false);
  });

  it('answered without memory when it never recalled, or every recall failed or found nothing', async () => {
    const never = await ask([{ type: 'reasoning' }]);
    const mixed = await ask([
      { type: 'tool_call', tool_id: 'recall', results: [{ type: 'error', data: {} }] },
      { type: 'tool_call', tool_id: 'recall', results: [{ type: 'other', data: { results: [] } }] },
    ]);
    const withHits = await ask([
      { type: 'tool_call', tool_id: 'recall', results: [{ type: 'error', data: {} }] },
      {
        type: 'tool_call',
        tool_id: 'recall',
        results: [{ type: 'other', data: { results: [{ id: 'fact-1', source: 'ai_index:q' }] } }],
      },
    ]);

    expect(answeredWithoutMemory(never)).toBe(true);
    expect(answeredWithoutMemory(mixed)).toBe(true);
    expect(answeredWithoutMemory(withHits)).toBe(false);
  });

  it('lost its memory only when every recall call failed', async () => {
    const failed = await ask([
      { type: 'tool_call', tool_id: 'recall', results: [{ type: 'error', data: {} }] },
      { type: 'tool_call', tool_id: 'recall', results: [{ type: 'error', data: {} }] },
    ]);
    const never = await ask([{ type: 'reasoning' }]);

    expect(lostItsMemory(failed)).toBe(true);
    expect(lostItsMemory(never)).toBe(false);
  });
});

describe('askUntilRecalled', () => {
  const round = (recallErrors: number, recallCalls = 1): Answer => ({
    message: 'm',
    tokens: { inputTokens: 1, outputTokens: 1, cachedTokens: 0 },
    toolCalls: [],
    recallCalls,
    recallErrors,
    recallEmpty: 0,
    recalledItemIds: [],
    flaggedIndexReads: [],
    durationMs: 1,
  });
  const sleep = jest.fn().mockResolvedValue(undefined);
  const takeRetry = jest.fn();

  beforeEach(() => {
    sleep.mockClear();
    takeRetry.mockReset().mockReturnValue({ waitMs: 5 });
  });

  it('returns the first answer when recall worked, without taking a retry', async () => {
    const ask = jest.fn().mockResolvedValue(round(0));

    const { answer, discarded } = await askUntilRecalled({ ask, takeRetry, sleep });

    expect(ask).toHaveBeenCalledTimes(1);
    expect(discarded).toEqual([]);
    expect(answer.recallErrors).toBe(0);
    expect(takeRetry).not.toHaveBeenCalled();
    expect(sleep).not.toHaveBeenCalled();
  });

  it('asks again after a round that lost its memory, waiting as long as the budget says', async () => {
    const lost = round(1);
    const ask = jest.fn().mockResolvedValueOnce(lost).mockResolvedValueOnce(round(0));

    const { answer, discarded } = await askUntilRecalled({ ask, takeRetry, sleep });

    expect(ask).toHaveBeenCalledTimes(2);
    expect(discarded).toEqual([lost]);
    expect(answer.recallErrors).toBe(0);
    expect(takeRetry).toHaveBeenCalledWith('recall failed');
    expect(sleep).toHaveBeenCalledWith(5);
  });

  it('keeps the round that lost its memory when the budget has nothing left', async () => {
    takeRetry.mockReturnValue(undefined);
    const ask = jest.fn().mockResolvedValue(round(1));

    const { answer, discarded } = await askUntilRecalled({ ask, takeRetry, sleep });

    expect(ask).toHaveBeenCalledTimes(1);
    expect(discarded).toEqual([]);
    expect(lostItsMemory(answer)).toBe(true);
  });

  it('gives up at the most asks, returning the last round', async () => {
    const ask = jest.fn().mockResolvedValue(round(1));

    const { answer, discarded } = await askUntilRecalled({
      ask,
      takeRetry,
      sleep,
      maxAsks: 3,
    });

    expect(ask).toHaveBeenCalledTimes(3);
    expect(discarded).toHaveLength(2);
    expect(lostItsMemory(answer)).toBe(true);
  });
});
