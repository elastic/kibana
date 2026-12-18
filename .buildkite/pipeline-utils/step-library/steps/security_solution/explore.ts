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

export const exploreSteps = (): readonly Step[] => [
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:explore:run:ess',
    label: 'Explore - Security Solution Cypress Tests',
    key: 'security-explore',
    env: {
      CYPRESS_SHARE_STACKS: 'true',
    },
    parallelism: 2,
  }),
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:explore:run:serverless',
    label: 'Serverless Explore - Security Solution Cypress Tests',
    key: 'security-serverless-explore',
    if: mainTargetBranchOnly,
    parallelism: 4,
  }),
];
