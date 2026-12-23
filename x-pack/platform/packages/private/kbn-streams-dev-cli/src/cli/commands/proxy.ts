/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Command } from '@kbn/dev-cli-runner';
import { PORTS } from '../../config/constants';
import { DEFAULT_DISTRIBUTOR_URL } from '../../lib/recording/proxy_options';
import type { CliContext } from '../context';
import { runProxyTask } from '../tasks/proxy';

export const proxyCommand: Command<CliContext> = {
  name: 'proxy',
  description: `
    Run the recording proxy in front of streams-config-distributor. Kibana talks to it over
    plain http, and it forwards to the distributor with Kibana's client certificate. \`record\`
    needs it running.
  `,
  flags: {
    string: ['port', 'target', 'cert', 'key', 'ca'],
    help: `
  --port                 port to listen on (default ${PORTS.recordingProxy})
  --target               distributor URL (default ${DEFAULT_DISTRIBUTOR_URL})
  --cert                 client certificate (default: xpack.streams.distributor.ssl.certificate)
  --key                  client key (default: xpack.streams.distributor.ssl.key)
  --ca                   certificate authority (default: xpack.streams.distributor.ssl.certificateAuthorities)`,
  },
  run: async ({ environment, flagsReader }) => {
    await runProxyTask(environment, {
      port: flagsReader.number('port'),
      target: flagsReader.string('target'),
      certificate: flagsReader.string('cert'),
      key: flagsReader.string('key'),
      certificateAuthorities: flagsReader.string('ca'),
    });
  },
};
