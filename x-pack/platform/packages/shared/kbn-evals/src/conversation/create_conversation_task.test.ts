/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Example } from '../types';
import { createConversationTask } from './create_conversation_task';
import { reactive } from './user_policies';
import type {
  ConversationTarget,
  ConversationTurnRequest,
  ConversationTurnResult,
} from './targets/types';

const RUN_KEY = {
  execution_id: 'exec-1',
  experiment_id: 'experiment-1',
  dataset_id: 'dataset-1',
  model: 'model-a',
  example_id: 'example-1',
  repetition: 1,
};
const CONTEXT = { exampleIndex: 0, repetition: 1, runKey: RUN_KEY };

const sessionsThenQuestion: Example = {
  id: 'example-1',
  input: {
    conversations: [
      {
        id: 'session-1',
        turns: [
          { id: 's1-t1', message: 'My name is Ana.', reference_reply: 'Nice to meet you, Ana.' },
          { id: 's1-t2', message: 'I work on checkout.' },
        ],
      },
      { id: 'question', turns: [{ id: 'q1', message: 'Who works on checkout?' }] },
    ],
    seeding_data: {
      history_ref: 'checkout/initial.json',
      turns: [{ id: 'q1', history_ref: 'checkout/change.json' }],
    },
  },
  output: { expected: 'Ana', turns: [{ id: 'q1', expected: 'Ana' }] },
};

type Responder = (
  request: ConversationTurnRequest & { conversationId: string }
) => Partial<ConversationTurnResult> | Promise<Partial<ConversationTurnResult>>;

const createTarget = (respond: Responder = ({ message }) => ({ reply: `re: ${message}` })) => {
  const requests: Array<ConversationTurnRequest & { conversationId: string }> = [];
  const startConversation = jest.fn(async ({ conversationId }: { conversationId: string }) => ({
    targetConversationId: `target-${conversationId}`,
    sendTurn: async (request: ConversationTurnRequest): Promise<ConversationTurnResult> => {
      requests.push({ ...request, conversationId });
      const result = await respond({ ...request, conversationId });
      return {
        status: 'completed',
        steps: [],
        traceIds: [`trace-${request.turnId}-${requests.length}`],
        prompts: [],
        ...result,
      };
    },
  }));
  const target: ConversationTarget = { name: 'fake', mode: 'live', startConversation };
  return { target, requests, startConversation };
};

const turnIds = (transcript: Awaited<ReturnType<ReturnType<typeof createConversationTask>>>) =>
  transcript.conversations.flatMap(({ turns }) => turns.map(({ id }) => id));

