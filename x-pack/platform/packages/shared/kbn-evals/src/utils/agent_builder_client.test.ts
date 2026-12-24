/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServiceMock } from '@kbn/core/public/mocks';
import type { ToolingLog } from '@kbn/tooling-log';
import { createAgentBuilderClient, type AgentBuilderClient } from './agent_builder_client';

describe('createAgentBuilderClient', () => {
  let http: ReturnType<typeof httpServiceMock.createStartContract>;
  let log: ToolingLog;
  let client: AgentBuilderClient;

  beforeEach(() => {
    http = httpServiceMock.createStartContract();
    log = { warning: jest.fn(), error: jest.fn() } as unknown as ToolingLog;
    client = createAgentBuilderClient({ fetch: http.fetch, log, connectorId: 'my-connector' });
  });

  // jest types `http.fetch.mock.lastCall` from the single-arg `HttpHandler` overload, so reading the
  // `(path, options)` call we actually make needs one narrow cast. Localize it here and parse the
  // JSON body so assertions are order-independent.
  const lastRequestBody = (): Record<string, unknown> => {
    const lastCall = http.fetch.mock.lastCall as unknown as [string, { body: string }];
    return JSON.parse(lastCall[1].body);
  };

  it('calls http.fetch with the right parameters', async () => {
    http.fetch.mockResolvedValue({});

    await client.converse({ agentId: 'my-agent', input: 'question' });

    expect(http.fetch).toHaveBeenCalledTimes(1);
    expect(http.fetch).toHaveBeenCalledWith('/api/agent_builder/converse', {
      method: 'POST',
      version: '2023-10-31',
      body: expect.any(String),
    });

    expect(lastRequestBody()).toEqual({
      agent_id: 'my-agent',
      connector_id: 'my-connector',
      input: 'question',
      // Inline execution so the agent's gen_ai spans nest under the eval's trace.
      _execution_mode: 'local',
    });
  });

  it('sends the client-level reasoning level with every turn', async () => {
    http.fetch.mockResolvedValue({});
    const reasoningClient = createAgentBuilderClient({
      fetch: http.fetch,
      log,
      connectorId: 'my-connector',
      reasoningLevel: 'high',
    });

    await reasoningClient.converse({ agentId: 'my-agent', input: 'question' });

    expect(lastRequestBody()).toMatchObject({ reasoning_level: 'high' });
  });

  it('lets a turn override the client-level reasoning level', async () => {
    http.fetch.mockResolvedValue({});
    const reasoningClient = createAgentBuilderClient({
      fetch: http.fetch,
      log,
      connectorId: 'my-connector',
      reasoningLevel: 'high',
    });

    await reasoningClient.converse({
      agentId: 'my-agent',
      input: 'question',
      reasoningLevel: 'low',
    });

    expect(lastRequestBody()).toMatchObject({ reasoning_level: 'low' });
  });

  it('omits reasoning_level when neither the client nor the turn sets one', async () => {
    http.fetch.mockResolvedValue({});

    await client.converse({ agentId: 'my-agent', input: 'question' });

    expect(lastRequestBody()).not.toHaveProperty('reasoning_level');
  });

  it('creates a private conversation', async () => {
    http.fetch.mockResolvedValue({ id: 'conv-1' });

    await expect(
      client.createConversation({ agentId: 'my-agent', title: 'Feature identification: logs.test' })
    ).resolves.toEqual({ id: 'conv-1' });

    expect(http.fetch).toHaveBeenCalledWith('/api/agent_builder/conversations', {
      method: 'POST',
      version: '2023-10-31',
      body: expect.any(String),
    });
    expect(lastRequestBody()).toEqual({
      agent_id: 'my-agent',
      title: 'Feature identification: logs.test',
      access_control: { access_mode: 'private' },
    });
  });

  it('forwards conversation_id only when a conversationId is provided', async () => {
    http.fetch.mockResolvedValue({});

    await client.converse({
      agentId: 'my-agent',
      input: 'follow up',
      conversationId: 'conv-1',
    });

    expect(lastRequestBody()).toEqual({
      agent_id: 'my-agent',
      connector_id: 'my-connector',
      input: 'follow up',
      _execution_mode: 'local',
      conversation_id: 'conv-1',
    });
  });

  it('maps the converse API response to the client response shape', async () => {
    http.fetch.mockResolvedValue({
      conversation_id: 'conv-2',
      trace_id: 'trace-2',
      steps: [{ type: 'tool_call', tool_id: 'execute_esql' }],
      response: { message: 'final answer', structured_output: { foo: 'bar' } },
    });

    const result = await client.converse({ agentId: 'my-agent', input: 'question' });

    expect(result).toEqual({
      message: 'final answer',
      steps: [{ type: 'tool_call', tool_id: 'execute_esql' }],
      structuredOutput: { foo: 'bar' },
      conversationId: 'conv-2',
      traceId: 'trace-2',
      prompts: [],
    });
  });

  it('uses the latest trace when a resumed round reports one trace per execution', async () => {
    http.fetch.mockResolvedValue({ trace_id: ['trace-opening', 'trace-resume'] });

    const result = await client.converse({
      agentId: 'my-agent',
      conversationId: 'conv-1',
      promptResponses: { 'prompt-1': { answers: [] } },
    });

    expect(result.traceId).toBe('trace-resume');
  });

  it('falls back to an empty message and steps when the API omits them', async () => {
    http.fetch.mockResolvedValue({});

    const result = await client.converse({ agentId: 'my-agent', input: 'question' });

    expect(result).toEqual({
      message: '',
      steps: [],
      structuredOutput: undefined,
      conversationId: undefined,
      traceId: undefined,
      prompts: [],
    });
  });

  it('sends promptResponses as prompts instead of input when provided', async () => {
    http.fetch.mockResolvedValue({});

    await client.converse({
      agentId: 'my-agent',
      input: 'ignored',
      conversationId: 'conv-1',
      promptResponses: { 'ask-1': { answers: [{ custom: 'answer' }] } },
    });

    const body = lastRequestBody();
    expect(body.prompts).toEqual({ 'ask-1': { answers: [{ custom: 'answer' }] } });
    expect(body.input).toBeUndefined();
  });

  it('forwards attachments with the opening turn only when provided', async () => {
    http.fetch.mockResolvedValue({});

    await client.converse({
      agentId: 'my-agent',
      input: 'Enhance this dashboard',
      attachments: [{ id: 'seeded', type: 'dashboard', data: { title: 'Seed', panels: [] } }],
    });
    expect(lastRequestBody().attachments).toEqual([
      { id: 'seeded', type: 'dashboard', data: { title: 'Seed', panels: [] } },
    ]);

    await client.converse({ agentId: 'my-agent', input: 'question' });
    expect(lastRequestBody()).not.toHaveProperty('attachments');
  });

  it('returns prompts from the API response', async () => {
    const agentPrompt = { type: 'ask_user_question', id: 'ask-1', questions: [] };
    http.fetch.mockResolvedValue({
      conversation_id: 'conv-1',
      response: { message: 'What would you like?', prompts: [agentPrompt] },
    });

    const result = await client.converse({ agentId: 'my-agent', input: 'hello' });

    expect(result.prompts).toEqual([agentPrompt]);
  });

  it('fetches a conversation by id via getConversation', async () => {
    const conversation = { id: 'conv-1', rounds: [{ input: 'hi', response: 'hello' }] };
    http.fetch.mockResolvedValue(conversation);

    const result = await client.getConversation('conv-1');

    expect(http.fetch).toHaveBeenCalledWith('/api/agent_builder/conversations/conv-1', {
      method: 'GET',
      version: '2023-10-31',
    });
    expect(result).toEqual(conversation);
  });

  describe('when a follow-up turn hits conversationBusy', () => {
    const busyError = Object.assign(
      new Error(
        '[POST /api/agent_builder/converse] 409 Conflict -- {"statusCode":409,"attributes":{"code":"conversationBusy"}}'
      ),
      { status: 409 }
    );
    const round = {
      input: { message: 'follow up' },
      status: 'completed',
      steps: [{ type: 'tool_call', tool_id: 't1' }],
      trace_id: ['trace-a', 'trace-b'],
      model_usage: { input_tokens: 3, output_tokens: 2 },
      response: { message: 'done' },
    };
    const earlierRound = {
      input: { message: 'earlier turn' },
      status: 'completed',
      steps: [],
      response: { message: 'old answer' },
    };
    const converseCalls = () =>
      (http.fetch.mock.calls as unknown as Array<[string]>).filter(
        ([path]) => path === '/api/agent_builder/converse'
      );

    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('waits for the in-flight round instead of sending the turn again', async () => {
      http.fetch
        .mockRejectedValueOnce(new Error('fetch failed'))
        .mockRejectedValueOnce(busyError)
        .mockResolvedValueOnce({
          rounds: [earlierRound, round],
          active_execution: { execution_id: 'e1' },
        })
        .mockResolvedValueOnce({ rounds: [earlierRound, round] });

      const pending = client.converse({
        agentId: 'my-agent',
        input: 'follow up',
        conversationId: 'conv-1',
      });
      await Promise.all([
        expect(pending).resolves.toEqual({
          message: 'done',
          steps: round.steps,
          structuredOutput: undefined,
          conversationId: 'conv-1',
          traceId: 'trace-b',
          prompts: [],
          tokensUsed: { prompt: 3, completion: 2, total: 5, cached: undefined },
        }),
        jest.runAllTimersAsync(),
      ]);
      expect(converseCalls()).toHaveLength(2);
    });

    it('re-sends the turn when the lock is released but no round answers it', async () => {
      // The earlier attempt died without persisting a round: the last round is the previous
      // turn's, and returning it would score a stale answer as this turn's.
      http.fetch
        .mockRejectedValueOnce(busyError)
        .mockResolvedValueOnce({ rounds: [earlierRound] })
        .mockResolvedValueOnce({ response: { message: 'fresh' } });

      const pending = client.converse({
        agentId: 'my-agent',
        input: 'follow up',
        conversationId: 'conv-1',
      });
      await Promise.all([
        expect(pending).resolves.toMatchObject({ message: 'fresh' }),
        jest.runAllTimersAsync(),
      ]);
      expect(converseCalls()).toHaveLength(2);
    });

    it('re-sends the turn when the lock is released and its round never completed', async () => {
      http.fetch
        .mockRejectedValueOnce(busyError)
        .mockResolvedValueOnce({
          rounds: [earlierRound, { ...round, status: 'in_progress', response: undefined }],
        })
        .mockResolvedValueOnce({ response: { message: 'fresh' } });

      const pending = client.converse({
        agentId: 'my-agent',
        input: 'follow up',
        conversationId: 'conv-1',
      });
      await Promise.all([
        expect(pending).resolves.toMatchObject({ message: 'fresh' }),
        jest.runAllTimersAsync(),
      ]);
      expect(converseCalls()).toHaveLength(2);
    });

    it('re-sends the turn when the lock is released and its round was interrupted', async () => {
      // An aborted or failed attempt persists a `completed` round with an empty message; scoring
      // it would count the failure as the agent's answer.
      http.fetch
        .mockRejectedValueOnce(busyError)
        .mockResolvedValueOnce({
          rounds: [
            earlierRound,
            {
              ...round,
              response: { message: '' },
              interruption: { type: 'aborted' },
            },
          ],
        })
        .mockResolvedValueOnce({ response: { message: 'fresh' } });

      const pending = client.converse({
        agentId: 'my-agent',
        input: 'follow up',
        conversationId: 'conv-1',
      });
      await Promise.all([
        expect(pending).resolves.toMatchObject({ message: 'fresh' }),
        jest.runAllTimersAsync(),
      ]);
      expect(converseCalls()).toHaveLength(2);
    });

    it('fails once, without re-sending the turn, when the busy wait times out', async () => {
      http.fetch.mockImplementation(async (path: unknown) =>
        path === '/api/agent_builder/converse'
          ? Promise.reject(busyError)
          : { rounds: [earlierRound], active_execution: { execution_id: 'e1' } }
      );

      const pending = client.converse({
        agentId: 'my-agent',
        input: 'follow up',
        conversationId: 'conv-1',
      });
      await Promise.all([
        expect(pending).rejects.toThrow('Conversation conv-1 was still busy after 15 minutes'),
        jest.runAllTimersAsync(),
      ]);

      expect(converseCalls()).toHaveLength(1);
    });

    it('rethrows conversationBusy when the turn starts a new conversation', async () => {
      http.fetch.mockRejectedValue(busyError);

      const pending = client.converse({ agentId: 'my-agent', input: 'question' });
      await Promise.all([expect(pending).rejects.toBe(busyError), jest.runAllTimersAsync()]);

      expect(http.fetch).not.toHaveBeenCalledWith(
        expect.stringContaining('/api/agent_builder/conversations/'),
        expect.anything()
      );
    });
  });
});
