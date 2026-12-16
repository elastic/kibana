/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFailError } from '@kbn/dev-cli-errors';
import { RunWithCommands } from '@kbn/dev-cli-runner';
import type { ToolingLog } from '@kbn/tooling-log';

import { cleanupScenario } from '../lib/cleanup';
import { resolveConnection } from '../lib/connection';
import { installScenario } from '../lib/install';
import { KibanaClient } from '../lib/kibana_client';
import { resolveScenario } from '../lib/resolve_scenario';
import { scenarios } from '../scenarios';

const FLAG_HELP = `
  --kibana-url   Kibana base URL. Default http://localhost:5601. A dev base path is detected automatically.
  --auth         Basic auth as user:password. Default elastic:changeme.
  --space        Kibana space id. Default default.
`;

const scenarioName = (flags: { _: Array<string | number> }): string => {
  const [name, ...rest] = flags._.map(String);
  if (name !== undefined && rest.length === 0) {
    return name;
  }
  throw createFailError('Name a single scenario.');
};

const run = async (
  mode: 'setup' | 'cleanup',
  flags: { _: Array<string | number> } & Record<string, unknown>,
  log: ToolingLog
): Promise<void> => {
  const scenario = resolveScenario(scenarioName(flags), scenarios);
  const connection = await resolveConnection(flags, log);
  const client = new KibanaClient(connection);

  if (mode === 'setup') {
    await installScenario(scenario, client, log);
    log.success(`Set up ${scenario.name}`);
    return;
  }

  await cleanupScenario(scenario, client, log);
  log.success(`Cleaned up ${scenario.name}`);
};

export const runCli = (): Promise<void> =>
  new RunWithCommands({
    description: 'Create and remove named alerting v2 rule scenarios on a local Kibana.',
    usage: 'node scripts/alerting_scaffold.js <setup|cleanup> <scenario>',
    globalFlags: {
      string: ['kibana-url', 'auth', 'space'],
      help: FLAG_HELP,
    },
  })
    .command({
      name: 'setup',
      description: 'Create the rules for one scenario.',
      usage: 'setup <scenario>',
      run: ({ flags, log }) => run('setup', flags, log),
    })
    .command({
      name: 'cleanup',
      description: 'Delete the rules for one scenario.',
      usage: 'cleanup <scenario>',
      run: ({ flags, log }) => run('cleanup', flags, log),
    })
    .execute();