describe('createConversationTask', () => {
  it('runs sessions and then a question with scripted turns and hooks', async () => {
    const { target, requests, startConversation } = createTarget();
    const calls: string[] = [];
    const hooks = {
      beforeExample: jest.fn(() => calls.push('beforeExample')),
      beforeConversation: jest.fn(({ conversationId }) =>
        calls.push(`beforeConversation:${conversationId}`)
      ),
      beforeTurn: jest.fn(({ turnId }) => calls.push(`beforeTurn:${turnId}`)),
      afterExample: jest.fn(() => calls.push('afterExample')),
    };

    const transcript = await createConversationTask({ target, hooks })(
      sessionsThenQuestion,
      CONTEXT
    );

    expect(calls).toEqual([
      'beforeExample',
      'beforeConversation:session-1',
      'beforeTurn:s1-t1',
      'beforeTurn:s1-t2',
      'beforeConversation:question',
      'beforeTurn:q1',
      'afterExample',
    ]);
    expect(hooks.beforeExample).toHaveBeenCalledWith(
      expect.objectContaining({
        runKey: RUN_KEY,
        seedingData: expect.objectContaining({ history_ref: 'checkout/initial.json' }),
      })
    );
    expect(hooks.beforeTurn).toHaveBeenLastCalledWith(
      expect.objectContaining({
        turnId: 'q1',
        seeding: { id: 'q1', history_ref: 'checkout/change.json' },
      })
    );
    expect(startConversation).toHaveBeenCalledWith({ runKey: RUN_KEY, conversationId: 'question' });
    expect(requests.map(({ conversationId, history }) => [conversationId, history.length])).toEqual(
      [
        ['session-1', 0],
        ['session-1', 1],
        ['question', 0],
      ]
    );
    expect(requests[1].history[0]).toEqual({
      turnId: 's1-t1',
      message: 'My name is Ana.',
      reply: 're: My name is Ana.',
      referenceReply: 'Nice to meet you, Ana.',
    });
    expect(transcript.failure).toBeUndefined();
    expect(
      transcript.conversations.map(({ id, target_conversation_id: targetId }) => [id, targetId])
    ).toEqual([
      ['session-1', 'target-session-1'],
      ['question', 'target-question'],
    ]);
    expect(transcript.conversations[1].turns[0]).toMatchObject({
      id: 'q1',
      index: 2,
      conversation_id: 'question',
      message: 'Who works on checkout?',
      reply: 're: Who works on checkout?',
      trace_ids: ['trace-q1-3'],
      status: 'completed',
    });
  });

  it('passes the hooks the transcript after the example', async () => {
    const { target } = createTarget();
    const afterExample = jest.fn();

    const transcript = await createConversationTask({ target, hooks: { afterExample } })(
      sessionsThenQuestion,
      CONTEXT
    );

    expect(afterExample).toHaveBeenCalledWith(expect.objectContaining({ transcript }));
  });

  describe('failures', () => {
    it('records a setup failure and still runs afterExample', async () => {
      const { target, requests } = createTarget();
      const afterExample = jest.fn();

      const transcript = await createConversationTask({
        target,
        hooks: {
          beforeExample: () => {
            throw new Error('index missing');
          },
          afterExample,
        },
      })(sessionsThenQuestion, CONTEXT);

      expect(transcript).toEqual({
        conversations: [],
        failure: { phase: 'setup', message: 'index missing' },
      });
      expect(requests).toHaveLength(0);
      expect(afterExample).toHaveBeenCalled();
    });

    it('records an agent call failure with the turns that completed', async () => {
      const { target, requests } = createTarget(({ turnId, message }) =>
        turnId === 's1-t2' ? { status: 'failed', error: 'HTTP 502' } : { reply: message }
      );

      const transcript = await createConversationTask({ target })(sessionsThenQuestion, CONTEXT);

      expect(turnIds(transcript)).toEqual(['s1-t1', 's1-t2']);
      expect(transcript.conversations[0].turns[1]).toMatchObject({
        status: 'failed',
        metadata: { error: 'HTTP 502' },
      });
      expect(transcript.failure).toEqual({
        phase: 'agent_call',
        message: 'HTTP 502',
        conversation_id: 'session-1',
        turn_id: 's1-t2',
      });
      expect(requests).toHaveLength(2);
    });

    it('records a target that throws as a failed turn', async () => {
      const { target } = createTarget(() => {
        throw new Error('socket closed');
      });

      const transcript = await createConversationTask({ target })(sessionsThenQuestion, CONTEXT);

      expect(transcript.conversations[0].turns[0]).toMatchObject({ status: 'failed' });
      expect(transcript.failure).toMatchObject({ phase: 'agent_call', message: 'socket closed' });
    });

    it('records a failure choosing the next message', async () => {
      const { target } = createTarget();
      const userPolicy = reactive(({ history }) => {
        if (history.length === 1) throw new Error('policy broke');
        return { id: `t${history.length}`, message: 'hi' };
      });

      const transcript = await createConversationTask({ target, userPolicy })(
        sessionsThenQuestion,
        CONTEXT
      );

      expect(turnIds(transcript)).toEqual(['t0']);
      expect(transcript.failure).toEqual({
        phase: 'next_message',
        message: 'policy broke',
        conversation_id: 'session-1',
      });
    });

    it('rejects repeated turn ids from a reactive policy', async () => {
      const { target } = createTarget();

      const transcript = await createConversationTask({
        target,
        userPolicy: reactive(() => ({ id: 'same', message: 'hi' })),
      })(sessionsThenQuestion, CONTEXT);

      expect(transcript.failure).toMatchObject({
        phase: 'next_message',
        message: expect.stringContaining('repeated turn id "same"'),
      });
    });

    it('rejects ids too long to store before sending anything', async () => {
      const longId = 'x'.repeat(257);
      const { target, requests } = createTarget();

      const longTurn = await createConversationTask({
        target,
        userPolicy: reactive(() => ({ id: longId, message: 'hi' })),
      })(sessionsThenQuestion, CONTEXT);
      const longConversation = await createConversationTask({ target })(
        { input: { conversations: [{ id: longId, turns: [{ id: 't1', message: 'hi' }] }] } },
        CONTEXT
      );

      expect(requests).toEqual([]);
      expect(longTurn.failure).toMatchObject({
        phase: 'next_message',
        message: expect.stringContaining('too long to store'),
      });
      expect(longConversation).toEqual({
        conversations: [],
        failure: { phase: 'setup', message: 'A conversation id is empty or too long to store' },
      });

      const laterTurn = await createConversationTask({ target })(
        {
          input: {
            turns: [
              { id: 't1', message: 'hi' },
              { id: longId, message: 'bye' },
            ],
          },
        },
        CONTEXT
      );
      expect(requests).toEqual([]);
      expect(laterTurn.failure).toEqual({
        phase: 'setup',
        message: 'A turn id is empty or too long to store',
      });
    });

    it('rejects more conversations than a transcript holds before sending anything', async () => {
      const { target, requests } = createTarget();
      const conversations = Array.from({ length: 51 }, (_, index) => ({
        id: `c${index}`,
        turns: [{ id: `t${index}`, message: 'hi' }],
      }));

      const transcript = await createConversationTask({ target })(
        { input: { conversations } },
        CONTEXT
      );

      expect(requests).toEqual([]);
      expect(transcript).toEqual({
        conversations: [],
        failure: {
          phase: 'setup',
          message: 'A multi-turn example has 51 conversations, more than the 50 allowed',
        },
      });
    });

    it('records an afterExample failure when nothing else failed', async () => {
      const { target } = createTarget();

      const transcript = await createConversationTask({
        target,
        hooks: {
          afterExample: () => {
            throw new Error('cleanup failed');
          },
        },
      })(sessionsThenQuestion, CONTEXT);

      expect(turnIds(transcript)).toHaveLength(3);
      expect(transcript.failure).toEqual({ phase: 'teardown', message: 'cleanup failed' });
    });

    it('records examples that are not multi-turn as a setup failure', async () => {
      const { target } = createTarget();

      const transcript = await createConversationTask({ target })(
        { input: { question: 'hi' } },
        CONTEXT
      );

      expect(transcript.failure).toMatchObject({ phase: 'setup' });
    });
  });

  describe('prompts', () => {
    it('approves confirmations within the same turn', async () => {
      const { target, requests } = createTarget(({ promptResponses }) =>
        promptResponses
          ? { reply: 'Rule created.', steps: [{ type: 'tool_call' }] }
          : { prompts: [{ id: 'p1', type: 'confirmation' }], steps: [{ type: 'reasoning' }] }
      );
      const example = { input: { turns: [{ id: 't1', message: 'Create a rule.' }] } };

      const transcript = await createConversationTask({ target })(example, CONTEXT);

      expect(requests.map(({ turnId, promptResponses }) => [turnId, promptResponses])).toEqual([
        ['t1', undefined],
        ['t1', { p1: { allow: true } }],
      ]);
      expect(transcript.conversations[0].turns).toEqual([
        expect.objectContaining({
          id: 't1',
          reply: 'Rule created.',
          steps: [{ type: 'reasoning' }, { type: 'tool_call' }],
          trace_ids: ['trace-t1-1', 'trace-t1-2'],
        }),
      ]);
    });

    it('answers a question with the next scripted message, which keeps its turn id', async () => {
      const { target, requests } = createTarget(({ turnId }) =>
        turnId === 't1'
          ? {
              prompts: [
                { id: 'q', type: 'ask_user_question', questions: [{ question: 'Which index?' }] },
              ],
            }
          : { reply: 'Using logs-*.' }
      );
      const example = {
        input: {
          turns: [
            { id: 't1', message: 'Create a rule.' },
            { id: 't2', message: 'logs-*' },
          ],
        },
      };

      const transcript = await createConversationTask({ target })(example, CONTEXT);

      expect(requests[1]).toMatchObject({
        turnId: 't2',
        message: 'logs-*',
        promptResponses: { q: { answers: [{ custom: 'logs-*' }] } },
      });
      expect(transcript.conversations[0].turns[0].metadata).toMatchObject({
        pending_prompts: [expect.objectContaining({ id: 'q' })],
      });
      expect(transcript.conversations[0].turns[1]).toMatchObject({
        id: 't2',
        reply: 'Using logs-*.',
      });
    });

    it('replaces a tool call completed by an approval instead of listing it twice', async () => {
      const call = { type: 'tool_call', tool_call_id: 'c1' };
      const { target } = createTarget(({ promptResponses }) =>
        promptResponses
          ? { reply: 'Done.', steps: [{ ...call, results: ['ok'] }, { type: 'reasoning' }] }
          : { prompts: [{ id: 'p1', type: 'confirmation' }], steps: [{ ...call, results: [] }] }
      );

      const transcript = await createConversationTask({ target })(
        { input: { turns: [{ id: 't1', message: 'Create a rule.' }] } },
        CONTEXT
      );

      expect(transcript.conversations[0].turns[0].steps).toEqual([
        { ...call, results: ['ok'] },
        { type: 'reasoning' },
      ]);
    });

    it('records an approval whose trace is unknown', async () => {
      const { target, requests } = createTarget(() => {
        if (requests.length > 1) throw new Error('HTTP 502');
        return { reply: 'May I?', prompts: [{ id: 'p1', type: 'confirmation' }] };
      });

      const transcript = await createConversationTask({ target })(
        { input: { turns: [{ id: 't1', message: 'hi' }] } },
        CONTEXT
      );

      expect(transcript.conversations[0].turns[0]).toMatchObject({
        status: 'failed',
        trace_ids: ['trace-t1-1'],
        metadata: { missing_trace_rounds: 1 },
      });
    });

    it('keeps the work of a turn whose prompt answer throws', async () => {
      const { target, requests } = createTarget(() => ({
        reply: 'May I?',
        steps: [{ type: 'tool_call', tool_call_id: 'c1' }],
        usage: { inputTokens: 10, outputTokens: 2 },
        prompts: [{ id: 'p1', type: 'confirmation' }],
      }));

      const transcript = await createConversationTask({
        target,
        prompts: {
          answer: () => {
            throw new Error('No answer for p1');
          },
        },
      })({ input: { turns: [{ id: 't1', message: 'hi' }] } }, CONTEXT);

      expect(requests).toHaveLength(1);
      expect(transcript.failure).toMatchObject({
        phase: 'agent_call',
        message: 'No answer for p1',
        turn_id: 't1',
      });
      const [turn] = transcript.conversations[0].turns;
      expect(turn).toMatchObject({
        status: 'failed',
        steps: [{ type: 'tool_call', tool_call_id: 'c1' }],
        trace_ids: ['trace-t1-1'],
        metadata: { usage: { input_tokens: 10, output_tokens: 2 }, error: 'No answer for p1' },
      });
      expect(turn.metadata).not.toHaveProperty('missing_trace_rounds');
    });

    it('fails a run whose confirmations outlast the automatic approvals', async () => {
      const { target, requests } = createTarget(() => ({
        reply: 'May I?',
        prompts: [{ id: 'p1', type: 'confirmation' }],
      }));
      const turns = ['t1', 't2'].map((id) => ({ id, message: `message ${id}` }));

      const transcript = await createConversationTask({ target, maxPromptContinuations: 2 })(
        { input: { turns } },
        CONTEXT
      );

      expect(requests.map(({ turnId }) => turnId)).toEqual(['t1', 't1', 't1']);
      expect(transcript.failure).toEqual({
        phase: 'agent_call',
        message: 'The agent still asked for confirmation after 2 automatic approvals',
        conversation_id: 'default',
        turn_id: 't1',
      });
      expect(transcript.conversations[0].turns[0]).toMatchObject({
        status: 'failed',
        trace_ids: ['trace-t1-1', 'trace-t1-2', 'trace-t1-3'],
      });
    });

    it.each([
      ['a question', {}, 'ask_user_question'],
      ['a confirmation left to the suite', { prompts: { autoConfirm: false } }, 'confirmation'],
    ])('completes a run that ends with %s', async (_, options, type) => {
      const { target } = createTarget(() => ({ reply: 'Which?', prompts: [{ id: 'p1', type }] }));

      const transcript = await createConversationTask({ target, ...options })(
        { input: { turns: [{ id: 't1', message: 'Create a rule.' }] } },
        CONTEXT
      );

      expect(transcript.failure).toBeUndefined();
      expect(transcript.conversations[0].turns[0].metadata?.pending_prompts).toHaveLength(1);
    });

    it('leaves confirmations for the next message when automatic approval is off', async () => {
      const { target, requests } = createTarget(({ turnId }) =>
        turnId === 't1' ? { prompts: [{ id: 'p1', type: 'confirmation' }] } : { reply: 'done' }
      );
      const example = {
        input: {
          turns: [
            { id: 't1', message: 'Delete it.' },
            { id: 't2', message: 'Yes.' },
          ],
        },
      };

      await createConversationTask({ target, prompts: { autoConfirm: false } })(example, CONTEXT);

      expect(requests.map(({ turnId, promptResponses }) => [turnId, promptResponses])).toEqual([
        ['t1', undefined],
        ['t2', { p1: { allow: true } }],
      ]);
    });
  });

  describe('limits', () => {
    it('aborts a turn that passes its deadline', async () => {
      const { target } = createTarget(
        ({ signal }) =>
          new Promise((resolve) => {
            signal.addEventListener('abort', () =>
              resolve({ status: 'aborted', error: 'deadline' })
            );
          })
      );

      const transcript = await createConversationTask({ target, turnTimeoutMs: 10 })(
        sessionsThenQuestion,
        CONTEXT
      );

      expect(transcript.conversations[0].turns[0].status).toBe('aborted');
      expect(transcript.failure).toMatchObject({ phase: 'agent_call', turn_id: 's1-t1' });
    });

    it('stops at the example deadline', async () => {
      const { target } = createTarget(async ({ message }) => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        return { reply: message };
      });

      const transcript = await createConversationTask({ target, exampleTimeoutMs: 5 })(
        sessionsThenQuestion,
        CONTEXT
      );

      expect(turnIds(transcript).length).toBeLessThan(3);
      expect(transcript.failure).toMatchObject({ phase: 'agent_call' });
    });

    it('aborts a turn whose target replies after the time limit', async () => {
      const { target } = createTarget(async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
        return { reply: 'late', steps: [{ type: 'reasoning' }] };
      });

      const transcript = await createConversationTask({ target, turnTimeoutMs: 5 })(
        { input: { turns: [{ id: 't1', message: 'hi' }] } },
        CONTEXT
      );

      expect(transcript.conversations[0].turns[0]).toMatchObject({
        status: 'aborted',
        steps: [{ type: 'reasoning' }],
        trace_ids: ['trace-t1-1'],
      });
      expect(transcript.failure).toMatchObject({
        phase: 'agent_call',
        message: 'The turn passed its time limit',
        turn_id: 't1',
      });
    });

    it('fails when the deadline passes while choosing the next message', async () => {
      const { target } = createTarget();
      const userPolicy = reactive(async ({ history }) => {
        if (history.length === 0) return { id: 'r1', message: 'hi' };
        await new Promise((resolve) => setTimeout(resolve, 250));
        return undefined;
      });

      const transcript = await createConversationTask({
        target,
        userPolicy,
        exampleTimeoutMs: 200,
      })({ input: { turns: [{ id: 't1', message: 'hi' }] } }, CONTEXT);

      expect(turnIds(transcript)).toEqual(['r1']);
      expect(transcript.failure).toMatchObject({
        phase: 'next_message',
        message: 'The example passed its deadline',
      });
    });

    describe('with something that never settles', () => {
      beforeEach(() => {
        jest.useFakeTimers();
      });
      afterEach(() => {
        jest.useRealTimers();
      });
      const example = { input: { turns: [{ id: 't1', message: 'hi' }] } };

      it('gives up on a target after a grace period', async () => {
        const { target } = createTarget(() => new Promise(() => {}));

        const run = createConversationTask({ target, turnTimeoutMs: 1000 })(example, CONTEXT);
        await jest.advanceTimersByTimeAsync(31_000);
        const transcript = await run;

        expect(transcript.conversations[0].turns[0].status).toBe('aborted');
        expect(transcript.failure).toMatchObject({
          phase: 'agent_call',
          message: 'The turn passed its time limit and the target did not stop',
        });
      });

      it.each([
        ['beforeExample', 'setup'],
        ['beforeConversation', 'setup'],
        ['beforeTurn', 'setup'],
        ['startConversation', 'agent_call'],
      ])('gives up on %s at the example deadline and still cleans up', async (step, phase) => {
        const { target, requests } = createTarget();
        const never = () => new Promise<never>(() => {});
        const afterExample = jest.fn();

        const run = createConversationTask({
          target: step === 'startConversation' ? { ...target, startConversation: never } : target,
          hooks: { afterExample, ...(step === 'startConversation' ? {} : { [step]: never }) },
          exampleTimeoutMs: 1000,
        })(example, CONTEXT);
        await jest.advanceTimersByTimeAsync(1000);

        expect((await run).failure).toMatchObject({
          phase,
          message: 'The example passed its deadline',
        });
        expect(requests).toEqual([]);
        expect(afterExample).toHaveBeenCalledTimes(1);
      });

      it('gives cleanup its own time limit', async () => {
        const { target } = createTarget();

        const run = createConversationTask({
          target,
          hooks: { afterExample: () => new Promise(() => {}) },
          exampleTimeoutMs: 1000,
        })(example, CONTEXT);
        await jest.advanceTimersByTimeAsync(5 * 60 * 1000);
        const transcript = await run;

        expect(transcript.conversations[0].turns[0].status).toBe('completed');
        expect(transcript.failure).toEqual({
          phase: 'teardown',
          message: 'afterExample passed its time limit',
        });
      });

      it('gives up on choosing the next message at the example deadline', async () => {
        const { target } = createTarget();
        const userPolicy = reactive(() => new Promise(() => {}));

        const run = createConversationTask({ target, userPolicy, exampleTimeoutMs: 1000 })(
          example,
          CONTEXT
        );
        await jest.advanceTimersByTimeAsync(1000);

        expect((await run).failure).toMatchObject({
          phase: 'next_message',
          message: 'The example passed its deadline',
        });
      });
    });

    it('stores usage in snake case and marks fixed-history turns', async () => {
      const { target } = createTarget(() => ({
        reply: 'ok',
        usage: { inputTokens: 5, outputTokens: 2 },
      }));

      const transcript = await createConversationTask({
        target: { ...target, mode: 'fixed_history' },
      })({ input: { turns: [{ id: 't1', message: 'hi' }] } }, CONTEXT);

      expect(transcript.conversations[0].turns[0].metadata).toEqual({
        usage: { input_tokens: 5, output_tokens: 2 },
        history_mode: 'fixed_history',
      });
    });

    it('never runs more turns than a transcript holds', async () => {
      const { target } = createTarget();
      const userPolicy = reactive(({ history }) => ({ id: `r${history.length}`, message: 'hi' }));

      const transcript = await createConversationTask({ target, userPolicy, maxTurns: 300 })(
        { input: { turns: [{ id: 't1', message: 'hi' }] } },
        CONTEXT
      );

      expect(turnIds(transcript)).toHaveLength(200);
      expect(transcript.failure).toMatchObject({ phase: 'next_message' });
    });

    it('records reaching the maximum number of turns early as a failure', async () => {
      const { target } = createTarget();

      const transcript = await createConversationTask({ target, maxTurns: 2 })(
        sessionsThenQuestion,
        CONTEXT
      );

      expect(turnIds(transcript)).toEqual(['s1-t1', 's1-t2']);
      expect(transcript.failure).toEqual({
        phase: 'next_message',
        message: 'The example reached its limit of 2 turns before its conversations ended',
        conversation_id: 'question',
        turn_id: 'q1',
      });
    });

    it('completes when the conversations end exactly at the maximum', async () => {
      const { target } = createTarget();

      const transcript = await createConversationTask({ target, maxTurns: 3 })(
        sessionsThenQuestion,
        CONTEXT
      );

      expect(turnIds(transcript)).toHaveLength(3);
      expect(transcript.failure).toBeUndefined();
    });

    it('runs every scripted turn of an example longer than the default maximum', async () => {
      const { target } = createTarget();
      const turns = Array.from({ length: 60 }, (_, index) => ({ id: `t${index}`, message: 'hi' }));

      const transcript = await createConversationTask({ target })({ input: { turns } }, CONTEXT);

      expect(turnIds(transcript)).toHaveLength(60);
      expect(transcript.failure).toBeUndefined();
    });
  });

  it('never shows a reactive policy expected answers or reference replies', async () => {
    const { target } = createTarget();
    const nextTurn = jest.fn(({ history }) =>
      history.length === 0 ? { id: 'r1', message: 'hello' } : undefined
    );

    await createConversationTask({ target, userPolicy: reactive(nextTurn) })(
      sessionsThenQuestion,
      CONTEXT
    );

    const [context] = nextTurn.mock.calls[0];
    expect(Object.keys(context).sort()).toEqual([
      'conversationId',
      'history',
      'pendingPrompts',
      'runKey',
      'scriptedTurns',
    ]);
    expect(context.scriptedTurns).toEqual([
      { id: 's1-t1', message: 'My name is Ana.' },
      { id: 's1-t2', message: 'I work on checkout.' },
    ]);
    expect(JSON.stringify(nextTurn.mock.calls)).not.toContain('Nice to meet you');
  });

  it('builds a run key when the executor passes no context', async () => {
    const { target, startConversation } = createTarget();

    await createConversationTask({ target })(sessionsThenQuestion);

    expect(startConversation).toHaveBeenCalledWith(
      expect.objectContaining({
        runKey: {
          execution_id: 'unknown',
          experiment_id: 'unknown',
          dataset_id: 'unknown',
          model: 'fake',
          example_id: 'example-1',
          repetition: 0,
        },
      })
    );
  });
});
