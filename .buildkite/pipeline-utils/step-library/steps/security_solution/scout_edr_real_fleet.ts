/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { commandStep } from '../../helpers.ts';
import { mainTargetBranchOnly, pdBalanced, retry, spotAgent, spotZones } from '../../presets.ts';
import type { Step } from '../../types.ts';

const edrRealFleetAgents = {
  ...spotAgent('n2-highmem-4', spotZones.n2),
  ...pdBalanced,
  enableNestedVirtualization: true,
};

const SCRIPT = '.buildkite/scripts/steps/test/scout_edr_real_fleet.sh';

// ECH runs as three parallel steps, one per group of the script, so the slowest takes about half
// of the old sequential step and a failure retries only its own group.
const echGroups = [
  { group: 'shared_host', name: 'shared host', key: 'shared-host' },
  { group: 'tamper_uninstall', name: 'tamper uninstall', key: 'tamper-uninstall' },
  { group: 'tamper_unenroll', name: 'tamper unenroll', key: 'tamper-unenroll' },
] as const;

export const scoutEdrRealFleetSteps = (): readonly Step[] => [
  ...echGroups.map(({ group, name, key }) =>
    commandStep({
      command: `${SCRIPT} stateful ${group}`,
      label: `Scout EDR Real Fleet - ECH - ${name}`,
      key: `scout-edr-real-fleet-ech-${key}`,
      agents: edrRealFleetAgents,
      depends_on: ['build'],
      // Each group starts its own stack; the slowest group takes about 27 min.
      timeout_in_minutes: 60,
      retry: retry.agentLossOrAnyOnce,
    })
  ),
  commandStep({
    command: `${SCRIPT} serverless`,
    label: 'Scout EDR Real Fleet - Serverless',
    key: 'scout-edr-real-fleet-serverless',
    if: mainTargetBranchOnly,
    agents: edrRealFleetAgents,
    depends_on: ['build'],
    // UI stack, then API stack. ECH is three separate steps.
    timeout_in_minutes: 120,
    retry: retry.agentLossOrAnyOnce,
  }),
];
