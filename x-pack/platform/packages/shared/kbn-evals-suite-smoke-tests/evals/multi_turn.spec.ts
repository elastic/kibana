/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@playwright/test';
import type { Evaluator, Transcript } from '@kbn/evals';
import {
  agentBuilderTarget,
  createConversationCoherenceEvaluator,
  createConversationTask,
  customTarget,
  evaluate,
  modelConnectorTarget,
  tags,
  withScope,
} from '@kbn/evals';
import { buildMtragDataset, MTRAG_SYSTEM_PROMPT } from './mtrag_dataset';

const replied: Evaluator = {
  name: 'Replied',
  kind: 'CODE',
  direction: 'maximize',
  evaluate: async ({ output }) => ({
    score: String((output as { reply?: string })?.reply ?? '').trim() ? 1 : 0,
  }),
};

const getTranscripts = (runs: Record<string, { output: unknown }>) =>
  Object.values(runs).map(({ output }) => output as Transcript);

evaluate.describe('kbn-evals multi-turn smoke tests', { tag: tags.stateful.classic }, () => {
  evaluate(
    'smoke tests: multi-turn fixed history with a model connector (MTRAG)',
    async ({ executorClient, inferenceClient, evaluators }) => {
      const { inputTokens } = evaluators.traceBasedEvaluators;

      const [result] = await executorClient.runExperiment(
        {
          datasets: [buildMtragDataset('smoke tests: multi-turn fixed history (MTRAG)')],
          task: createConversationTask({
            target: modelConnectorTarget({
              inferenceClient,
              mode: 'fixed_history',
              system: MTRAG_SYSTEM_PROMPT,
            }),
          }),
        },
        [
          withScope(replied, 'turn'),
          withScope({ ...evaluators.criteria([]), name: 'Criteria' }, 'turn', { combine: 'min' }),
          inputTokens,
        ]
      );

      for (const transcript of getTranscripts(result.runs)) {
        expect(transcript.failure).toBeUndefined();
        expect(transcript.conversations[0].turns.map(({ status }) => status)).toEqual([
          'completed',
          'completed',
          'completed',
        ]);
        for (const turn of transcript.conversations[0].turns) {
          expect(turn.trace_ids).toHaveLength(1);
        }
      }

      const runsByName = Object.groupBy(result.evaluationRuns, ({ name }) => name);
      expect(Object.keys(runsByName).sort()).toEqual([
        'Criteria (per turn, lowest)',
        'Input Tokens',
        'Replied (per turn)',
      ]);
      for (const run of runsByName['Replied (per turn)'] ?? []) {
        expect(run.result?.score).toBe(1);
        expect(run.turnResults).toHaveLength(3);
      }
      for (const run of runsByName['Input Tokens'] ?? []) {
        expect(run.turnResults).toHaveLength(3);
        expect(run.result?.score).toBeGreaterThan(0);
      }
    }
  );

  evaluate(
    'smoke tests: multi-turn live conversation with Agent Builder (MTRAG)',
    async ({
      executorClient,
      agentBuilderClient,
      evaluatorClient,
      inferenceClient,
      evaluationConnector,
      log,
    }) => {
      const connectorId = process.env.SMOKE_TEST_EVAL_CONNECTOR_ID;
      evaluate.skip(
        !connectorId,
        'Set SMOKE_TEST_EVAL_CONNECTOR_ID to run the Agent Builder multi-turn smoke test'
      );

      const [result] = await executorClient.runExperiment(
        {
          datasets: [buildMtragDataset('smoke tests: multi-turn live Agent Builder (MTRAG)')],
          task: createConversationTask({
            target: agentBuilderTarget({
              client: agentBuilderClient,
              agentId: 'elastic-ai-agent',
              log,
            }),
            log,
          }),
        },
        [
          ...evaluatorClient.toEvaluators([
            { name: 'correctness', kind: 'LLM', direction: 'maximize', connectorId: connectorId! },
            { name: 'latency', kind: 'CODE', direction: 'minimize', defaultScope: 'summed' },
          ]),
          createConversationCoherenceEvaluator({
            inferenceClient: inferenceClient.bindTo({ connectorId: evaluationConnector.id }),
            log,
          }),
        ]
      );

      for (const transcript of getTranscripts(result.runs)) {
        expect(transcript.failure).toBeUndefined();
        const [conversation] = transcript.conversations;
        expect(conversation.target_conversation_id).toBeDefined();
        for (const turn of conversation.turns) {
          expect(turn.reply).toBeTruthy();
          expect(turn.trace_ids.length).toBeGreaterThan(0);
        }
      }

      const names = new Set(result.evaluationRuns.map(({ name }) => name));
      expect([...names].sort()).toEqual(['conversation-coherence', 'correctness', 'latency']);
      const latencyRuns = result.evaluationRuns.filter(({ name }) => name === 'latency');
      expect(latencyRuns.every(({ turnResults }) => turnResults?.length === 3)).toBe(true);
    }
  );

  evaluate('smoke tests: multi-turn failure recording', async ({ executorClient }) => {
    const [result] = await executorClient.runExperiment(
      {
        datasets: [buildMtragDataset('smoke tests: multi-turn failure recording')],
        task: createConversationTask({
          target: customTarget({
            name: 'fails-on-second-turn',
            sendTurn: async ({ turnId, message }) =>
              turnId.endsWith('-t2')
                ? { status: 'failed', error: 'Simulated agent failure' }
                : { reply: `Echo: ${message.slice(-40)}` },
          }),
        }),
      },
      [replied, withScope(replied, 'turn')]
    );

    for (const transcript of getTranscripts(result.runs)) {
      expect(transcript.failure).toMatchObject({
        phase: 'agent_call',
        message: 'Simulated agent failure',
      });
      expect(transcript.conversations[0].turns.map(({ status }) => status)).toEqual([
        'completed',
        'failed',
      ]);
    }
    const runsByName = Object.groupBy(result.evaluationRuns, ({ name }) => name);
    for (const run of runsByName['Replied (per turn)'] ?? []) {
      expect(run.result?.score).toBe(0.5);
    }
    for (const run of runsByName.Replied ?? []) {
      expect(run.result).toMatchObject({ score: null, label: 'unavailable' });
    }
  });
});
