/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseArgs } from 'util';
import {
  DEFAULT_DEV_CONFIG_PATH,
  DEFAULT_DISTRIBUTOR_URL,
  DEFAULT_PROXY_PORT,
  runProxyCommand,
} from './proxy_command';

const USAGE = `Usage: node scripts/streams_fixtures.js <command> [options]

Commands:
  proxy   Run a recording proxy in front of streams-config-distributor.

proxy options:
  --port <n>      Port to listen on (default ${DEFAULT_PROXY_PORT}).
  --target <url>  Distributor URL (default ${DEFAULT_DISTRIBUTOR_URL}).
  --cert <path>   Client certificate (default: xpack.streams.distributor.ssl.certificate).
  --key <path>    Client key (default: xpack.streams.distributor.ssl.key).
  --ca <path>     Certificate authority (default: xpack.streams.distributor.ssl.certificateAuthorities).
  --config <path> Dev config to read the defaults from (default ${DEFAULT_DEV_CONFIG_PATH}).
`;

/** Returns the process exit code. */
export const runStreamsFixturesCli = async (argv: string[]): Promise<number> => {
  const [command, ...rest] = argv;

  if (command !== 'proxy') {
    process.stdout.write(`${USAGE}\n`);
    return command === undefined || command === '--help' ? 0 : 1;
  }

  const { values } = parseArgs({
    args: rest,
    options: {
      port: { type: 'string' },
      target: { type: 'string' },
      cert: { type: 'string' },
      key: { type: 'string' },
      ca: { type: 'string' },
      config: { type: 'string' },
    },
  });

  await runProxyCommand({
    flags: {
      port: values.port === undefined ? undefined : Number(values.port),
      target: values.target,
      certificate: values.cert,
      key: values.key,
      certificateAuthorities: values.ca,
    },
    devConfigPath: values.config,
  });
  return 0;
};
