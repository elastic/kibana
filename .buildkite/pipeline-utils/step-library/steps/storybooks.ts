/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { commandStep } from '../helpers.ts';
import { withHyperdisk, retry, spotAgent, spotZones } from '../presets.ts';
import type { Step } from '../types.ts';

export const storybooks = ({
  dependsOn,
  timeoutInMinutes = 80,
}: { dependsOn?: readonly string[]; timeoutInMinutes?: number } = {}): readonly Step[] => [
  commandStep({
    command: '.buildkite/scripts/steps/storybooks/build_and_upload.sh',
    label: 'Build Storybooks',
    agents: withHyperdisk(spotAgent('n4-standard-16', spotZones.n4)),
    key: 'storybooks',
    ...(dependsOn && { depends_on: [...dependsOn] }),
    timeout_in_minutes: timeoutInMinutes,
    retry: retry.agentLoss,
  }),
];
