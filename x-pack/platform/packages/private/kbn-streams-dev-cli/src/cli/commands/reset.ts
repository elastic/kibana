/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Command } from '@kbn/dev-cli-runner';
import type { CliContext } from '../context';
import { runReset } from '../tasks/reset';

export const resetCommand: Command<CliContext> = {
  name: 'reset',
  description: `
    Back to an empty map: clear the unit in Kibana (which revokes its API keys), delete the
    StreamUnit and the data it wrote.
  `,
  flags: {
    boolean: ['platform'],
    help: `
  --platform             also remove what \`setup\` added to the cluster and undo its
                         changes to the controller's dev/values.yaml`,
  },
  run: async ({ environment, flagsReader }) => {
    await runReset(environment, { platform: flagsReader.boolean('platform') });
  },
};
