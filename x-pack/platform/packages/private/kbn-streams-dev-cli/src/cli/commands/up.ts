/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Command } from '@kbn/dev-cli-runner';
import { mergeFlagOptions } from '@kbn/dev-cli-runner';
import type { CliContext } from '../context';
import { readUnitToPublish, runPublish } from '../tasks/publish';
import { runSetup } from '../tasks/setup';
import { runTrafficTask } from '../tasks/traffic';
import { TRAFFIC_FLAGS, readTrafficFlags } from '../traffic_flags';
import { PUBLISH_FLAGS } from './publish';

export const upCommand: Command<CliContext> = {
  name: 'up',
  description: `
    The whole way in one go: \`setup\`, then \`publish\`, then \`traffic\`. Takes the flags
    of all three.
  `,
  flags: mergeFlagOptions(PUBLISH_FLAGS, TRAFFIC_FLAGS),
  run: async ({ environment, flagsReader, addCleanupTask }) => {
    // Read every flag and the unit file first, so a typo fails before minutes of setup
    // rather than after.
    const trafficFlags = readTrafficFlags(flagsReader);
    const unitToPublish = readUnitToPublish({
      template: flagsReader.string('template'),
      configPath: flagsReader.string('config'),
    });

    await runSetup(environment);
    await runPublish(environment, unitToPublish);
    await runTrafficTask(environment, trafficFlags, addCleanupTask);
  },
};
