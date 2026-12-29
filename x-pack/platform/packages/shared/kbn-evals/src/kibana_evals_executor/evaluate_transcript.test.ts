/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Transcript } from '@kbn/evals-common';
import type { Evaluator, EvaluatorParams, Example } from '../types';
import { withScope } from '../evaluators/with_scope';
import {
  evaluateTranscript,
  toConversationOutput,
  toEvaluatorExpected,
  toTurnInput,
  toTurnOutput,
} from './evaluate_transcript';

const turn = (
  id: string,
  index: number,
  conversationId: string,
  traceIds: string[],
  reply = `reply ${id}`
) => ({
  id,
  index,
  conversation_id: conversationId,
  message: `message ${id}`,
  reply,
  trace_ids: traceIds,
  status: 'completed' as const,
});

const transcript: Transcript = {
  conversations: [
    { id: 'session-1', turns: [turn('s1-t1', 0, 'session-1', ['a'])] },
    {
      id: 'question',
      turns: [turn('q1', 1, 'question', ['b', 'c']), turn('q2', 2, 'question', ['d'])],
    },
  ],
};

const example: Example = {
  input: { conversations: [] },
  output: {
    expected: 'Ana works on checkout.',
    rubrics: ['Uses the name'],
    turns: [
      { id: 'q1', expected: 'Ana' },
      { id: 'q2', expected: 'checkout' },
    ],
  },
};

const createEvaluator = (
  score: (params: EvaluatorParams<Example, unknown>) => number | null,
  overrides: Partial<Evaluator> = {}
): Evaluator => ({
  name: 'groundedness',
  kind: 'LLM',
  direction: 'maximize',
  evaluate: async (params) => ({ score: score(params) }),
  ...overrides,
});

const run = (evaluator: Evaluator) => {
  const calls: Array<EvaluatorParams<Example, unknown>> = [];
  return evaluateTranscript({
    evaluator,
    example,
    transcript,
    runEvaluate: async (params) => {
      calls.push(params);
      const { id = 'conversation' } = params.output as { id?: string };
      return { result: await evaluator.evaluate(params), evaluatorTraceId: `judge-${id}` };
    },
  }).then((result) => ({ ...result, calls }));
};

const outputOf = (params: EvaluatorParams<Example, unknown>) =>
  params.output as Record<string, unknown>;

