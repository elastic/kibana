/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { createInterface } from 'readline';
import { expect } from '@playwright/test';
import { selectEvaluators, tags } from '@kbn/evals';
import type { EvaluationDataset } from '@kbn/evals';
import { formatAgentSessionFile } from '@kbn/nightshift-investigations-plugin/common';
import type { AgentSessionSpan } from '@kbn/nightshift-investigations-plugin/common';
import { evaluate } from '../../src/evaluate';
import { LATENCY_BUDGET_MS, createTraceRecallEvaluators } from './evaluators';
import { runTraceSearch } from './task';
import type { TraceRecallExample, TraceRecallTaskOutput } from './types';

const suiteTags = [...tags.stateful.classic];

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
 * precision and the 20 second budget. The corpus is a frozen NDJSON snapshot of raw spans, written
 * as session files into `NIGHTSHIFT_TRACE_GREP_DIR`, which the Kibana server's grep tool searches.
 */
evaluate.describe('Nightshift trace recall', { tag: suiteTags }, () => {
  evaluate.describe.configure({ retries: 0 });
  evaluate(
    'finds the traces a learning came from with a grep-only agent',
    async ({ executorClient, connector, fetch, concurrency, repetitions, log }) => {
      const corpusFile = requireEnv('NIGHTSHIFT_TRACE_RECALL_CORPUS');
      const datasets = loadDatasets(requireEnv('NIGHTSHIFT_TRACE_RECALL_EXAMPLES_FILE'));
      const exampleCount = datasets.reduce((sum, { examples }) => sum + examples.length, 0);
      evaluate.setTimeout(
        60 * 60_000 + Math.ceil((exampleCount * repetitions) / concurrency) * 120_000
      );

      // The recall agent greps session files on the local file system here, not in a sandbox: one
      // text file per trace, one line per message, written exactly as the assistant's workspace
      // writes them. The Kibana server reads them from `NIGHTSHIFT_TRACE_GREP_DIR`.
      const sessionsDir = requireEnv('NIGHTSHIFT_TRACE_GREP_DIR');
      const marker = join(sessionsDir, '.complete');
      if (!existsSync(marker)) {
        mkdirSync(sessionsDir, { recursive: true });
        let current: { traceId: string; spans: AgentSessionSpan[] } | undefined;
        let written = 0;
        const flush = () => {
          if (!current) return;
          writeFileSync(
            join(sessionsDir, `${current.traceId}.txt`),
            formatAgentSessionFile(current)
          );
          written++;
        };
        for await (const line of createInterface({ input: createReadStream(corpusFile) })) {
          if (!line) continue;
          const span = JSON.parse(line) as AgentSessionSpan & { trace_id: string };
          if (current?.traceId !== span.trace_id) {
            flush();
            current = { traceId: span.trace_id, spans: [] };
          }
          current.spans.push(span);
        }
        flush();
        writeFileSync(marker, String(written));
        log.info(`Wrote ${written} session files into ${sessionsDir}`);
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
                trace_id: output.traceId,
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
