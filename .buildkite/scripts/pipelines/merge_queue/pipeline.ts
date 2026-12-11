/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { emitPipeline, getAgentImageConfig } from '#pipeline-utils';
import { mergeQueueEnv, mergeQueueSteps, renderSteps } from '#pipeline-utils/step-library';

try {
  emitPipeline([
    getAgentImageConfig({ returnYaml: true }),
    // Pre-Build registers the cancel-on-gate keys itself, so cancelOnGateFailure stays off.
    renderSteps(mergeQueueSteps(), { header: true, env: mergeQueueEnv }),
  ]);
} catch (ex) {
  console.error('Error while generating the merge queue pipeline steps: ' + ex.message);
  console.error(ex);
  process.exit(1);
}
