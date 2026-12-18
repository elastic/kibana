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

export const cloudSecurityPostureSteps = (): readonly Step[] => [
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:cloud_security_posture:run:ess',
    label: 'Cloud Security Posture Cypress Tests',
    key: 'cloud-security-posture',
    env: {
      JOB: 'kibana-cloud-security-posture-cypress',
      SKIP_BK_ANALYTICS: 'true',
    },
    parallelism: 1,
  }),
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:cloud_security_posture:run:serverless',
    label: 'Cloud Security Posture Cypress Tests on Serverless',
    key: 'cloud-security-posture-serverless',
    if: mainTargetBranchOnly,
    env: {
      JOB: 'kibana-cloud-security-posture-serverless-cypress',
      SKIP_BK_ANALYTICS: 'true',
    },
    parallelism: 1,
  }),
];
