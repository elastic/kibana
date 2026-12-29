/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { commandStep, genericStep, stepByKey, waitStep } from '../helpers.ts';
import { minimalImage, onDemandAgent, retry, spotAgent, spotZones } from '../presets.ts';
import type { Step } from '../types.ts';
import { buildAndMetrics } from './build_and_metrics.ts';
import { checkOasSnapshot } from './check_oas_snapshot.ts';
import { postBuildSteps } from './post_build.ts';
import { prBaseSteps } from './pull_request_base.ts';
import { storybooks } from './storybooks.ts';

export const onMergeEnv = {
  GITHUB_COMMIT_STATUS_ENABLED: 'true',
  GITHUB_COMMIT_STATUS_CONTEXT: 'buildkite/on-merge',
  // off | shadow; shadow records what selective testing would run while every suite still runs in full.
  ON_MERGE_SELECTIVE_MODE: 'shadow',
} as const;

export const onMergeSteps = (): readonly Step[] => {
  // The shared steps, without what only pull requests use: nothing cancels on a gate failure, the
  // type check starts cold, and every Scout test runs.
  const shared = [
    ...prBaseSteps({ gate: false, restoreTypeArchive: false, selectiveTesting: false }),
    ...checkOasSnapshot({ gate: false }),
  ];
  const sharedStep = (key: string) => stepByKey(shared, key);

  return [
    commandStep({
      command: '.buildkite/scripts/lifecycle/pre_build.sh',
      label: 'Pre-Build',
      key: 'pre_build',
      timeout_in_minutes: 10,
      agents: { image: minimalImage, ...onDemandAgent('n2-standard-2') },
      retry: retry.anyOnce,
    }),

    { ...sharedStep('pick_test_group_run_order'), depends_on: 'pre_build' },

    waitStep({ depends_on: 'pre_build' }),

    ...buildAndMetrics(),

    sharedStep('quick_checks'),
    sharedStep('checks'),
    sharedStep('linting'),
    sharedStep('linting_with_types'),
    sharedStep('check_types'),

    {
      ...sharedStep('check_oas_snapshot'),
      agents: spotAgent('n2-highmem-4', spotZones.n2),
    },

    { ...sharedStep('report_package_metrics'), retry: retry.agentLossOrAnyOnce },

    // The step has no key, so it cannot use commandStep.
    genericStep({
      command: '.buildkite/scripts/steps/ci_stats_ready.sh',
      label: 'Mark CI Stats as ready',
      agents: { image: minimalImage, ...onDemandAgent('n2-standard-2') },
      timeout_in_minutes: 10,
      depends_on: ['build', 'report_package_metrics'],
      retry: retry.anyOnce,
    }),

    sharedStep('build_scout_tests'),

    // A trigger step has no agents or command, so it cannot use commandStep.
    genericStep({
      label: 'Trigger Security Solution on-merge tests',
      trigger: 'kibana-security-solution-on-merge',
      async: false,
      soft_fail: true,
      depends_on: ['build'],
      build: {
        message: '${BUILDKITE_MESSAGE}',
        branch: '${BUILDKITE_BRANCH}',
        commit: '${BUILDKITE_COMMIT}',
        env: {
          KIBANA_BUILD_ID: '${BUILDKITE_BUILD_ID}',
        },
      },
    }),

    ...storybooks({ dependsOn: ['build'], timeoutInMinutes: 60 }),

    // The step has no key, so it cannot use commandStep.
    genericStep({
      command:
        '.buildkite/scripts/steps/archive_so_migration_snapshot.sh target/plugin_so_types_snapshot.json',
      label: 'Extract Saved Object migration plugin types',
      agents: spotAgent('n2-standard-4', spotZones.allUS),
      artifact_paths: 'target/plugin_so_types_snapshot.json',
      depends_on: ['build'],
      timeout_in_minutes: 30,
      retry: retry.agentLoss,
    }),

    ...postBuildSteps({ timeoutInMinutes: 10 }),

    // The plain string form, which is how the pipeline waits for Post-Build.
    'wait',

    // The step has no key, so it cannot use commandStep.
    genericStep({
      command: '.buildkite/scripts/steps/artifacts/docker_image_trigger.sh',
      label: 'Trigger container image build',
      agents: { image: minimalImage, ...onDemandAgent('n2-standard-2') },
      timeout_in_minutes: 10,
      retry: retry.anyOnce,
    }),
  ];
};
