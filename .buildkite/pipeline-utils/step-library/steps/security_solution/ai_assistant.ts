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

export const aiAssistantSteps = (): readonly Step[] => [
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:ai_assistant:run:serverless',
    label: 'Serverless AI Assistant - Security Solution Cypress Tests',
    key: 'security-serverless-ai-assistant',
    if: mainTargetBranchOnly,
    parallelism: 1,
  }),
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:ai_assistant:run:ess',
    label: 'AI Assistant - Security Solution Cypress Tests',
    key: 'security-ai-assistant',
    parallelism: 1,
  }),
];
