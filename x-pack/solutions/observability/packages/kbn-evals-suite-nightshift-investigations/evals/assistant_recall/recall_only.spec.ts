/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { expect } from '@playwright/test';
import { selectEvaluators, tags } from '@kbn/evals';
import type { EvaluationDataset } from '@kbn/evals';
import { DatasetTags } from '@kbn/evals-common';
import { evaluate } from '../../src/evaluate';
import { enableNightshiftSpace } from '../investigation/space_setup';
import { createAssistantRecallEvaluators } from './evaluators';
import { RECALL_PAST_SESSIONS_TOOL_ID, runAssistantQuestion } from './task';
import type { AssistantRecallExample, AssistantRecallTaskOutput } from './types';

const suiteTags = [...tags.stateful.classic];
const QUESTION_BUDGET_MS = 3 * 60_000;
const DATASET_PART_SIZE = 200;
const AGENTS_API_PATH = '/api/agent_builder/agents';
const RECALL_ONLY_AGENT_ID = 'nightshift_recall_only_eval';

const READ_PAST_SESSION_TOOL_ID = 'nightshift_read_past_session';

const RECALL_ONLY_INSTRUCTIONS = [
  "You answer an engineer's question about their production systems. Your only tools are",
  `\`${RECALL_PAST_SESSIONS_TOOL_ID}\`, which finds the recorded sessions of earlier investigations that`,
  `mention given keywords, and \`${READ_PAST_SESSION_TOOL_ID}\`, which reads lines of a session file.`,
  'You have no access to live data.',
  '',
  `- Call \`${RECALL_PAST_SESSIONS_TOOL_ID}\` before you answer, with a short keyword query of names, identifiers`,
  '  or error strings from the question. When nothing relevant comes back, retry once with different keywords.',
  `- It returns files and line numbers, not content. Read the relevant lines with \`${READ_PAST_SESSION_TOOL_ID}\``,
  '  and keep reading the messages around them until you have the finding.',
  "- What a past session says was true when it was recorded. Give each fact's age from its `started_at`,",
  '  and say that you could not confirm it still holds, because you cannot query live data.',
  '- When no past session is relevant, say so. Never guess.',
  '- The first words of the reply are the answer, in one sentence. Keep the reply short.',
].join('\n');

const requireEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} for the assistant recall eval`);
  return value;
};

/** Splits the examples file into parts, since golden times out on one upsert of several hundred. */
const loadDatasets = (path: string): Array<EvaluationDataset<AssistantRecallExample>> => {
  const file = JSON.parse(readFileSync(path, 'utf8')) as {
    dataset: string;
    description?: string;
    tags?: string[];
    examples: AssistantRecallExample[];
  };
  const partCount = Math.ceil(file.examples.length / DATASET_PART_SIZE);
  return Array.from({ length: partCount }, (_, part) => ({
    name: partCount === 1 ? file.dataset : `${file.dataset}-${part + 1}of${partCount}`,
    description: file.description ?? 'Questions answered by what earlier agent sessions learned.',
    tags: DatasetTags.parse([...new Set(['nightshift', 'assistant-recall', ...(file.tags ?? [])])]),
    examples: file.examples.slice(part * DATASET_PART_SIZE, (part + 1) * DATASET_PART_SIZE),
  }));
};

/**
 * The assistant recall eval with the assistant replaced by an agent that has only the recall and read tools:
 * no sandbox tools, no connectors, no ES|QL. The Kibana server searches the session files in
 * `NIGHTSHIFT_TRACE_GREP_DIR` on the local file system, so the sandbox is not involved at all.
 * It shows how far recall alone gets a model on the same questions.
 */
evaluate.describe('Nightshift assistant: recall tool only', { tag: suiteTags }, () => {
  evaluate.describe.configure({ retries: 0 });
  evaluate(
    'answers questions with only the recall tool',
    async ({
      config,
      esClient,
      kbnUrl,
      samlAuth,
      executorClient,
      evaluators,
      connector,
      fetch,
      concurrency,
      repetitions,
      log,
    }) => {
      requireEnv('NIGHTSHIFT_TRACE_GREP_DIR');
      const datasets = loadDatasets(requireEnv('NIGHTSHIFT_ASSISTANT_RECALL_EXAMPLES_FILE'));
      const exampleCount = datasets.reduce((sum, { examples }) => sum + examples.length, 0);
      evaluate.setTimeout(
        Math.ceil((exampleCount * repetitions) / concurrency) * QUESTION_BUDGET_MS + 30 * 60_000
      );

      // The recall tool is available once the space is set up for Nightshift.
      await enableNightshiftSpace({
        config,
        esClient,
        kbnUrl,
        samlAuth,
        fetch,
        log,
        connectorId: connector.id,
      });

      await fetch(`${AGENTS_API_PATH}/${RECALL_ONLY_AGENT_ID}`, {
        method: 'DELETE',
        version: '2023-10-31',
      }).catch(() => undefined);
      await fetch(AGENTS_API_PATH, {
        method: 'POST',
        version: '2023-10-31',
        body: JSON.stringify({
          id: RECALL_ONLY_AGENT_ID,
          name: 'Eval: recall tool only',
          description: 'Evaluation agent restricted to the past session recall and read tools.',
          configuration: {
            instructions: RECALL_ONLY_INSTRUCTIONS,
            tools: [{ tool_ids: [RECALL_PAST_SESSIONS_TOOL_ID, READ_PAST_SESSION_TOOL_ID] }],
          },
        }),
      });

      try {
        const experiments = await executorClient.runExperiment(
          {
            name: 'Nightshift recall tool only',
            datasets,
            concurrency,
            metadata: { concurrency, agent_id: RECALL_ONLY_AGENT_ID },
            task: async (example) => {
              const output = await runAssistantQuestion(
                fetch,
                example as AssistantRecallExample,
                connector,
                RECALL_ONLY_AGENT_ID
              );
              log.info(
                JSON.stringify({
                  case_id: output.case_id,
                  duration_s: Math.round(output.duration_ms / 100) / 10,
                  tool_calls: output.tool_call_trajectory.length,
                  recalled: output.recalled_session_ids.length,
                  execution_error: output.execution_error,
                })
              );
              return output;
            },
          },
          selectEvaluators(createAssistantRecallEvaluators(evaluators))
        );

        const runs = experiments.flatMap(({ runs: byId }) => Object.values(byId));
        expect(runs).toHaveLength(exampleCount * repetitions);
        for (const experiment of experiments) {
          for (const [runId, run] of Object.entries(experiment.runs)) {
            const output = run.output as AssistantRecallTaskOutput;
            const scores = Object.fromEntries(
              experiment.evaluationRuns
                .filter(({ experimentRunId }) => experimentRunId === runId)
                .map(({ name, result }) => [name, result?.score ?? null])
            );
            log.info(
              JSON.stringify({
                case_id: output.case_id,
                conversation_id: output.conversation_id,
                trace_id: output.traceId,
                scores,
              })
            );
          }
        }
      } finally {
        await fetch(`${AGENTS_API_PATH}/${RECALL_ONLY_AGENT_ID}`, {
          method: 'DELETE',
          version: '2023-10-31',
        }).catch((error) =>
          log.warning(
            `Failed to delete eval agent: ${error instanceof Error ? error.message : error}`
          )
        );
      }
    }
  );
});
