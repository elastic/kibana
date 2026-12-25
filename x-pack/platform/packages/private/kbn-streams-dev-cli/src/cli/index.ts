/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { RunWithCommands } from '@kbn/dev-cli-runner';
import { GLOBAL_FLAGS } from '../config/settings';
import { faultCommand } from './commands/fault';
import { publishCommand } from './commands/publish';
import { recordCommand } from './commands/record';
import { resetCommand } from './commands/reset';
import { setupCommand } from './commands/setup';
import { statusCommand } from './commands/status';
import { templatesCommand } from './commands/templates';
import { trafficCommand } from './commands/traffic';
import { upCommand } from './commands/up';
import type { CliContext } from './context';
import { createCliContext } from './context';

/** Entry point of `node x-pack/scripts/streams_dev`. */
export const runStreamsDevCli = (): Promise<void> =>
  new RunWithCommands<CliContext>({
    description: `
      Local development environment for the Streams UI, on the real backend services:
      streams-config-distributor, streams-controller and hosted-otel-collector.
    `,
    usage: 'node x-pack/scripts/streams_dev <command> [options]',
    globalFlags: GLOBAL_FLAGS,
    extendContext: createCliContext,
  })
    .command(statusCommand)
    .command(setupCommand)
    .command(templatesCommand)
    .command(publishCommand)
    .command(trafficCommand)
    .command(upCommand)
    .command(recordCommand)
    .command(faultCommand)
    .command(resetCommand)
    .execute();
