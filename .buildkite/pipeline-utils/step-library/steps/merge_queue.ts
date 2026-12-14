/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { commandStep, gateStep, genericStep, waitStep } from '../helpers.ts';
import {
  agentZones,
  gcpImageAgent,
  onDemandAgent,
  retry,
  spotAgent,
  spotZones,
  usZones,
  withHyperdisk,
} from '../presets.ts';
import type { Step } from '../types.ts';
import { postBuildSteps } from './post_build.ts';

export const mergeQueueEnv = {
  GITHUB_COMMIT_STATUS_ENABLED: 'true',
  GITHUB_COMMIT_STATUS_CONTEXT: 'kibana-ci',
} as const;

// Publishes a success commit status for each required check that runs only on pull requests.
export const spoofStatusChecks = (): readonly Step[] => [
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
        '',
      ].join('\n'),
    },
    agents: {
      ...gcpImageAgent('kibana-minimal-ubuntu-2604'),
      ...spotAgent('n2-standard-2', spotZones.n2),
    },
    timeout_in_minutes: 10,
    retry: retry.anyOnce,
  }),
];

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
    agents: { ...gcpImageAgent('kibana-minimal-ubuntu-2604'), ...onDemandAgent('n2-standard-2') },
    retry: retry.anyOnce,
  }),

  // E2E suites (FTR, Scout, Cypress) intentionally do not run in the merge queue.
  // Only Jest unit tests gate the queue.
  commandStep({
    command: '.buildkite/scripts/steps/test/pick_test_group_run_order.sh',
    label: 'Pick Test Group Run Order and Store Cache',
    key: 'pick_test_group_run_order',
    agents: {
      ...gcpImageAgent('kibana-ubuntu-2404'),
      ...onDemandAgent('n2d-highcpu-8'),
      ...agentZones(usZones),
    },
    timeout_in_minutes: 15,
    env: {
      JEST_UNIT_SCRIPT: '.buildkite/scripts/steps/test/jest.sh',
      VITEST_UNIT_SCRIPT: '.buildkite/scripts/steps/test/vitest.sh',
      JEST_UNIT_MAX_MINUTES: '15.0',
      VITEST_UNIT_MAX_MINUTES: '15.0',
      LIMIT_CONFIG_TYPE: 'unit',
      JEST_CONFIGS_DEPS: 'pick_test_group_run_order',
    },
    retry: retry.anyOnce,
  }),

  // Check Types does not need Pre-Build outputs (ES snapshot manifest / CI Stats)
  // and sits on the merge-queue critical path, so start it immediately.
  gateStep({
    command: '.buildkite/scripts/steps/typecheck/check_types.sh',
    label: 'Check Types',
    agents: {
      ...gcpImageAgent('kibana-ubuntu-2404'),
      ...withHyperdisk(spotAgent('n4-highcpu-32', spotZones.allUS)),
    },
    key: 'check_types',
    timeout_in_minutes: 60,
    env: {
      RESTORE_ARCHIVE: 'true',
      UPLOAD_ARCHIVE: 'true',
    },
    retry: retry.agentLoss,
  }),

  waitStep({ depends_on: 'pre_build' }),

  ...spoofStatusChecks(),

  commandStep({
    command: '.buildkite/scripts/steps/on_merge_build_and_metrics.sh',
    label: 'Build Kibana Distribution',
    agents: {
      ...gcpImageAgent('kibana-minimal-ubuntu-2604'),
      ...onDemandAgent('n2d-custom-16-32768'),
      diskSizeGb: 50,
      buildDirectory: '/dev/shm/bk',
      ...agentZones(usZones),
    },
    key: 'build',
    timeout_in_minutes: 60,
    retry: retry.anyOnce,
  }),

  gateStep({
    command: '.buildkite/scripts/steps/checks/capture_oas_snapshot.sh',
    label: 'Check OAS Snapshot',
    agents: {
      ...gcpImageAgent('kibana-ubuntu-2404'),
      ...spotAgent('n2-highmem-4', spotZones.n2),
      diskSizeGb: 130,
    },
    key: 'check_oas_snapshot',
    timeout_in_minutes: 60,
    retry: retry.agentLoss,
  }),

  gateStep({
    command: '.buildkite/scripts/steps/quick_checks.sh',
    label: 'Quick Checks',
    agents: {
      ...gcpImageAgent('kibana-ubuntu-2404'),
      ...onDemandAgent('n2d-standard-8'),
      ...agentZones(usZones),
    },
    key: 'quick_checks',
    timeout_in_minutes: 60,
    retry: retry.agentLoss,
  }),

  gateStep({
    command: '.buildkite/scripts/steps/checks.sh',
    label: 'Checks',
    agents: { ...gcpImageAgent('kibana-ubuntu-2404'), ...spotAgent('n2-standard-2', spotZones.n2) },
    key: 'checks',
    timeout_in_minutes: 60,
    retry: retry.agentLoss,
  }),

  gateStep({
    command: '.buildkite/scripts/steps/lint.sh',
    label: 'Linting',
    agents: {
      ...gcpImageAgent('kibana-ubuntu-2404'),
      ...withHyperdisk(spotAgent('n4-standard-16', spotZones.n4)),
    },
    key: 'linting',
    timeout_in_minutes: 60,
    retry: retry.agentLoss,
  }),

  gateStep({
    command: '.buildkite/scripts/steps/lint_with_types.sh',
    label: 'Linting (with types)',
    agents: {
      ...gcpImageAgent('kibana-ubuntu-2404'),
      ...withHyperdisk(spotAgent('n4-standard-32', spotZones.n4)),
    },
    key: 'linting_with_types',
    timeout_in_minutes: 60,
    retry: retry.agentLoss,
  }),

  // The step has no key, so it cannot use commandStep.
  genericStep({
    command: '.buildkite/scripts/steps/ci_stats_ready.sh',
    label: 'Mark CI Stats as ready',
    agents: { ...gcpImageAgent('kibana-minimal-ubuntu-2604'), ...onDemandAgent('n2-standard-2') },
    timeout_in_minutes: 10,
    depends_on: ['build'],
    retry: retry.anyOnce,
  }),

  ...postBuildSteps({ timeoutInMinutes: 10 }),
];