describe('evaluateTranscript', () => {
  it('grades the final turn with its own expected answer by default', async () => {
    const { name, result, evaluatorTraceId, turnResults, calls } = await run(
      createEvaluator(() => 1)
    );

    expect(name).toBe('groundedness');
    expect(result).toEqual({ score: 1 });
    expect(evaluatorTraceId).toBe('judge-q2');
    expect(turnResults).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(outputOf(calls[0])).toMatchObject({
      id: 'q2',
      traceId: 'd',
      traceIds: ['d'],
      messages: [
        { role: 'user', message: 'message q2' },
        { role: 'assistant', message: 'reply q2' },
      ],
    });
    expect(calls[0].input).toMatchObject({ question: 'message q2' });
    expect(calls[0].expected).toEqual({ expected: 'checkout', rubrics: ['Uses the name'] });
  });

  it('grades every turn and stores the average under a derived name', async () => {
    const scores: Record<string, number> = { 's1-t1': 1, q1: 0.5, q2: 0 };
    const { name, result, turnResults, calls } = await run(
      withScope(
        createEvaluator((params) => scores[outputOf(params).id as string]),
        'turn'
      )
    );

    expect(name).toBe('groundedness (per turn)');
    expect(calls.map((params) => (params.expected as { expected: unknown }).expected)).toEqual([
      null,
      'Ana',
      'checkout',
    ]);
    expect(result.score).toBe(0.5);
    expect(result.metadata).toMatchObject({
      completed: true,
      scope: { scope: 'turn', combine: 'mean' },
    });
    expect(turnResults).toEqual([
      {
        conversationId: 'session-1',
        turnId: 's1-t1',
        turnIndex: 0,
        traceIds: ['a'],
        result: { score: 1 },
        evaluatorTraceId: 'judge-s1-t1',
      },
      {
        conversationId: 'question',
        turnId: 'q1',
        turnIndex: 1,
        traceIds: ['b', 'c'],
        result: { score: 0.5 },
        evaluatorTraceId: 'judge-q1',
      },
      {
        conversationId: 'question',
        turnId: 'q2',
        turnIndex: 2,
        traceIds: ['d'],
        result: { score: 0 },
        evaluatorTraceId: 'judge-q2',
      },
    ]);
  });

  it('shows a turn only what was said before it', () => {
    const input = {
      topic: 'checkout',
      conversations: [
        { id: 'session-1', turns: [{ id: 's1-t1', message: 'm', reference_reply: 'ref s1-t1' }] },
        {
          id: 'question',
          turns: [
            { id: 'q1', message: 'm', reference_reply: 'ref q1' },
            { id: 'q2', message: 'later question', reference_reply: 'later answer' },
          ],
        },
      ],
      seeding_data: { history_ref: 'x.json', turns: [{ id: 's1-t1' }, { id: 'q2' }] },
    };
    const allTurns = transcript.conversations.flatMap(({ turns }) => turns);
    const [first, second] = allTurns;

    expect(toTurnInput(input, second, allTurns)).toEqual({
      topic: 'checkout',
      seeding_data: { history_ref: 'x.json', turns: [{ id: 's1-t1' }] },
      question: 'message q1',
      turn: { id: 'q1', conversation_id: 'question', message: 'message q1' },
      history: [
        {
          turn_id: 's1-t1',
          conversation_id: 'session-1',
          message: 'message s1-t1',
          reply: 'reply s1-t1',
        },
      ],
    });
    expect(toTurnInput(input, first, allTurns).history).toEqual([]);
    expect(toTurnInput(input, { ...second }, allTurns).history).toHaveLength(1);
    expect(toTurnInput(input, { ...first }, allTurns).history).toEqual([]);

    const fixedTurn = { ...second, metadata: { history_mode: 'fixed_history' } };
    expect(toTurnInput(input, fixedTurn, [first, fixedTurn]).history).toEqual([
      expect.objectContaining({ turn_id: 's1-t1', reply: 'ref s1-t1' }),
    ]);
  });

  it('passes the earlier turns with their steps, except in fixed-history mode', async () => {
    const { calls } = await run(createEvaluator(() => 1));
    expect(calls[0].earlierTurns?.map(({ id }) => id)).toEqual(['s1-t1', 'q1']);

    const runEvaluate = jest.fn().mockResolvedValue({ result: { score: 1 } });
    await evaluateTranscript({
      evaluator: createEvaluator(() => 1),
      example: { ...example, input: { turns: [{ id: 'q2', message: 'm' }] } },
      transcript: {
        conversations: transcript.conversations.map((conversation) => ({
          ...conversation,
          turns: conversation.turns.map((fixed) => ({
            ...fixed,
            metadata: { history_mode: 'fixed_history' },
          })),
        })),
      },
      runEvaluate,
    });
    expect(runEvaluate.mock.calls[0][0].earlierTurns).toBeUndefined();
  });

  it('counts the rounds whose trace is unknown', () => {
    const partial = { ...turn('t1', 0, 'default', ['a']), metadata: { missing_trace_rounds: 2 } };
    const untraced = turn('t2', 1, 'default', []);
    expect(toTurnOutput(partial).missingTraceRounds).toBe(2);
    expect(
      toConversationOutput({ conversations: [{ id: 'default', turns: [partial, untraced] }] })
        .missingTraceRounds
    ).toBe(3);
  });

  it('leaves a turn that failed out of the per-turn score without judging it', async () => {
    const failed: Transcript = {
      conversations: [
        {
          id: 'default',
          turns: [
            turn('t1', 0, 'default', ['a']),
            { ...turn('t2', 1, 'default', []), status: 'failed' },
          ],
        },
      ],
      failure: { phase: 'agent_call', message: 'HTTP 502', turn_id: 't2' },
    };
    const runEvaluate = jest.fn().mockResolvedValue({ result: { score: 0.8 } });

    const { result, turnResults } = await evaluateTranscript({
      evaluator: withScope(
        createEvaluator(() => 1),
        'turn'
      ),
      example,
      transcript: failed,
      runEvaluate,
    });

    expect(runEvaluate).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      score: 0.8,
      explanation: 'Average of 1 of 2 turn scores',
      metadata: { completed: false },
    });
    expect(turnResults?.[1]).toMatchObject({
      turnId: 't2',
      result: { score: null, label: 'unavailable' },
    });
  });

  it('rejects scope options that do not apply to the scope', () => {
    const evaluator = createEvaluator(() => 1);
    expect(() => withScope(evaluator, 'conversation', { combine: 'min' })).toThrow(
      "only apply to the 'turn' scope"
    );
    expect(() => withScope(evaluator, 'summed', { turns: ['q1'] })).toThrow(
      "only apply to the 'turn' scope"
    );
  });

  it('grades chosen turns combined by the lowest', async () => {
    const scores: Record<string, number> = { q1: 0.5, q2: 0.25 };
    const { name, result, turnResults } = await run(
      withScope(
        createEvaluator((params) => scores[outputOf(params).id as string]),
        'turn',
        {
          combine: 'min',
          turns: ['q1', 'q2'],
        }
      )
    );

    expect(name).toBe('groundedness (turns q1 q2, lowest)');
    expect(result.score).toBe(0.25);
    expect(result.metadata).toMatchObject({ scope: { combine: 'min', turn_ids: ['q1', 'q2'] } });
    expect(turnResults?.map(({ turnId }) => turnId)).toEqual(['q1', 'q2']);
  });

  it('reports chosen turns that do not exist as an error instead of failing the run', async () => {
    const { name, result, calls } = await run(
      withScope(
        createEvaluator(() => 1),
        'turn',
        { turns: ['q1', 'nope'] }
      )
    );

    expect(name).toBe('groundedness (turns nope q1)');
    expect(result).toEqual({
      score: null,
      label: 'error',
      explanation: 'Turns not found in the transcript: nope',
    });
    expect(calls).toHaveLength(0);
  });

  it('rejects a scope whose score name is too long when the suite sets it', () => {
    expect(() =>
      withScope(
        createEvaluator(() => 1, { name: 'x'.repeat(250) }),
        'turn'
      )
    ).toThrow('over the 256 the scores stream accepts');
  });

  it('sums trace metrics over every turn and keeps the name', async () => {
    const tokens: Record<string, number> = { 's1-t1': 100, q1: 250, q2: 50 };
    const { name, result, turnResults } = await run(
      createEvaluator((params) => tokens[outputOf(params).id as string], {
        name: 'input_tokens',
        kind: 'CODE',
        defaultScope: 'summed',
      })
    );

    expect(name).toBe('input_tokens');
    expect(result.score).toBe(400);
    expect(turnResults).toHaveLength(3);
  });

  it('reports a sum with a missing turn as incomplete', async () => {
    const { result } = await run(
      createEvaluator((params) => (outputOf(params).id === 'q1' ? null : 10), {
        name: 'latency',
        defaultScope: 'summed',
      })
    );

    expect(result).toMatchObject({ score: null, label: 'incomplete' });
  });

  it('grades the whole conversation once', async () => {
    const { name, calls } = await run(
      createEvaluator(() => 1, { name: 'knowledge_retention', defaultScope: 'conversation' })
    );

    expect(name).toBe('knowledge_retention');
    expect(calls).toHaveLength(1);
    expect(outputOf(calls[0])).toMatchObject({
      conversations: transcript.conversations,
      traceIds: ['a', 'b', 'c', 'd'],
      traceId: 'd',
    });
    expect((outputOf(calls[0]).messages as unknown[]).length).toBe(6);
    expect(calls[0].expected).toEqual({
      expected: 'Ana works on checkout.',
      rubrics: ['Uses the name'],
    });
  });

  it('names a judge moved to the conversation scope', async () => {
    const { name } = await run(
      withScope(
        createEvaluator(() => 1),
        'conversation'
      )
    );
    expect(name).toBe('groundedness (conversation)');
  });

  it('reports the final turn and the conversation of a failed run as unavailable', async () => {
    const failed: Transcript = {
      conversations: [
        {
          id: 'default',
          turns: [
            turn('t1', 0, 'default', ['a']),
            { ...turn('t2', 1, 'default', []), status: 'failed' },
          ],
        },
      ],
      failure: { phase: 'agent_call', message: 'HTTP 502', turn_id: 't2' },
    };
    const runEvaluate = jest.fn();

    const [finalTurn, conversation] = await Promise.all(
      [createEvaluator(() => 1), createEvaluator(() => 1, { defaultScope: 'conversation' })].map(
        (evaluator) => evaluateTranscript({ evaluator, example, transcript: failed, runEvaluate })
      )
    );

    expect(runEvaluate).not.toHaveBeenCalled();
    for (const { result } of [finalTurn, conversation]) {
      expect(result).toEqual({
        score: null,
        label: 'unavailable',
        explanation: 'The run failed during agent_call before its final turn completed',
      });
    }
  });

  it('still sums the turns a failed run completed', async () => {
    const failed: Transcript = {
      conversations: [{ id: 'default', turns: [turn('t1', 0, 'default', ['a'])] }],
      failure: { phase: 'next_message', message: 'policy threw' },
    };

    const { result } = await evaluateTranscript({
      evaluator: createEvaluator(() => 7, { name: 'input_tokens', defaultScope: 'summed' }),
      example,
      transcript: failed,
      runEvaluate: async (params) => ({
        result: await createEvaluator(() => 7).evaluate(params),
      }),
    });

    expect(result.score).toBe(7);
    expect(result.metadata).toMatchObject({ completed: false });
  });
});

describe('toEvaluatorExpected', () => {
  it('passes outputs without multi-turn fields as they are', () => {
    const output = { criteria: ['Creates the rule'] };
    expect(toEvaluatorExpected(output, 'final_turn', 't1')).toBe(output);
    expect(toEvaluatorExpected(output, 'turn', 't1')).toBeNull();
  });
});
