/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFlagError } from '@kbn/dev-cli-errors';
import type { Command } from '@kbn/dev-cli-runner';
import { DEFAULT_FLUSH_SECONDS } from '../../lib/recording/record';
import type { CliContext } from '../context';
import { runRecordTask } from '../tasks/record';

export const recordCommand: Command<CliContext> = {
  name: 'record',
  usage: 'record <name> --run "<command>"',
  description: `
    Record the metrics, the distributor exchanges and the stats of a run into
    x-pack/platform/plugins/shared/streams/test/fixtures/recordings/<name>, so tests can
    replay it with no stack. The recording proxy must run (see \`proxy\`) and Kibana must
    point at it. Name the recording for the state it holds.
  `,
  flags: {
    string: ['run', 'description', 'flush-seconds'],
    boolean: ['force'],
    help: `
  --run                  shell command that publishes the unit and sends traffic, and exits
  --description          one sentence for the manifest that says what state the recording holds
  --flush-seconds        wait after the run for the last metrics (default ${DEFAULT_FLUSH_SECONDS})
  --force                replace an existing recording`,
  },
  run: async ({ environment, flagsReader }) => {
    const [name] = flagsReader.getPositionals();
    if (name === undefined) {
      throw createFlagError('Pass the name of the recording, for example `record my_state`.');
    }

    await runRecordTask(environment, {
      name,
      run: flagsReader.string('run'),
      description: flagsReader.string('description'),
      flushSeconds: flagsReader.number('flush-seconds'),
      force: flagsReader.boolean('force'),
    });
  },
};
