/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KbnClient } from '@kbn/kbn-client';
import type { SomeDevLog } from '@kbn/some-dev-log';
import { EvaluatorApiClient } from './evaluator_api_client';
import { withScope } from '../evaluators/with_scope';
import { evaluateTranscript } from '../kibana_evals_executor/evaluate_transcript';

describe('EvaluatorApiClient', () => {
  it('exposes the evaluator version returned by the evaluate API', async () => {
    const request = jest.fn().mockResolvedValue({
      data: {
        results: [
          {
            status: 'ok',
            evaluator: { name: 'tone', version: '1.2.0', kind: 'llm' },
            scores: [{ name: 'tone', score: 0.8 }],
          },
        ],
      },
    });
    const client = new EvaluatorApiClient(
      { request } as unknown as KbnClient,
      { error: jest.fn() } as unknown as SomeDevLog
    );
    const [evaluator] = client.toEvaluators([
      { name: 'tone', kind: 'LLM', direction: 'maximize', connectorId: 'connector-1' },
    ]);

    expect(evaluator.getVersion?.()).toBeUndefined();

    await evaluator.evaluate({
      input: {},
      output: { traceId: '1234567890abcdef1234567890abcdef' },
      expected: null,
      metadata: null,
    });

    expect(evaluator.getVersion?.()).toBe('1.2.0');
  });

  describe('multi-turn transcripts', () => {
    const TRACE_1 = '1234567890abcdef1234567890abcde1';
    const TRACE_2 = '1234567890abcdef1234567890abcde2';
    const transcript = {
      conversations: [
        {
          id: 'default',
          turns: [
            {
              id: 't1',
              index: 0,
              conversation_id: 'default',
              message: 'hi',
              reply: 'hello',
              trace_ids: [TRACE_1],
              status: 'completed' as const,
              steps: [{ type: 'tool_call' }],
            },
            {
              id: 't2',
              index: 1,
              conversation_id: 'default',
              message: 'and?',
              trace_ids: [],
              status: 'failed' as const,
            },
            {
              id: 't3',
              index: 2,
              conversation_id: 'default',
              message: 'bye',
              reply: 'bye',
              trace_ids: [TRACE_2],
              status: 'completed' as const,
            },
          ],
        },
      ],
    };
    const expected = {
      expected: 'whole',
      rubrics: ['Be polite'],
      turns: [{ id: 't3', expected: 'bye' }],
    };

    const createClient = (results: unknown[]) => {
      const request = jest.fn().mockResolvedValue({ data: { results } });
      const client = new EvaluatorApiClient(
        { request } as unknown as KbnClient,
        { error: jest.fn() } as unknown as SomeDevLog
      );
      return { client, request };
    };

    it('grades the transcript in one call per scope shared by every evaluator', async () => {
      const { client, request } = createClient([
        {
          status: 'ok',
          evaluator: { name: 'correctness', version: '1.0.0', kind: 'llm' },
          scores: [{ name: 'correctness', score: 0.5 }],
          scope: { scope: 'turn', combine: 'mean', name: 'correctness (per turn)' },
          turns: [
            {
              turn_id: 't1',
              conversation_id: 'default',
              turn_index: 0,
              status: 'ok',
              scores: [{ name: 'correctness', score: 1 }],
            },
            {
              turn_id: 't3',
              conversation_id: 'default',
              turn_index: 2,
              status: 'error',
              error: { message: 'no expected answer' },
            },
          ],
        },
        {
          status: 'ok',
          evaluator: { name: 'latency', version: '1.0.0', kind: 'code' },
          scores: [{ name: 'latency', score: 3 }],
        },
      ]);
      const [correctness, latency] = client.toEvaluators([
        { name: 'correctness', kind: 'LLM', direction: 'maximize', connectorId: 'c' },
        { name: 'latency', kind: 'CODE', direction: 'minimize', defaultScope: 'summed' },
      ]);
      const scope = { scope: 'turn' as const, combine: 'mean' as const };

      const graded = await correctness.evaluateTranscript!({
        input: {},
        transcript,
        expected,
        metadata: null,
        scope,
      });
      await latency.evaluateTranscript!({ input: {}, transcript, expected, metadata: null, scope });

      expect(latency.defaultScope).toBe('summed');
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][0].body.subject).toEqual({
        mode: 'multi-turn',
        turns: [
          { turn_id: 't1', conversation_id: 'default', trace_ids: [TRACE_1] },
          {
            turn_id: 't3',
            conversation_id: 'default',
            trace_ids: [TRACE_2],
            reference_data: { expected: 'bye' },
          },
        ],
        reference_data: { expected: 'whole', rubrics: ['Be polite'] },
        scope,
        transcript: {
          conversations: [
            {
              id: 'default',
              turns: transcript.conversations[0].turns.map(({ steps, ...turn }) => turn),
            },
          ],
        },
      });
      expect(graded).toEqual({
        result: { score: 0.5 },
        turnResults: [
          {
            conversationId: 'default',
            turnId: 't1',
            turnIndex: 0,
            traceIds: [TRACE_1],
            result: { score: 1 },
          },
          {
            conversationId: 'default',
            turnId: 't3',
            turnIndex: 2,
            traceIds: [TRACE_2],
            result: { score: null, label: 'error', explanation: 'no expected answer' },
          },
        ],
      });
    });

    it('names scores the way Kibana reports them', async () => {
      const { client } = createClient([
        {
          status: 'ok',
          evaluator: { name: 'correctness', version: '1.0.0', kind: 'llm' },
          scores: [{ name: 'correctness', score: 0.5 }],
          scope: { scope: 'turn', combine: 'min', name: 'correctness (per turn, lowest)' },
          turns: [],
        },
      ]);
      const [correctness] = client.toEvaluators([
        { name: 'correctness', kind: 'LLM', direction: 'maximize', connectorId: 'c' },
      ]);

      const scoped = await evaluateTranscript({
        evaluator: withScope(correctness, 'turn', { combine: 'min' }),
        example: { input: {}, output: expected },
        transcript,
        runEvaluate: jest.fn(),
      });

      expect(scoped.name).toBe('correctness (per turn, lowest)');
    });

    it('skips the call when no turn has a trace', async () => {
      const { client, request } = createClient([]);
      const [correctness] = client.toEvaluators([
        { name: 'correctness', kind: 'LLM', direction: 'maximize', connectorId: 'c' },
      ]);

      const graded = await correctness.evaluateTranscript!({
        input: {},
        transcript: { conversations: [{ id: 'default', turns: [] }] },
        expected,
        metadata: null,
        scope: { scope: 'final_turn' },
      });

      expect(request).not.toHaveBeenCalled();
      expect(graded.result).toMatchObject({ score: null, label: 'unavailable' });
    });
  });
});
