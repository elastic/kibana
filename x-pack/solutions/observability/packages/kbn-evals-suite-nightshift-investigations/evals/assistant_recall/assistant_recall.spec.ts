/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createReadStream, readFileSync } from 'fs';
import { createInterface } from 'readline';
import { expect } from '@playwright/test';
import { selectEvaluators, tags } from '@kbn/evals';
import type { EvaluationDataset } from '@kbn/evals';
import { DatasetTags } from '@kbn/evals-common';
import { NIGHTSHIFT_ASSISTANT_AGENT_ID } from '@kbn/nightshift-investigations-plugin/common';
import { evaluate } from '../../src/evaluate';
import { saveConnectorSetOnInvestigator } from '../investigation/connector_sets';
import { enableNightshiftSpace } from '../investigation/space_setup';
import { createAssistantRecallEvaluators } from './evaluators';
import { runAssistantQuestion } from './task';
import type { AssistantRecallExample, AssistantRecallTaskOutput } from './types';

const suiteTags = [...tags.stateful.classic];
const QUESTION_BUDGET_MS = 5 * 60_000;
const BULK_BATCH_BYTES = 8_000_000;
const DATASET_PART_SIZE = 200;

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
 * Asks the Nightshift assistant questions that never mention earlier sessions, but whose best
 * answer is in them, and scores whether it searched past sessions, whether it found the right
 * ones, whether that made the answer better, and whether it re-validated what it recalled.
 *
 * Past sessions come from the real sandbox: a frozen corpus of agent traces is indexed into
 * `NIGHTSHIFT_AGENT_SESSIONS_INDEX`, which the Kibana server reads, and the assistant's first
 * round writes it into the sandbox workspace. `NIGHTSHIFT_AGENT_SESSIONS_NOW` (the end of the
 * corpus) makes the server keep every session up to that time instead of the last month.
 */
evaluate.describe('Nightshift assistant: past session recall', { tag: suiteTags }, () => {
  evaluate.describe.configure({ retries: 0 });
  evaluate(
    'answers questions with what earlier sessions learned',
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
      const corpusFile = requireEnv('NIGHTSHIFT_ASSISTANT_RECALL_CORPUS');
      const index = requireEnv('NIGHTSHIFT_AGENT_SESSIONS_INDEX');
      requireEnv('NIGHTSHIFT_AGENT_SESSIONS_NOW');
      const datasets = loadDatasets(requireEnv('NIGHTSHIFT_ASSISTANT_RECALL_EXAMPLES_FILE'));
      const exampleCount = datasets.reduce((sum, { examples }) => sum + examples.length, 0);
      evaluate.setTimeout(
        Math.ceil((exampleCount * repetitions) / concurrency) * QUESTION_BUDGET_MS + 30 * 60_000
      );

      // A data stream whose name matches `traces-*.otel-*`: the OTel traces template maps it, and the
      // Kibana internal user, which reads the sessions in the materialize step, may read that
      // pattern. Writing to it creates it.
      if (!(await esClient.indices.exists({ index }))) {
        let batch: unknown[] = [];
        let batchBytes = 0;
        let indexed = 0;
        const flush = async () => {
          if (batch.length === 0) return;
          const response = await esClient.bulk(
            { operations: batch, refresh: false },
            { requestTimeout: 5 * 60_000 }
          );
          if (response.errors) {
            const failed = response.items.find((item) => item.create?.error)?.create?.error;
            throw new Error(`Indexing the trace corpus failed: ${JSON.stringify(failed)}`);
          }
          indexed += batch.length / 2;
          batch = [];
          batchBytes = 0;
        };
        for await (const line of createInterface({ input: createReadStream(corpusFile) })) {
          if (!line) continue;
          batch.push({ create: { _index: index } }, JSON.parse(line));
          batchBytes += line.length;
          if (batchBytes >= BULK_BATCH_BYTES) await flush();
        }
        await flush();
        await esClient.indices.refresh({ index });
        log.info(`Indexed ${indexed} spans into ${index}`);
      }

      // Agent Builder reports the assistant unavailable until the space is bound to the Nightshift
      // service accounts, and this shard runs on its own fresh stack.
      await enableNightshiftSpace({
        config,
        esClient,
        kbnUrl,
        samlAuth,
        fetch,
        log,
        connectorId: connector.id,
      });
      await expect
        .poll(
          async () =>
            fetch(`/api/agent_builder/agents/${NIGHTSHIFT_ASSISTANT_AGENT_ID}`, {
              version: '2023-10-31',
            }).then(
              () => true,
              () => false
            ),
          { timeout: 60_000 }
        )
        .toBe(true);
      await saveConnectorSetOnInvestigator(fetch);

      const experiments = await executorClient.runExperiment(
        {
          name: 'Nightshift assistant past session recall',
          datasets,
          concurrency,
          metadata: { concurrency, agent_id: NIGHTSHIFT_ASSISTANT_AGENT_ID },
          task: async (example) => {
            const output = await runAssistantQuestion(
              fetch,
              example as AssistantRecallExample,
              connector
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
    }
  );
});
