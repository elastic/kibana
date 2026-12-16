/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Prints the PR labels `trigger_pr_evals.sh` forwards to kibana-evals-pr-llm-evals, or nothing
// when no suite should run. Logs go to stderr.
//
// The labels are read live, not from the GITHUB_PR_LABELS snapshot taken when the PR build started,
// so a decision label added while CI runs still takes effect.

import { getForwardablePrLabels, shouldRunEvals } from '../../../pipelines/evals/eval_pipeline.ts';
import { getLivePrLabels } from '#pipeline-utils';

const readLabels = async (): Promise<string> => {
  try {
    return (await getLivePrLabels()).join(',');
  } catch (error) {
    console.error('Could not read the live PR labels; using the build-time snapshot.', error);
    return process.env.GITHUB_PR_LABELS ?? '';
  }
};

const main = async (): Promise<void> => {
  const forwarded = getForwardablePrLabels(await readLabels());
  process.stdout.write(shouldRunEvals(forwarded) ? forwarded : '');
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
