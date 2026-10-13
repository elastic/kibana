/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Command } from '@kbn/dev-cli-runner';

const ENV_DOCS = [
  {
    name: 'TEST_RUN_ID',
    description:
      'CI build identifier used as a seed for generating deterministic per-task experiment IDs and stored as execution_id in score documents. In CI, typically set to bk-${BUILDKITE_BUILD_ID}. Optional for local runs.',
    example: 'TEST_RUN_ID=bk-abc123',
  },
  {
    name: 'EVAL_CONNECTOR_ID',
    description:
      'Connector used for LLM-as-a-judge evaluators. Defaults to the profile\'s evaluationConnectorId (see the kbn-evals README, "Default judge").',
    example: 'EVAL_CONNECTOR_ID=bedrock-claude',
  },
  {
    name: 'EVAL_REPETITIONS',
    description: 'Overrides configured repetition count for evals.',
    example: 'EVAL_REPETITIONS=3',
  },
  {
    name: 'EVAL_CONCURRENCY',
    description:
      'Overrides how many examples an experiment runs at once (default 5). A concurrency passed to runExperiment in the spec still wins.',
    example: 'EVAL_CONCURRENCY=8',
  },
  {
    name: 'EVAL_REASONING_EFFORT',
    description:
      'Reasoning effort the task model runs at (none, minimal, low, medium, high, xhigh), recorded with the scores. A connector definition that sets its own reasoningEffort still wins.',
    example: 'EVAL_REASONING_EFFORT=high',
  },
  {
    name: 'KBN_EVALS_SKIP_CONNECTOR_SETUP',
    description:
      'Skip automatic connector setup/teardown. Use this option when evaluating with pre-defined connectors.',
    example: 'KBN_EVALS_SKIP_CONNECTOR_SETUP=true',
  },
  {
    name: 'TRACING_ES_URL',
    description: 'Elasticsearch URL for trace-based evaluators.',
    example: 'TRACING_ES_URL=http://elastic:changeme@localhost:9200',
  },
  {
    name: 'TRACING_ES_API_KEY',
    description: 'API key for authenticating with the tracing Elasticsearch cluster.',
    example: 'TRACING_ES_API_KEY=...',
  },
  {
    name: 'TRACING_EXPORTERS',
    description:
      'JSON array of trace exporter configs (http/grpc/phoenix/langfuse). Overrides kibana.dev.yml tracing exporters when set.',
    example: 'TRACING_EXPORTERS=\'[{"http":{"url":"https://ingest.example.com/v1/traces"}}]\'',
  },
  {
    name: 'EVAL_KBN_URL',
    description:
      'Kibana URL used for eval score ingestion and dataset operations when targeting a non-local cluster.',
    example: 'EVAL_KBN_URL=http://elastic:changeme@localhost:5601',
  },
  {
    name: 'EVAL_KBN_API_KEY',
    description: 'API key for authenticating to EVAL_KBN_URL.',
    example: 'EVAL_KBN_API_KEY=...',
  },
  {
    name: 'SELECTED_EVALUATORS',
    description:
      'Comma-separated list of evaluator names to run. Supports patterns: Precision@K, Recall@K, F1@K, HitRate@K, MRR@K, NDCG@K, MAP@K match all K-specific evaluators.',
    example: 'SELECTED_EVALUATORS="Precision@K,Recall@K,NDCG@K,Factuality"',
  },
  {
    name: 'IR_EVAL_K',
    description:
      'Overrides default k used by IR (information retrieval) evaluators. Supports comma-separated values for multi-K evaluation. The deprecated RAG_EVAL_K is still read as a fallback.',
    example: 'IR_EVAL_K=5,10,20',
  },
  {
    name: 'INDEX_FOCUSED_IR_EVAL',
    description:
      'Restrict IR evaluators to ground-truth indices. The deprecated INDEX_FOCUSED_RAG_EVAL is still read as a fallback.',
    example: 'INDEX_FOCUSED_IR_EVAL=true',
  },
];

export const envCmd: Command<void> = {
  name: 'env',
  description: `
  List environment variables supported by the eval runner.

  Example:
    node scripts/evals env
  `,
  run: ({ log }) => {
    log.info('Environment variables:');

    const nameWidth = Math.max('Name'.length, ...ENV_DOCS.map((entry) => entry.name.length));
    const descWidth = Math.max(
      'Description'.length,
      ...ENV_DOCS.map((entry) => entry.description.length)
    );

    log.info(`${'Name'.padEnd(nameWidth)}  ${'Description'.padEnd(descWidth)}  Example`);
    ENV_DOCS.forEach((entry) => {
      log.info(
        `${entry.name.padEnd(nameWidth)}  ${entry.description.padEnd(descWidth)}  ${entry.example}`
      );
    });
  },
};
