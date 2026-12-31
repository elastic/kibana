/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AgentBuilderClient,
  AgentBuilderExecutionsClient,
} from '../../utils/agent_builder_client';

import { agentBuilderTarget } from './agent_builder_target';

type TargetClient = AgentBuilderClient & AgentBuilderExecutionsClient;

const RUN_KEY = {
  execution_id: 'exec',
  experiment_id: 'experiment',
  dataset_id: 'dataset',
  model: 'model',
  example_id: 'example-1',
  repetition: 0,
};
const ALREADY_EXISTS_MESSAGE =
  '[POST http://localhost:5601/api/agent_builder/converse/async] 400 Bad Request -- {"statusCode":400,"error":"Bad Request","message":"Execution with id exec-1 already exists"}';

const httpError = (status: number, message: string) =>
  Object.assign(new Error(message), { status });

const completedRound = {
  id: 'round-1',
  status: 'completed',
  response: { message: 'Elastic.' },
  steps: [{ type: 'tool_call', tool_id: 'search' }],
  trace_id: ['0af7651916cd43dd8448eb211c80319c', '1bf7651916cd43dd8448eb211c80319d'],
  model_usage: { input_tokens: 100, output_tokens: 20, cached_input_tokens: 5 },
};

const createClient = (overrides: Partial<TargetClient> = {}) => {
  const client = {
    createConversation: jest.fn().mockResolvedValue({ id: 'conv-1' }),
    getConversation: jest.fn().mockResolvedValue({ rounds: [{}, completedRound] }),
    startTurn: jest.fn().mockResolvedValue({ terminal: 'round_complete', eventCount: 4 }),
    followExecution: jest.fn().mockResolvedValue({ terminal: 'round_complete', eventCount: 6 }),
    abortExecution: jest.fn().mockResolvedValue(undefined),
    converse: jest.fn(),
    ...overrides,
  };
  return client as jest.Mocked<TargetClient>;
};

