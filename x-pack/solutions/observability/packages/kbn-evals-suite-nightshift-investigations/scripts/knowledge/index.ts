/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { writeFileSync } from 'fs';
import { Client } from '@elastic/elasticsearch';
import { RunWithCommands } from '@kbn/dev-cli-runner';
import { createFailError, createFlagError } from '@kbn/dev-cli-errors';
import {
  EvalsClient,
  getEvaluationsKbnClient,
  getSpaceIdsFromEnv,
  resolveProfileEnvOverrides,
} from '@kbn/evals';
import { KbnClient } from '@kbn/kbn-client';
import { REPO_ROOT } from '@kbn/repo-info';
import { assertExternalOutput, snapshotKnowledge } from './snapshot';
import {
  compareKnowledge,
  formatKnowledgeComparison,
  loadKnowledgeScores,
} from '../../src/knowledge/compare_knowledge';

new RunWithCommands(
  {
    description:
      "Snapshot a deployment's Nightshift knowledge, and measure what knowledge changes in investigation runs.",
  },
  [
    {
      name: 'snapshot',
      usage: 'snapshot --out <dir>',
      description: `
        Write one space's memory, Wiki and decision-tree documents to <dir>, one JSONL file per
        system, for NIGHTSHIFT_KNOWLEDGE_SNAPSHOT_DIR. Reads the cluster named by
        NIGHTSHIFT_KNOWLEDGE_ES_URL with NIGHTSHIFT_KNOWLEDGE_ES_API_KEY, in
        NIGHTSHIFT_KNOWLEDGE_SPACE_ID (default "default").

        A snapshot can hold customer data: write it outside the repository.

        Example:
          node -r @kbn/setup-node-env <suite>/scripts/knowledge snapshot --out ~/private/c0-knowledge-1012
      `,
      flags: {
        string: ['out'],
        help: `
          --out   Directory to write memory.jsonl, wiki.jsonl and decision-trees.jsonl into
        `,
      },
      run: async ({ flagsReader, log }) => {
        const dir = flagsReader.string('out');
        if (!dir) throw createFlagError('Pass --out');
        const {
          NIGHTSHIFT_KNOWLEDGE_ES_URL: url,
          NIGHTSHIFT_KNOWLEDGE_ES_API_KEY: apiKey,
          NIGHTSHIFT_KNOWLEDGE_SPACE_ID: spaceId = 'default',
        } = process.env;
        if (!url || !apiKey) {
          throw createFailError(
            'Set NIGHTSHIFT_KNOWLEDGE_ES_URL and NIGHTSHIFT_KNOWLEDGE_ES_API_KEY'
          );
        }
        if (url.includes('@')) throw createFlagError('Do not embed credentials in the URL');
        const source = new Client({ node: url, auth: { apiKey } });
        try {
          const capturedAt = await snapshotKnowledge({ source, spaceId, dir });
          log.success(`Wrote snapshot to ${dir}; hold out only incidents after ${capturedAt}`);
        } finally {
          await source.close();
        }
      },
    },
    {
      name: 'compare',
      usage: 'compare <target-experiment-id> <baseline-experiment-id> [--group-by <key>]',
      description: `
        Pair every case's scores in two runs of the same dataset, the target with knowledge (or a
        new strategy) and the baseline without, and test the difference per evaluator: for all
        cases, and for each value of the cases' metadata[--group-by]. Reads the scores from the
        evaluations cluster at EVAL_KBN_URL (with EVAL_KBN_API_KEY), like "evals compare".

        Example:
          node -r @kbn/setup-node-env <suite>/scripts/knowledge compare <all-knowledge-id> <no-knowledge-id> --group-by stratum
      `,
      flags: {
        string: [
          'group-by',
          'profile',
          'target-label',
          'baseline-label',
          'usd-per-million',
          'space-ids',
          'output',
        ],
        help: `
          --group-by           Example metadata key to slice by (default "stratum")
          --profile            Read the scores using the same eval profile as the runs
          --target-label       Column name for the target run (default "target")
          --baseline-label     Column name for the baseline run (default "baseline")
          --usd-per-million    Optional token rates: uncached-input,cached-input,output
          --space-ids          Comma-separated spaces the runs stored their scores in
          --output             Write the Markdown report here instead of stdout
        `,
      },
      run: async ({ flagsReader, log }) => {
        const [targetId, baselineId, ...extra] = flagsReader.getPositionals();
        if (!targetId || !baselineId || extra.length > 0) {
          throw createFlagError('Pass a target and a baseline experiment id');
        }
        const rates = flagsReader
          .string('usd-per-million')
          ?.split(',')
          .map((rate) => (rate.trim() ? Number(rate) : NaN));
        if (
          rates &&
          (rates.length !== 3 || rates.some((rate) => !Number.isFinite(rate) || rate < 0))
        ) {
          throw createFlagError(
            '--usd-per-million expects three non-negative rates: uncached,cached,output'
          );
        }
        const profile = flagsReader.string('profile');
        const env = profile
          ? (await resolveProfileEnvOverrides({ repoRoot: REPO_ROOT, log, flagsReader, profile }))
              .profileEnvOverrides
          : process.env;
        const url = env.EVAL_KBN_URL;
        if (!url) throw createFailError('Set EVAL_KBN_URL to the evaluations cluster');
        const spaceIds =
          flagsReader
            .string('space-ids')
            ?.split(',')
            .map((each) => each.trim())
            .filter(Boolean) ?? getSpaceIdsFromEnv();
        const evalsClient = new EvalsClient(
          getEvaluationsKbnClient({
            kbnClient: new KbnClient({ log, url }),
            log,
            evaluationsKbnUrl: url,
            evaluationsKbnApiKey: env.EVAL_KBN_API_KEY ?? '',
          }),
          log,
          { spaceIds }
        );
        const [target, baseline] = await Promise.all(
          [targetId, baselineId].map((id) => loadKnowledgeScores(evalsClient, id))
        );
        const groupBy = flagsReader.string('group-by') ?? 'stratum';
        const report = [
          `Target: ${targetId} (${target[0].experiment_name}); baseline: ${baselineId} (${baseline[0].experiment_name}).`,
          `Model: ${target[0].task.model.id}; group: ${groupBy}; repetitions per case: ${target[0].metadata.total_repetitions}.`,
          rates
            ? `USD per million tokens (uncached, cached, output): ${rates.join(', ')}.`
            : 'No prices supplied; tokens are a cost proxy.',
          formatKnowledgeComparison(
            compareKnowledge({
              target,
              baseline,
              groupBy,
              prices: rates
                ? { uncached: rates[0], cached: rates[1], output: rates[2] }
                : undefined,
            }),
            {
              targetLabel: flagsReader.string('target-label') ?? 'target',
              baselineLabel: flagsReader.string('baseline-label') ?? 'baseline',
            }
          ),
        ].join('\n\n');
        const output = flagsReader.string('output');
        if (output) {
          assertExternalOutput(output);
          writeFileSync(output, report, { flag: 'wx', mode: 0o600 });
          log.success(`Wrote ${output}`);
        } else {
          process.stdout.write(report + '\n');
        }
      },
    },
  ]
).execute();
