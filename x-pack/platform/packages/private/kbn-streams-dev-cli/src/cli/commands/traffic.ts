/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Command } from '@kbn/dev-cli-runner';
import type { CliContext } from '../context';
import { runTrafficTask } from '../tasks/traffic';
import { TRAFFIC_FLAGS, readTrafficFlags } from '../traffic_flags';

export const trafficCommand: Command<CliContext> = {
  name: 'traffic',
  description: `
    Keep realistic application logs flowing into the sources of the published unit, over
    OTLP and through the ingest collector, like an instrumented application would.

    To test a routing or processing condition, describe the fields and cases you need in
    a file and pass it with --fields; see "Custom fields" in the README.

    To feed a source you created in the map, copy its endpoint and generate an API key in
    its flyout, then pass them with --endpoint and --api-key.
  `,
  flags: TRAFFIC_FLAGS,
  run: async ({ environment, flagsReader, addCleanupTask }) => {
    await runTrafficTask(environment, readTrafficFlags(flagsReader), addCleanupTask);
  },
};
