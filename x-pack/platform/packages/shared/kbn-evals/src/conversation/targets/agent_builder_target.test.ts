/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderClient } from '../../utils/agent_builder_client';
import { agentBuilderTarget } from './agent_builder_target';

const RUN_KEY = { execution_id: 'exec', model: 'model', example_id: 'example-1', repetition: 0 };
const ALREADY_EXISTS_MESSAGE =
  '[POST http://localhost:5601/api/agent_builder/converse/async] 400 Bad Request -- {"statusCode":400,"error":"Bad Request","message":"Execution with id exec-1 already exists"}';

const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { status });

const completedRound = {
  status: 'completed',
  response: { message: 'Elastic.' },
  steps: [{ type: 'tool_call', tool_id: 'search' }],
  trace_id: ['0af7651916cd43dd8448eb211c80319c', '1bf7651916cd43dd8448eb211c80319d'],
  model_usage: { input_tokens: 100, output_tokens: 20, cached_input_tokens: 5 },
};

const createClient = (overrides: Partial<AgentBuilderClient> = {}) => {
  const client = {
    createConversation: jest.fn().mockResolvedValue({ id: 'conv-1' }),
    getConversation: jest.fn().mockResolvedValue({ rounds: [{}, completedRound] }),
    startTurn: jest.fn().mockResolvedValue({ terminal: 'round_complete', eventCount: 4 }),
    followExecution: jest.fn().mockResolvedValue({ terminal: 'round_complete', eventCount: 6 }),
    abortExecution: jest.fn().mockResolvedValue(undefined),
    converse: jest.fn(),
    ...overrides,
  };
  return client as jest.Mocked<AgentBuilderClient>;
};

const startSession = async (client: AgentBuilderClient, options = {}) => {
  const target = agentBuilderTarget({
    client,
    agentId: 'agent-1',
    reconnectDelayMs: 0,
    createExecutionId: () => 'exec-1',
    ...options,
  });
  return target.startConversation({ runKey: RUN_KEY, conversationId: 'default' });
};

const sendTurn = (
  session: Awaited<ReturnType<typeof startSession>>,
  signal = new AbortController().signal
) => session.sendTurn({ turnId: 't1', message: 'Who makes it?', history: [], signal });

