/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServiceMock } from '@kbn/core/public/mocks';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  createAgentBuilderClient,
  isExecutionAlreadyExistsError,
  type AgentBuilderClient,
} from './agent_builder_client';

describe('createAgentBuilderClient', () => {
  let http: ReturnType<typeof httpServiceMock.createStartContract>;
  let log: ToolingLog;
  let client: AgentBuilderClient;

  beforeEach(() => {
    http = httpServiceMock.createStartContract();
    log = { warning: jest.fn() } as unknown as ToolingLog;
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

  describe('turn executions', () => {
    const sseStream = async function* (body: string) {
      yield new TextEncoder().encode(body);
    };

    it('starts a turn under its execution id and reads it to the end', async () => {
      http.fetch.mockResolvedValue(
        sseStream(
          'event: conversation_id_set\ndata: {"data":{"conversation_id":"conv-9"}}\n\n' +
            'event: message_complete\ndata: {"data":{}}\n\n' +
            'event: round_complete\ndata: {"data":{}}\n\n'
        ) as never
      );

      const result = await client.startTurn({
        agentId: 'my-agent',
        input: 'question',
        conversationId: 'conv-9',
        executionId: 'exec-1',
      });

      expect(http.fetch).toHaveBeenCalledWith(
        '/api/agent_builder/converse/async',
        expect.objectContaining({ method: 'POST', rawResponse: true })
      );
      expect(lastRequestBody()).toEqual({
        agent_id: 'my-agent',
        connector_id: 'my-connector',
        input: 'question',
        conversation_id: 'conv-9',
        execution_id: 'exec-1',
      });
      expect(result).toEqual({
        terminal: 'round_complete',
        conversationId: 'conv-9',
        eventCount: 3,
      });
    });

    it('never retries a turn that failed to start', async () => {
      http.fetch.mockRejectedValue(new Error('socket hang up'));

      await expect(
        client.startTurn({ agentId: 'my-agent', input: 'q', executionId: 'exec-1' })
      ).rejects.toThrow('socket hang up');
      expect(http.fetch).toHaveBeenCalledTimes(1);
    });

    it('reports a stream that ends without a terminal event as dropped', async () => {
      const dropped = async function* () {
        yield new TextEncoder().encode('event: round_started\ndata: {"data":{}}\n\n');
        throw new Error('ECONNRESET');
      };
      http.fetch.mockResolvedValue(dropped() as never);

      const result = await client.startTurn({ agentId: 'a', input: 'q', executionId: 'exec-1' });

      expect(result).toEqual({ eventCount: 1 });
    });

    it('records the error of a turn that failed on the server', async () => {
      http.fetch.mockResolvedValue(
        sseStream(
          'event: error\ndata: {"error":{"code":"internalError","message":"boom"}}\n\n'
        ) as never
      );

      const result = await client.startTurn({ agentId: 'a', input: 'q', executionId: 'exec-1' });

      expect(result).toEqual({
        terminal: 'error',
        error: { code: 'internalError', message: 'boom' },
        eventCount: 1,
      });
    });

    it('follows an execution from the events already read', async () => {
      http.fetch.mockResolvedValue(
        sseStream('event: round_complete\ndata: {"data":{}}\n\n') as never
      );

      const result = await client.followExecution({ executionId: 'exec-1', since: 4 });

      expect(http.fetch).toHaveBeenCalledWith(
        '/internal/agent_builder/executions/exec-1/follow',
        expect.objectContaining({ method: 'GET', query: { since: 4 }, rawResponse: true })
      );
      expect(result).toEqual({ terminal: 'round_complete', eventCount: 5 });
    });

    it('aborts an execution and waits for the interruption to be recorded', async () => {
      http.fetch.mockResolvedValue({ acknowledged: true });

      await client.abortExecution('exec-1');

      expect(http.fetch).toHaveBeenCalledWith('/internal/agent_builder/executions/exec-1/abort', {
        method: 'POST',
        query: { wait_for_terminal: true },
      });
    });
  });

  describe('isExecutionAlreadyExistsError', () => {
    // The message KbnClient raises for Agent Builder's response to a repeated execution id.
    const message =
      '[POST http://localhost:5601/api/agent_builder/converse/async] 400 Bad Request -- {"statusCode":400,"error":"Bad Request","message":"Execution with id 6f1c2a90-1b7e-4a0e-9d3a-5c2e8f7b1d44 already exists"}';

    it('matches the 400 Agent Builder returns for a repeated execution id', () => {
      expect(
        isExecutionAlreadyExistsError(Object.assign(new Error(message), { status: 400 }))
      ).toBe(true);
    });

    it('ignores other errors', () => {
      expect(
        isExecutionAlreadyExistsError(Object.assign(new Error(message), { status: 500 }))
      ).toBe(false);
      expect(
        isExecutionAlreadyExistsError(Object.assign(new Error('Bad Request'), { status: 400 }))
      ).toBe(false);
      expect(isExecutionAlreadyExistsError('Execution with id x already exists')).toBe(false);
    });
  });
});