const startSession = async (client: TargetClient, options = {}) => {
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

  it("shortens a long example id to fit Agent Builder's title limit", async () => {
    const client = createClient();
    const target = agentBuilderTarget({ client, agentId: 'agent-1' });

    await target.startConversation({
      runKey: { ...RUN_KEY, example_id: 'x'.repeat(1024) },
      conversationId: 'default',
    });

    const [{ title }] = client.createConversation.mock.calls[0];
    expect(title).toHaveLength(500);
    expect(title).toMatch(/^eval x+ \/ default \/ rep 0$/);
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
    expect(client.followExecution).toHaveBeenCalledTimes(2);
    expect(client.followExecution).toHaveBeenCalledWith({
      executionId: 'exec-1',
      signal: expect.anything(),
    });
    expect(result.status).toBe('completed');
  });

  it('follows a turn whose stream dropped after round_complete until it is stored', async () => {
    const client = createClient({
      startTurn: jest
        .fn()
        .mockResolvedValue({ terminal: 'round_complete', dropped: true, eventCount: 4 }),
    });
    const session = await startSession(client);

    const result = await sendTurn(session);

    expect(client.followExecution).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('completed');
  });

  it('keeps following a long turn while each reconnect makes progress', async () => {
    const client = createClient({
      startTurn: jest.fn().mockResolvedValue({ dropped: true, eventCount: 1 }),
      followExecution: jest
        .fn()
        .mockResolvedValueOnce({ dropped: true, eventCount: 2 })
        .mockResolvedValueOnce({ dropped: true, eventCount: 3 })
        .mockResolvedValueOnce({ dropped: true, eventCount: 4 })
        .mockResolvedValueOnce({ terminal: 'round_complete', eventCount: 5 }),
    });
    const session = await startSession(client, { maxReconnects: 1 });

    const result = await sendTurn(session);

    expect(client.followExecution).toHaveBeenCalledTimes(4);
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
      expect.objectContaining({ executionId: 'exec-1' })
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

  it('follows a turn whose start returned a gateway error', async () => {
    const client = createClient({
      startTurn: jest.fn().mockRejectedValue(httpError(502, 'Bad Gateway')),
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

  it('gives up and aborts the turn after reconnects in a row make no progress', async () => {
    const client = createClient({
      startTurn: jest.fn().mockResolvedValue({ dropped: true, eventCount: 1 }),
      followExecution: jest.fn().mockResolvedValue({ dropped: true, eventCount: 1 }),
    });
    const session = await startSession(client, { maxReconnects: 2 });

    const result = await sendTurn(session);

    // The first reconnect makes progress; the next two don't.
    expect(client.followExecution).toHaveBeenCalledTimes(3);
    expect(client.startTurn).toHaveBeenCalledTimes(1);
    expect(client.abortExecution).toHaveBeenCalledWith('exec-1');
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

  it('records a turn error once following the execution repeats it', async () => {
    const failed = { terminal: 'error', error: { message: 'model failed' }, eventCount: 2 };
    const client = createClient({
      startTurn: jest.fn().mockResolvedValue(failed),
      followExecution: jest.fn().mockResolvedValue(failed),
    });

    const result = await sendTurn(await startSession(client));

    expect(client.followExecution).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ status: 'failed', error: 'model failed' });
  });

  it("keeps following when the follower reports an error of its own, such as an execution it can't find yet", async () => {
    const client = createClient({
      startTurn: jest.fn().mockRejectedValue(new Error('fetch failed')),
      followExecution: jest
        .fn()
        .mockResolvedValueOnce({
          terminal: 'error',
          error: { code: 'internalError', message: 'Execution exec-1 not found' },
          eventCount: 1,
        })
        .mockResolvedValueOnce({ terminal: 'round_complete', eventCount: 4 }),
    });

    const result = await sendTurn(await startSession(client));

    expect(client.followExecution).toHaveBeenCalledTimes(2);
    expect(result.status).toBe('completed');
  });

  it('keeps following an execution that is not found yet until it appears', async () => {
    const notFound = {
      terminal: 'error',
      error: { code: 'internalError', message: 'Execution exec-1 not found' },
      eventCount: 1,
    };
    const client = createClient({
      startTurn: jest.fn().mockRejectedValue(new Error('fetch failed')),
      followExecution: jest
        .fn()
        .mockResolvedValueOnce(notFound)
        .mockResolvedValueOnce(notFound)
        .mockResolvedValueOnce({ terminal: 'round_complete', eventCount: 4 }),
    });

    const result = await sendTurn(await startSession(client));

    expect(client.followExecution).toHaveBeenCalledTimes(3);
    expect(result.status).toBe('completed');
  });

  it('gives up on an execution that never appears after the reconnect budget', async () => {
    const client = createClient({
      startTurn: jest.fn().mockRejectedValue(new Error('fetch failed')),
      followExecution: jest.fn().mockResolvedValue({
        terminal: 'error',
        error: { code: 'internalError', message: 'Execution exec-1 not found' },
        eventCount: 1,
      }),
    });

    const result = await sendTurn(await startSession(client, { maxReconnects: 2 }));

    // The first read makes progress; the next two don't.
    expect(client.followExecution).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('(last error: Execution exec-1 not found)'),
    });
  });

  it('confirms a turn error even with no reconnects allowed', async () => {
    const interrupted = {
      terminal: 'error',
      error: { code: 'requestAborted', message: 'request was aborted' },
      eventCount: 2,
    };
    const client = createClient({
      startTurn: jest.fn().mockResolvedValue(interrupted),
      followExecution: jest.fn().mockResolvedValue(interrupted),
    });

    const result = await sendTurn(await startSession(client, { maxReconnects: 0 }));

    expect(client.followExecution).toHaveBeenCalledTimes(1);
    expect(client.abortExecution).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: 'aborted', error: 'The turn was interrupted' });
  });

  it('records an interrupted turn as aborted', async () => {
    const interrupted = {
      terminal: 'error',
      error: { code: 'requestAborted', message: 'request was aborted' },
      eventCount: 2,
    };
    const client = createClient({
      startTurn: jest.fn().mockResolvedValue(interrupted),
      followExecution: jest.fn().mockResolvedValue(interrupted),
    });

    expect(await sendTurn(await startSession(client))).toMatchObject({
      status: 'aborted',
      error: 'The turn was interrupted',
    });
  });

  it("doesn't give a failed turn the previous turn's round", async () => {
    const client = createClient({
      getConversation: jest.fn().mockResolvedValue({ rounds: [completedRound] }),
      startTurn: jest
        .fn()
        .mockResolvedValueOnce({ terminal: 'round_complete', eventCount: 4 })
        .mockRejectedValueOnce(new Error('fetch failed')),
      followExecution: jest.fn().mockRejectedValue(new Error('Execution exec-1 not found')),
    });
    const session = await startSession(client, { maxReconnects: 1 });

    expect((await sendTurn(session)).traceIds).toEqual(completedRound.trace_id);
    const failed = await sendTurn(session);

    expect(failed).toEqual({
      status: 'failed',
      error: expect.stringContaining('Lost the connection'),
      steps: [],
      traceIds: [],
      prompts: [],
    });
  });

  it('reports only what a turn that answers a prompt changed in the resumed round', async () => {
    const lookup = { type: 'tool_call', tool_call_id: 'c1', tool_id: 'find', results: ['rule-1'] };
    const pendingDelete = { type: 'tool_call', tool_call_id: 'c2', tool_id: 'delete', results: [] };
    const paused = {
      id: 'round-1',
      status: 'awaiting_prompt',
      pending_prompts: [{ id: 'p1', type: 'confirmation' }],
      steps: [lookup, pendingDelete],
      trace_id: 'trace-1',
      model_usage: { input_tokens: 100, output_tokens: 10 },
    };
    // On resume Agent Builder fills the confirmed call's results in place.
    const confirmedDelete = { ...pendingDelete, results: ['deleted'] };
    const summary = { type: 'reasoning', reasoning: 'Done' };
    // Unchanged steps can come back from storage with their keys in another order.
    const reorderedLookup = {
      results: lookup.results,
      tool_id: lookup.tool_id,
      tool_call_id: lookup.tool_call_id,
      type: lookup.type,
    };
    const resumed = {
      id: 'round-1',
      status: 'completed',
      response: { message: 'Deleted.' },
      steps: [reorderedLookup, confirmedDelete, summary],
      trace_id: ['trace-1', 'trace-2'],
      model_usage: { input_tokens: 250, output_tokens: 30 },
    };
    const client = createClient({
      getConversation: jest
        .fn()
        .mockResolvedValueOnce({ rounds: [paused] })
        .mockResolvedValueOnce({ rounds: [resumed] }),
    });
    const session = await startSession(client);

    await sendTurn(session);
    const answered = await session.sendTurn({
      turnId: 't2',
      message: '',
      promptResponses: { p1: { allow: true } },
      history: [],
      signal: new AbortController().signal,
    });

    expect(answered).toEqual({
      status: 'completed',
      reply: 'Deleted.',
      steps: [confirmedDelete, summary],
      traceIds: ['trace-2'],
      prompts: [],
      usage: { inputTokens: 150, outputTokens: 20, cachedInputTokens: undefined },
    });
  });

  it.each([
    ['repeats the trace of the paused round', ['trace-1', 'trace-1'], ['trace-1']],
    ['adds no trace', ['trace-1'], []],
  ])('reports what a resumed round appended when it %s', async (_, traceId, expected) => {
    const paused = {
      id: 'round-1',
      status: 'awaiting_prompt',
      pending_prompts: [{ id: 'p1', type: 'confirmation' }],
      steps: [],
      trace_id: 'trace-1',
    };
    const resumed = { id: 'round-1', status: 'completed', steps: [], trace_id: traceId };
    const client = createClient({
      getConversation: jest
        .fn()
        .mockResolvedValueOnce({ rounds: [paused] })
        .mockResolvedValueOnce({ rounds: [resumed] }),
    });
    const session = await startSession(client);

    await sendTurn(session);

    const answered = await session.sendTurn({
      turnId: 't1',
      message: '',
      promptResponses: { p1: { allow: true } },
      history: [],
      signal: new AbortController().signal,
    });

    expect(answered).toMatchObject({ status: 'completed', traceIds: expected });
  });

  it("records a finished turn whose stored round can't be read as failed", async () => {
    const client = createClient({
      getConversation: jest.fn().mockRejectedValue(new Error('Service Unavailable')),
    });
    const session = await startSession(client);

    expect(await sendTurn(session)).toEqual({
      status: 'failed',
      error: 'Execution exec-1 finished but its stored round could not be read',
      steps: [],
      traceIds: [],
      prompts: [],
    });
  });

  it('returns the prompts the agent is waiting on', async () => {
    const prompt = { id: 'p1', type: 'confirmation' };
    const client = createClient({
      getConversation: jest.fn().mockResolvedValue({
        rounds: [
          { id: 'round-1', status: 'awaiting_prompt', pending_prompts: [prompt], trace_id: 'abc' },
        ],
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