describe('agentBuilderTarget', () => {
  it('sends one turn and reads the reply, steps, usage and trace ids from the stored round', async () => {
    const client = createClient();
    const session = await startSession(client);

    const result = await sendTurn(session);

    expect(client.createConversation).toHaveBeenCalledWith({
      agentId: 'agent-1',
      title: 'eval example-1 / default / rep 0',
    });
    expect(client.startTurn).toHaveBeenCalledTimes(1);
    expect(client.startTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: 'agent-1',
        conversationId: 'conv-1',
        input: 'Who makes it?',
        executionId: 'exec-1',
      })
    );
    expect(client.followExecution).not.toHaveBeenCalled();
    expect(client.getConversation).toHaveBeenCalledWith('conv-1');
    expect(session.targetConversationId).toBe('conv-1');
    expect(result).toEqual({
      status: 'completed',
      reply: 'Elastic.',
      steps: completedRound.steps,
      traceIds: completedRound.trace_id,
      prompts: [],
      usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 5 },
    });
  });

  it('follows the turn when the stream drops, without starting it again', async () => {
    const client = createClient({
      startTurn: jest.fn().mockResolvedValue({ eventCount: 3 }),
      followExecution: jest
        .fn()
        .mockResolvedValueOnce({ eventCount: 5 })
        .mockResolvedValueOnce({ terminal: 'round_complete', eventCount: 7 }),
    });
    const session = await startSession(client);

    const result = await sendTurn(session);

    expect(client.startTurn).toHaveBeenCalledTimes(1);
    expect(client.followExecution).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ since: 3 })
    );
    expect(client.followExecution).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ since: 5 })
    );
    expect(result.status).toBe('completed');
  });

  it('follows the original turn when Agent Builder rejects a repeated request', async () => {
    const client = createClient({
      startTurn: jest.fn().mockRejectedValue(httpError(400, ALREADY_EXISTS_MESSAGE)),
    });
    const session = await startSession(client);

    const result = await sendTurn(session);

    expect(client.startTurn).toHaveBeenCalledTimes(1);
    expect(client.followExecution).toHaveBeenCalledWith(
      expect.objectContaining({ executionId: 'exec-1', since: 0 })
    );
    expect(result.status).toBe('completed');
  });

  it('follows a turn whose request failed before a response arrived', async () => {
    const client = createClient({
      startTurn: jest.fn().mockRejectedValue(new Error('socket hang up')),
    });
    const session = await startSession(client);

    const result = await sendTurn(session);

    expect(client.startTurn).toHaveBeenCalledTimes(1);
    expect(client.followExecution).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('completed');
  });

  it('records other HTTP errors as a failed turn without following or resending', async () => {
    const client = createClient({
      startTurn: jest.fn().mockRejectedValue(httpError(403, 'Forbidden')),
    });
    const session = await startSession(client);

    const result = await sendTurn(session);

    expect(client.startTurn).toHaveBeenCalledTimes(1);
    expect(client.followExecution).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: 'failed', error: 'Forbidden', traceIds: [] });
  });

  it('gives up after the reconnect limit', async () => {
    const client = createClient({
      startTurn: jest.fn().mockResolvedValue({ eventCount: 1 }),
      followExecution: jest.fn().mockResolvedValue({ eventCount: 1 }),
    });
    const session = await startSession(client, { maxReconnects: 2 });

    const result = await sendTurn(session);

    expect(client.followExecution).toHaveBeenCalledTimes(2);
    expect(client.startTurn).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('Lost the connection'),
    });
  });

  it('aborts a turn that passes its deadline', async () => {
    const controller = new AbortController();
    const client = createClient({
      startTurn: jest.fn().mockImplementation(
        ({ signal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')));
          })
      ),
    });
    const session = await startSession(client);

    const pending = sendTurn(session, controller.signal);
    controller.abort();
    const result = await pending;

    expect(client.abortExecution).toHaveBeenCalledWith('exec-1');
    expect(client.startTurn).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      status: 'aborted',
      error: 'The turn passed its deadline',
      traceIds: completedRound.trace_id,
    });
  });

  it('records Agent Builder errors and interruptions', async () => {
    const erroring = createClient({
      startTurn: jest
        .fn()
        .mockResolvedValue({
          terminal: 'error',
          error: { message: 'model failed' },
          eventCount: 2,
        }),
    });
    expect(await sendTurn(await startSession(erroring))).toMatchObject({
      status: 'failed',
      error: 'model failed',
    });

    const interrupted = createClient({
      startTurn: jest.fn().mockResolvedValue({ terminal: 'round_interrupted', eventCount: 2 }),
    });
    expect((await sendTurn(await startSession(interrupted))).status).toBe('aborted');
  });

  it('returns the prompts the agent is waiting on', async () => {
    const prompt = { id: 'p1', type: 'confirmation' };
    const client = createClient({
      getConversation: jest.fn().mockResolvedValue({
        rounds: [{ status: 'awaiting_prompt', pending_prompts: [prompt], trace_id: 'abc' }],
      }),
    });
    const session = await startSession(client);

    const result = await sendTurn(session);

    expect(result.prompts).toEqual([prompt]);
    expect(result.traceIds).toEqual(['abc']);
  });

  it('sends prompt answers instead of a new message', async () => {
    const client = createClient();
    const session = await startSession(client);

    await session.sendTurn({
      turnId: 't2',
      message: 'yes',
      promptResponses: { p1: { allow: true } },
      history: [],
      signal: new AbortController().signal,
    });

    expect(client.startTurn).toHaveBeenCalledWith(
      expect.objectContaining({ promptResponses: { p1: { allow: true } } })
    );
  });
});
