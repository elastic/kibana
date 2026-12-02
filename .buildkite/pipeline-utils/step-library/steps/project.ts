/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { commandStep } from '../helpers.ts';
import { gcpImageAgent, onDemandAgent, retry, spotAgent, spotZones } from '../presets.ts';
import type { Step } from '../types.ts';

const buildProjectImage = commandStep({
  command: '.buildkite/scripts/steps/artifacts/docker_image.sh',
  label: 'Build Project Image',
  key: 'build_project_image',
  agents: spotAgent('n2-standard-16', spotZones.n2),
  timeout_in_minutes: 90,
  retry: retry.agentLoss,
});

export const buildProjectSteps = (): readonly Step[] => [{ ...buildProjectImage, soft_fail: true }];

// Project deploy keys are only granted to kibana-deploy-project-from-pr, so the PR build hands the deploy off to it
export const deployProjectSteps = (): readonly Step[] => [
  commandStep({
    command: '.buildkite/scripts/steps/trigger_from_pr.sh kibana-deploy-project-from-pr',
    label: 'Trigger Project Deployment',
    key: 'deploy_project',
    agents: {
      ...gcpImageAgent('kibana-minimal-ubuntu-2604'),
      ...onDemandAgent('n2-standard-2'),
    },
    timeout_in_minutes: 10,
    retry: { automatic: [{ exit_status: -1, limit: 1 }] },
  }),
];
