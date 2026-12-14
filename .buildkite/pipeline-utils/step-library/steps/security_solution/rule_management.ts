/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { commandStep } from '../../helpers.ts';
import { mainTargetBranchOnly, testDefaults } from '../../presets.ts';
import type { Step } from '../../types.ts';

export const ruleManagementSteps = (): readonly Step[] => [
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:rule_management:run:serverless',
    label: 'Serverless Rule Management - Security Solution Cypress Tests',
    key: 'security-serverless-rule-management',
    if: mainTargetBranchOnly,
    parallelism: 8,
  }),
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:rule_management:prebuilt_rules:customization:run:serverless',
    label:
      'Serverless Rule Management - Prebuilt Rules Customization - Security Solution Cypress Tests',
    key: 'security-serverless-rule-management-prebuilt-customization',
    if: mainTargetBranchOnly,
    parallelism: 1,
  }),
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:rule_management:prebuilt_rules:installation:run:serverless',
    label:
      'Serverless Rule Management - Prebuilt Rules Installation - Security Solution Cypress Tests',
    key: 'security-serverless-rule-management-prebuilt-installation',
    if: mainTargetBranchOnly,
    parallelism: 2,
  }),
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:rule_management:prebuilt_rules:management:run:serverless',
    label:
      'Serverless Rule Management - Prebuilt Rules Management - Security Solution Cypress Tests',
    key: 'security-serverless-rule-management-prebuilt-management',
    if: mainTargetBranchOnly,
    parallelism: 1,
  }),
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:rule_management:prebuilt_rules:upgrade:run:serverless',
    label: 'Serverless Rule Management - Prebuilt Rules Upgrade - Security Solution Cypress Tests',
    key: 'security-serverless-rule-management-prebuilt-upgrade',
    if: mainTargetBranchOnly,
    parallelism: 2,
  }),
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:rule_management:run:ess',
    label: 'Rule Management - Security Solution Cypress Tests',
    key: 'security-rule-management',
    parallelism: 6,
  }),
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:rule_management:prebuilt_rules:customization:run:ess',
    label: 'Rule Management - Prebuilt Rules Customization - Security Solution Cypress Tests',
    key: 'security-rule-management-prebuilt-customization',
    env: {
      CYPRESS_SHARE_STACKS: 'true',
    },
    parallelism: 1,
  }),
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:rule_management:prebuilt_rules:installation:run:ess',
    label: 'Rule Management - Prebuilt Rules Installation - Security Solution Cypress Tests',
    key: 'security-rule-management-prebuilt-installation',
    env: {
      CYPRESS_SHARE_STACKS: 'true',
    },
    parallelism: 1,
  }),
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:rule_management:prebuilt_rules:management:run:ess',
    label: 'Rule Management - Prebuilt Rules Management - Security Solution Cypress Tests',
    key: 'security-rule-management-prebuilt-management',
    env: {
      CYPRESS_SHARE_STACKS: 'true',
    },
    parallelism: 1,
  }),
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:rule_management:prebuilt_rules:upgrade:run:ess',
    label: 'Rule Management - Prebuilt Rules Upgrade - Security Solution Cypress Tests',
    key: 'security-rule-management-prebuilt-upgrade',
    env: {
      CYPRESS_SHARE_STACKS: 'true',
    },
    parallelism: 2,
  }),
];
