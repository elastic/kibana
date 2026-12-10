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
import { evaluate } from '../../src/evaluate';
import { LATENCY_BUDGET_MS, createTraceRecallEvaluators } from './evaluators';
import { runTraceSearch } from './task';
import type { TraceRecallExample, TraceRecallTaskOutput } from './types';

const suiteTags = [...tags.stateful.classic];
const BULK_BATCH_BYTES = 8_000_000;
const PREVIEW_CHARS = 300;

const flattenAttributes = (attributes: Record<string, unknown>): string =>
  Object.entries(attributes)
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join('\n');

const requireEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} for the trace recall eval`);
  return value;
};

const DATASET_PART_SIZE = 200;

/** Splits the examples file into parts, since golden times out on one upsert of several hundred. */
const loadDatasets = (path: string): Array<EvaluationDataset<TraceRecallExample>> => {
  const file = JSON.parse(readFileSync(path, 'utf8')) as {
    dataset: string;
    description?: string;
    tags?: string[];
    examples: TraceRecallExample[];
  };
  const partCount = Math.ceil(file.examples.length / DATASET_PART_SIZE);
  return Array.from({ length: partCount }, (_, part) => ({
    name: partCount === 1 ? file.dataset : `${file.dataset}-${part + 1}of${partCount}`,
    description: file.description ?? 'Learning to originating agent traces.',
    tags: file.tags,
    examples: file.examples.slice(part * DATASET_PART_SIZE, (part + 1) * DATASET_PART_SIZE),
  }));
};

/**
 * Asks the grep-only trace search agent which traces each learning came from and scores recall,
 * precision and the 20 second budget. The corpus is a frozen NDJSON snapshot of raw spans, indexed
 * into `NIGHTSHIFT_TRACE_GREP_INDEX`, which the Kibana server's grep tool reads.
 */
evaluate.describe('Nightshift trace recall', { tag: suiteTags }, () => {
  evaluate.describe.configure({ retries: 0 });
  evaluate(
    'finds the traces a learning came from with a grep-only agent',
    async ({ esClient, executorClient, connector, fetch, concurrency, repetitions, log }) => {
      const corpusFile = requireEnv('NIGHTSHIFT_TRACE_RECALL_CORPUS');
      const index = requireEnv('NIGHTSHIFT_TRACE_GREP_INDEX');
      const datasets = loadDatasets(requireEnv('NIGHTSHIFT_TRACE_RECALL_EXAMPLES_FILE'));
      const exampleCount = datasets.reduce((sum, { examples }) => sum + examples.length, 0);
      evaluate.setTimeout(
        60 * 60_000 + Math.ceil((exampleCount * repetitions) / concurrency) * 120_000
      );

      // One document per span: `text` is the span's attributes flattened to `key: value` lines in a
      // `wildcard` field, which the grep tool queries with `*term*`. `seq` orders the spans of a
      // trace so the tool can show the spans around a match.
      const exists = await esClient.indices.exists({ index });
      if (!exists) {
        await esClient.indices.create({
          index,
          settings: { number_of_shards: 2, number_of_replicas: 0, refresh_interval: '-1' },
          mappings: {
            dynamic: false,
            properties: {
              trace_id: { type: 'keyword' },
              seq: { type: 'integer' },
              name: { type: 'keyword', index: false },
              preview: { type: 'keyword', index: false },
              text: { type: 'wildcard' },
            },
          },
        });
        let batch: unknown[] = [];
        let batchBytes = 0;
        let indexed = 0;
        const flush = async () => {
          if (batch.length === 0) return;
          const response = await esClient.bulk(
            { operations: batch, refresh: false },
            { requestTimeout: 5 * 60_000 }
          );
          if (response.errors) throw new Error('Indexing the trace corpus failed');
          indexed += batch.length / 2;
          batch = [];
          batchBytes = 0;
        };
        for await (const line of createInterface({ input: createReadStream(corpusFile) })) {
          if (!line) continue;
          const span = JSON.parse(line) as {
            trace_id: string;
            seq?: number;
            name?: string;
            attributes?: Record<string, unknown>;
          };
          const text = flattenAttributes(span.attributes ?? {});
          batch.push(
            { index: { _index: index } },
            {
              trace_id: span.trace_id,
              seq: span.seq,
              name: span.name,
              preview: text.slice(0, PREVIEW_CHARS),
              text,
            }
          );
          batchBytes += text.length;
          if (batchBytes >= BULK_BATCH_BYTES) await flush();
        }
        await flush();
        await esClient.indices.putSettings({ index, settings: { refresh_interval: '1s' } });
        await esClient.indices.refresh({ index });
        log.info(`Indexed ${indexed} spans into ${index}`);
      }

      const experiments = await executorClient.runExperiment(
        {
          name: 'Nightshift trace recall',
          datasets,
          concurrency,
          metadata: { concurrency, latency_budget_ms: LATENCY_BUDGET_MS },
          // The agent has no step cap of its own, so cut off the whole run at the budget plus slack.
          task: async (example) => {
            const output = await runTraceSearch(
              fetch,
              example as TraceRecallExample,
              connector,
              LATENCY_BUDGET_MS * 3
            );
            // Logged per case so a run that times out at the end still leaves its results behind.
            log.info(
              JSON.stringify({
                case_id: output.case_id,
                duration_s: Math.round(output.duration_ms / 100) / 10,
                tool_calls: output.tool_calls,
                returned: output.trace_ids.length,
                trace_ids: output.trace_ids,
                expected: (example as TraceRecallExample).output?.trace_ids,
                execution_error: output.execution_error,
              })
            );
            return output;
          },
        },
        selectEvaluators(createTraceRecallEvaluators())
      );

      const expectedByCase = new Map(
        datasets.flatMap(({ examples }) =>
          examples.map(({ metadata, output }) => [metadata?.case_id, output?.trace_ids] as const)
        )
      );
      const total = experiments.reduce((sum, { runs }) => sum + Object.keys(runs).length, 0);
      expect(total).toBe(exampleCount * repetitions);
      for (const experiment of experiments) {
        for (const [runId, run] of Object.entries(experiment.runs)) {
          const output = run.output as TraceRecallTaskOutput;
          const scores = Object.fromEntries(
            experiment.evaluationRuns
              .filter(({ experimentRunId }) => experimentRunId === runId)
              .map(({ name, result }) => [name, result?.score ?? null])
          );
          log.info(
            JSON.stringify({
              case_id: output.case_id,
              duration_s: Math.round(output.duration_ms / 100) / 10,
              tool_calls: output.tool_calls,
              returned: output.trace_ids.length,
              trace_ids: output.trace_ids,
              expected: expectedByCase.get(output.case_id),
              execution_error: output.execution_error,
              scores,
            })
          );
        }
      }
    }
  );
});
