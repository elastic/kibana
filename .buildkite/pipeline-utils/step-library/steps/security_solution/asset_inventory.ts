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

export const assetInventorySteps = (): readonly Step[] => [
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:asset_inventory:run:ess',
    label: 'Asset Inventory Cypress Tests',
    key: 'asset-inventory',
    env: {
      JOB: 'kibana-asset-inventory-cypress',
      SKIP_BK_ANALYTICS: 'true',
    },
    parallelism: 1,
  }),
  commandStep({
    ...testDefaults,
    command:
      '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:asset_inventory:run:serverless',
    label: 'Asset Inventory Cypress Tests on Serverless',
    key: 'asset-inventory-serverless',
    if: mainTargetBranchOnly,
    env: {
      JOB: 'kibana-asset-inventory-serverless-cypress',
      SKIP_BK_ANALYTICS: 'true',
    },
    parallelism: 1,
  }),
];
