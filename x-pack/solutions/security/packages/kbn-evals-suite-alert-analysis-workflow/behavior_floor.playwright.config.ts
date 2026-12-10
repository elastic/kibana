/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createPlaywrightEvalsConfig } from '@kbn/evals';
import { ALERTZERO_FLOOR_ALERT_ANALYSIS_WORKFLOW_ID } from './src/constants';

// The suite reads the workflow to run from this variable when it loads in a worker, and the workers
// inherit it from here. An explicit value wins, so a run can still point at another copy.
process.env.ALERT_ANALYSIS_EVAL_WORKFLOW_ID ||= ALERTZERO_FLOOR_ALERT_ANALYSIS_WORKFLOW_ID;

/**
 * The same behavior baseline as `behavior.playwright.config.ts`, run against the Alert Triage
 * Worker's own copy of the workflow. The suite runs only the Worker scenarios on the copy, and
 * their results compare with the original's.
 */
export default createPlaywrightEvalsConfig({
  testDir: `${__dirname}/evals`,
  testIgnore: ['**/alert_analysis_classification.spec.ts', '**/alert_analysis_batch.spec.ts'],
  timeout: 60 * 60_000,
});
