/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { resolve } from 'path';
import { createPlaywrightEvalsConfig } from '@kbn/evals';

// The suite reads the template path from this variable when `src/constants.ts` loads, in the
// runner and in every worker. So it is set before anything imports that file. An explicit value
// wins, so a run can still point at another copy of the template.
process.env.ALERT_ANALYSIS_EVAL_LIBRARY_TEMPLATE_FILE ||= resolve(
  __dirname,
  '../../../../../src/platform/packages/shared/kbn-workflows/managed/definitions/alert_analysis/alert_analysis_library_template.yaml'
);

/**
 * The classification, batch and behavior suites, run against the workflow library copy of Alert
 * Analysis. Each scenario installs the template with its settings as install values, so the
 * results compare with the baseline of the original. The behavior suite runs only the standalone
 * scenarios, because the copy has no Worker path.
 *
 * It runs on request, with the label `evals:security-alert-analysis-workflow-library`, like the
 * batch and behavior suites. It has no weekly step: the weekly run stays on the original workflow
 * until the original is removed.
 */
export default createPlaywrightEvalsConfig({
  testDir: `${__dirname}/evals`,
  timeout: 60 * 60_000,
});
