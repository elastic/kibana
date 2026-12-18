/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { commandStep, genericStep, waitStep } from '../helpers.ts';
import {
  agentZones,
  minimalImage,
  onDemandAgent,
  retry,
  spotAgent,
  spotZones,
  usZones,
} from '../presets.ts';
import type { CommandStep, Step } from '../types.ts';
import { checkOasSnapshot } from './check_oas_snapshot.ts';
import { postBuildSteps } from './post_build.ts';
import { prBaseSteps } from './pull_request_base.ts';

export const mergeQueueEnv = {
  GITHUB_COMMIT_STATUS_ENABLED: 'true',
  GITHUB_COMMIT_STATUS_CONTEXT: 'kibana-ci',
} as const;

// Publishes a success commit status for each required check that runs only on pull requests,
// plus `extraChecks`.
export const spoofStatusChecks = (...extraChecks: readonly string[]): readonly Step[] => [
  // The step has no key, so it cannot use commandStep.
  genericStep({
    command: '.buildkite/scripts/steps/spoof_status_checks.sh',
    label: 'Spoof Status Checks',
    env: {
      STATUS_CHECKS: [
        'CLA',
        'prbot:backport labels',
        'prbot:outdated',
        'prbot:release note labels',
        'prbot:update required',
        'security/snyk (Application Experience)',
        'buildkite/docs-build-pr',
        'evals gate',
        ...extraChecks,
        '',
      ].join('\n'),
    },
    agents: {
      image: minimalImage,
      ...spotAgent('n2-standard-2', spotZones.n2),
    },
    timeout_in_minutes: 10,
    retry: retry.anyOnce,
  }),
];

// A step the pull request pipeline defines, so a change to it reaches the merge queue too.
// `overrides` holds what the merge queue does differently.
const sharedStep = (key: string, overrides: Partial<CommandStep> = {}): CommandStep => {
  const shared = [...prBaseSteps(), ...checkOasSnapshot()].find(
    (step): step is CommandStep => typeof step === 'object' && 'key' in step && step.key === key
  );

  if (!shared) {
    throw new Error(`merge queue: no shared pull request step with key "${key}"`);
  }

  return { ...shared, ...overrides };
};

export const mergeQueueSteps = (): readonly Step[] => [
  // Registers every long-running step for cancel-on-gate-failure, so a failing
  // CHECK_GATE step ends the build (and releases the merge queue) right away.
  // Register before pre_build.sh since check_types also runs alongside pre_build.
  commandStep({
    command: [
      `buildkite-agent meta-data set cancel_on_gate_failure_batch:merge_queue \\
  '["pick_test_group_run_order","build","check_oas_snapshot","quick_checks","checks","linting","linting_with_types","check_types"]'
`,
      '.buildkite/scripts/lifecycle/pre_build.sh',
    ],
    label: 'Pre-Build',
    key: 'pre_build',
    timeout_in_minutes: 10,
    agents: { image: minimalImage, ...onDemandAgent('n2-standard-2') },
    retry: retry.anyOnce,
  }),

  // E2E suites (FTR, Scout, Cypress) intentionally do not run in the merge queue.
  // Only Jest unit tests gate the queue.
  commandStep({
    command: '.buildkite/scripts/steps/test/pick_test_group_run_order.sh',
    label: 'Pick Test Group Run Order and Store Cache',
    key: 'pick_test_group_run_order',
    agents: { ...onDemandAgent('n2d-highcpu-8'), ...agentZones(usZones) },
    timeout_in_minutes: 15,
    env: {
      JEST_UNIT_SCRIPT: '.buildkite/scripts/steps/test/jest.sh',
      JEST_UNIT_MAX_MINUTES: '15.0',
      LIMIT_CONFIG_TYPE: 'unit',
      JEST_CONFIGS_DEPS: 'pick_test_group_run_order',
    },
    retry: retry.anyOnce,
  }),

  // Check Types does not need Pre-Build outputs (ES snapshot manifest / CI Stats)
  // and sits on the merge-queue critical path, so start it immediately.
  sharedStep('check_types'),

  waitStep({ depends_on: 'pre_build' }),

  ...spoofStatusChecks(),

  commandStep({
    command: '.buildkite/scripts/steps/on_merge_build_and_metrics.sh',
    label: 'Build Kibana Distribution',
    agents: {
      image: minimalImage,
      ...onDemandAgent('n2d-custom-16-32768'),
      diskSizeGb: 50,
      buildDirectory: '/dev/shm/bk',
      ...agentZones(usZones),
    },
    key: 'build',
    timeout_in_minutes: 60,
    retry: retry.anyOnce,
  }),

  sharedStep('check_oas_snapshot', {
    agents: { ...spotAgent('n2-highmem-4', spotZones.n2), diskSizeGb: 130 },
  }),

  sharedStep('quick_checks', {
    agents: { ...onDemandAgent('n2d-standard-8'), ...agentZones(usZones) },
  }),

  sharedStep('checks'),
  sharedStep('linting'),
  sharedStep('linting_with_types'),

  // The step has no key, so it cannot use commandStep.
  genericStep({
    command: '.buildkite/scripts/steps/ci_stats_ready.sh',
    label: 'Mark CI Stats as ready',
    agents: { image: minimalImage, ...onDemandAgent('n2-standard-2') },
    timeout_in_minutes: 10,
    depends_on: ['build'],
    retry: retry.anyOnce,
  }),

  ...postBuildSteps({ timeoutInMinutes: 10 }),
];
