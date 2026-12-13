/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Path from 'path';
import { createPlaywrightEvalsConfig } from '@kbn/evals';
import { resolveEvalSelection } from './src/datasets/eval_selection';
import { selectStoredDatasets } from './src/datasets/stored_datasets';

// The suite's scout hook exports SANDBOX_API_KEY together with SANDBOX_KIBANA_CONFIG, which is what
// makes the `evals_nightshift_investigations` config set start the investigation server.
// The trace recall eval needs no sandbox or Nightshift selection: when it is requested it is the
// only spec that runs.
const runTraceRecall = process.env.NIGHTSHIFT_TRACE_RECALL === 'true';
// The assistant recall eval runs the assistant in the real sandbox, so it needs SANDBOX_API_KEY,
// but it selects no investigation or probe dataset: when it is requested it is the only spec.
const runAssistantRecall = process.env.NIGHTSHIFT_ASSISTANT_RECALL === 'true';
const {
  runInvestigations,
  runOrca,
  runConnectorProbes,
  runWikiOptimize,
  runReinforcement,
  storedDatasetIds,
} =
  runTraceRecall || runAssistantRecall
    ? {
        runInvestigations: false,
        runOrca: false,
        runConnectorProbes: false,
        runWikiOptimize: false,
        runReinforcement: false,
        storedDatasetIds: [],
      }
    : resolveEvalSelection();
const runStoredInvestigations = selectStoredDatasets('investigation', storedDatasetIds).length > 0;
const runStoredRecovery = selectStoredDatasets('recovery', storedDatasetIds).length > 0;
const runRecoveryProduction =
  selectStoredDatasets('recovery-production', storedDatasetIds).length > 0;
const runStoredConnectorProbes =
  selectStoredDatasets('connector-probe', storedDatasetIds).length > 0;

export default createPlaywrightEvalsConfig({
  testDir: Path.resolve(__dirname, './evals'),
  timeout: runReinforcement
    ? 70 * 60_000
    : runAssistantRecall
      ? 6 * 60 * 60_000
      : runInvestigations || runStoredInvestigations || runStoredRecovery
        ? 45 * 60_000
        : 10 * 60_000,
  concurrency: 16,
  testIgnore: [
    ...(runInvestigations ? [] : ['**/investigation/investigation.spec.ts']),
    ...(runOrca ? [] : ['**/investigation/orcabench.spec.ts']),
    ...(runStoredInvestigations ? [] : ['**/investigation/stored.spec.ts']),
    ...(runStoredRecovery ? [] : ['**/recovery/stored.spec.ts']),
    ...(runRecoveryProduction ? [] : ['**/recovery/production.spec.ts']),
    ...(runConnectorProbes ? [] : ['**/connector_probe/connector_probe.spec.ts']),
    ...(runStoredConnectorProbes ? [] : ['**/connector_probe/stored.spec.ts']),
    ...(runWikiOptimize ? [] : ['**/wiki_optimize/**']),
    // The writeup eval has its own suite and config: writeup.playwright.config.ts.
    '**/writeup/**',
    ...(runTraceRecall ? [] : ['**/trace_recall/**']),
    ...(runAssistantRecall ? [] : ['**/assistant_recall/**']),
    // The recall-only variant has its own spec: the assistant is replaced by an agent that has
    // only the recall tool, and the sessions are searched on the local file system.
    ...(runAssistantRecall
      ? [
          process.env.NIGHTSHIFT_ASSISTANT_RECALL_MODE === 'recall_only'
            ? '**/assistant_recall/assistant_recall.spec.ts'
            : '**/assistant_recall/recall_only.spec.ts',
        ]
      : []),
    ...(runReinforcement ? [] : ['**/reinforcement/**']),
  ],
});
