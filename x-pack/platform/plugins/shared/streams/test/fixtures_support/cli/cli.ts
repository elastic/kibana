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
import { runRecordCommand } from './record_command';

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

  record <name>   Record metrics, distributor exchanges and expected stats into fixtures/recordings/<name>.
                  The proxy must run, and Kibana must point at it.

record options:
  --run <command>       Shell command that publishes the unit and sends traffic. Required.
  --unit-id <id>        Unit whose metrics to capture (default default).
  --proxy-url <url>     Recording proxy (default http://localhost:${DEFAULT_PROXY_PORT}).
  --kibana-url <url>    Kibana (default http://localhost:5601).
  --es-url <url>        Elasticsearch (default https://localhost:9200).
  --es-ca <path>        CA certificate of Elasticsearch (default the Kibana dev CA, which pnpm es serverless uses).
  --auth <user:pass>    Credentials for Kibana and Elasticsearch (default elastic_serverless:changeme).
  --flush-seconds <n>   Wait after the run for the last metrics (default 45).
  --description <text>  One sentence for the manifest that says what state the recording holds.
  --force               Replace an existing recording.
`;

/** Returns the process exit code. */
export const runStreamsFixturesCli = async (argv: string[]): Promise<number> => {
  const [command, ...rest] = argv;

  if (command === 'record') {
    const { values, positionals } = parseArgs({
      args: rest,
      allowPositionals: true,
      options: {
        run: { type: 'string' },
        'unit-id': { type: 'string' },
        'proxy-url': { type: 'string' },
        'kibana-url': { type: 'string' },
        'es-url': { type: 'string' },
        'es-ca': { type: 'string' },
        auth: { type: 'string' },
        'flush-seconds': { type: 'string' },
        force: { type: 'boolean' },
        description: { type: 'string' },
      },
    });
    const [name] = positionals;
    if (name === undefined) {
      process.stdout.write(`${USAGE}\n`);
      return 1;
    }

    await runRecordCommand({
      name,
      run: values.run,
      unitId: values['unit-id'],
      proxyUrl: values['proxy-url'],
      kibanaUrl: values['kibana-url'],
      esUrl: values['es-url'],
      esCa: values['es-ca'],
      auth: values.auth,
      flushSeconds:
        values['flush-seconds'] === undefined ? undefined : Number(values['flush-seconds']),
      force: values.force,
      description: values.description,
    });
    return 0;
  }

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
