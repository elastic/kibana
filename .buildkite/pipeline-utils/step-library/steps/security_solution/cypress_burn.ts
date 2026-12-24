/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { commandStep, withAgentOverrides } from '../../helpers.ts';
import { mainTargetBranchOnly, retry, testDefaults } from '../../presets.ts';
import type { Step } from '../../types.ts';

export const cypressBurnSteps = (): readonly Step[] => [
  commandStep({
    ...withAgentOverrides(testDefaults, { enableNestedVirtualization: true }),
    command:
      '.buildkite/scripts/steps/functional/cypress_burn.sh x-pack/solutions/security/plugins/security_solution cypress:changed-specs-only',
    label: '[Soft fail] Defend Workflows Cypress Tests, burning changed specs',
    key: 'defend-workflows-burn',
    env: {
      JOB: 'kibana-defend-workflows-cypress',
      USE_VIRTUALBOX: 'true',
    },
    soft_fail: true,
    retry: retry.none,
    parallelism: 1,
  }),
  commandStep({
    ...withAgentOverrides(testDefaults, { enableNestedVirtualization: true }),
    command:
      '.buildkite/scripts/steps/functional/cypress_burn.sh x-pack/solutions/security/plugins/security_solution cypress:dw:serverless:changed-specs-only',
    label: '[Soft fail] Defend Workflows Cypress Tests on Serverless, burning changed specs',
    key: 'defend-workflows-serverless-burn',
    if: mainTargetBranchOnly,
    env: {
      JOB: 'kibana-defend-workflows-serverless-cypress',
      USE_VIRTUALBOX: 'true',
    },
    soft_fail: true,
    retry: retry.none,
    parallelism: 1,
  }),
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/cypress_burn.sh x-pack/solutions/security/test/security_solution_cypress cypress:changed-specs-only:ess',
    label: '[Soft fail] Security Solution Cypress tests, burning changed specs',
    key: 'security-solution-burn',
    soft_fail: true,
    retry: retry.none,
    parallelism: 1,
  }),
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/cypress_burn.sh x-pack/platform/plugins/shared/osquery cypress:changed-specs-only',
    label: '[Soft fail] Osquery Cypress Tests, burning changed specs',
    key: 'osquery-cypress-burn',
    env: {
      JOB: 'kibana-osquery-cypress',
    },
    timeout_in_minutes: 50,
    soft_fail: true,
    retry: retry.none,
  }),
];
