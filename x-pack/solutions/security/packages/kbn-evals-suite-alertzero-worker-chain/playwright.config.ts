/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPlaywrightEvalsConfig } from '@kbn/evals';
import { deriveWorkerChainTimeoutMs } from './src/example_selection';

export default createPlaywrightEvalsConfig({
  testDir: `${__dirname}/evals`,
  // The experiment runs one chain at a time (WORKER_CHAIN_EXPERIMENT_CONCURRENCY),
  // so the single test covers every selected example (WORKER_CHAIN_EXAMPLES) times
  // EVAL_REPETITIONS back to back: selected x repetitions x the per-chain bound
  // (constants.ts). A ceiling, not a target. Even one example's bound is above
  // the 120 min Buildkite step (run_suite.sh), so the suite is deliberately not
  // registered in evals.suites.json: no label can select it in CI, and a
  // Buildkite run started some other way refuses to start
  // (assertWorkerChainFitsCiBudget) rather than hit the step kill. Run it on a
  // controller:
  //   node scripts/evals scout --serverConfigSet evals_attack_discovery_fp_tp
  //   WORKER_CHAIN_EXAMPLES=smoke6 node scripts/evals start --skip-server \
  //     --config x-pack/solutions/security/packages/kbn-evals-suite-alertzero-worker-chain/playwright.config.ts
  timeout: deriveWorkerChainTimeoutMs(),
});
