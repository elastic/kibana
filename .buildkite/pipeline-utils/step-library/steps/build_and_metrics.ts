/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { commandStep } from '../helpers.ts';
import { agentZones, minimalImage, onDemandAgent, retry, usZones } from '../presets.ts';
import type { Step } from '../types.ts';

// Builds Kibana and reports its metrics, for the pipelines that run on merged commits.
export const buildAndMetrics = (): readonly Step[] => [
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
];
