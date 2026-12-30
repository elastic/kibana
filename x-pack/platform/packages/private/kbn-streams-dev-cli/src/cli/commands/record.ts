/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFlagError } from '@kbn/dev-cli-errors';
import type { Command } from '@kbn/dev-cli-runner';
import { mergeFlagOptions } from '@kbn/dev-cli-runner';
import { DEFAULT_FLUSH_SECONDS } from '../../lib/recording/record';
import type { CliContext } from '../context';
import { readUnitToPublish } from '../tasks/publish';
import { runRecordTask } from '../tasks/record';
import { TRAFFIC_FLAGS, readTrafficFlags } from '../traffic_flags';
import { PUBLISH_FLAGS } from './publish';

export const recordCommand: Command<CliContext> = {
  name: 'record',
  usage: 'record <name> [--duration <seconds>]',
  description: `
    Record a run into x-pack/platform/packages/private/kbn-streams-recordings/recordings/<name>,
    so tests can replay the metrics, the distributor exchanges and the stats with no stack.
    Name the recording for the state it holds.

    Record publishes a unit and sends traffic, as \`up\` does, and takes the flags of
    \`publish\` and \`traffic\`. It runs for --duration seconds. Without --duration it runs
    until you press Enter, or run \`curl -X POST\` on the stop URL it prints. Run \`fault\`
    from a second terminal to break something while it records, and use --note to write
    down what you did and when.

    Kibana must send its distributor calls to the recording proxy that record starts. Set
    xpack.streams.distributor.url to http://localhost:18444 in config/kibana.dev.yml, or
    start Kibana with --xpack.streams.distributor.url=http://localhost:18444, and restart
    it. Record checks this before it publishes anything, by having Kibana validate the
    unit, and says what to change.
  `,
  flags: mergeFlagOptions(mergeFlagOptions(PUBLISH_FLAGS, TRAFFIC_FLAGS), {
    string: ['description', 'flush-seconds', 'note'],
    boolean: ['force'],
    help: `
  --description          one sentence for the manifest that says what state the recording holds
  --note                 what you did during the run, such as a fault and when. Repeat for several.
  --flush-seconds        wait after the run for the last metrics (default ${DEFAULT_FLUSH_SECONDS})
  --force                replace an existing recording`,
  }),
  run: async ({ environment, flagsReader, addCleanupTask }) => {
    const [name] = flagsReader.getPositionals();
    if (name === undefined) {
      throw createFlagError('Pass the name of the recording, for example `record my_state`.');
    }

    // Read every flag and the unit file first, so a typo fails before the proxy starts.
    const trafficFlags = readTrafficFlags(flagsReader);
    if (trafficFlags.once || trafficFlags.endpoint) {
      throw createFlagError(
        'A recording needs the managed sources of the unit it publishes, so --once and --endpoint do not apply.'
      );
    }
    const unitToPublish = readUnitToPublish({
      template: flagsReader.string('template'),
      configPath: flagsReader.string('config'),
    });

    await runRecordTask(
      environment,
      {
        name,
        unitToPublish,
        trafficFlags,
        description: flagsReader.string('description'),
        flushSeconds: flagsReader.number('flush-seconds'),
        force: flagsReader.boolean('force'),
        notes: flagsReader.arrayOfStrings('note'),
      },
      addCleanupTask
    );
  },
};
