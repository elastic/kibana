/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Command } from '@kbn/dev-cli-runner';
import type { CliContext } from '../context';
import { runSetup } from '../tasks/setup';

export const setupCommand: Command<CliContext> = {
  name: 'setup',
  description: `
    Add to the kind cluster what the backend services expect from the platform: a route
    to Elasticsearch, the ingest collector (from its own Helm chart), the index collector
    for metrics, and a copy of the project's encryption key for Kibana. Safe to re-run.
  `,
  run: async ({ environment }) => {
    await runSetup(environment);
  },
};
