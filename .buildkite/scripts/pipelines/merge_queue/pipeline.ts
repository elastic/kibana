/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  areChangesSkippable,
  emitPipeline,
  getAgentImageConfig,
  getMergeQueueChanges,
  getPrSkipRules,
} from '#pipeline-utils';
import {
  mergeQueueEnv,
  mergeQueueSteps,
  renderSteps,
  spoofStatusChecks,
} from '#pipeline-utils/step-library';

// A merge-queue bootstrap that throws ejects the queued PR, so any error or doubt about the diff
// runs the full pipeline.
const isGroupSkippable = async (): Promise<boolean> => {
  try {
    const { skippable, required } = getPrSkipRules();
    const changes = await getMergeQueueChanges();

    if (!changes) {
      return false;
    }

    return await areChangesSkippable(skippable, required, changes);
  } catch (error) {
    console.warn('Unable to decide whether the merge group is skippable', error);
    return false;
  }
};

(async () => {
  try {
    if (await isGroupSkippable()) {
      console.warn('The merge group changes only skippable files, emitting Spoof Status Checks');
      // The queue waits on the checks that only this step publishes, so the build cannot be empty.
      // `kibana-ci` is published by Pre-Build and Post-Build, which this path does not run.
      emitPipeline([
        getAgentImageConfig({ returnYaml: true }),
        renderSteps(spoofStatusChecks('kibana-ci'), { header: true }),
      ]);
      return;
    }

    console.warn('Running the full merge queue pipeline');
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
})();
