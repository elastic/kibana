/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Command } from '@kbn/dev-cli-runner';
import {
  parseRunUpgradeTestsFlags,
  runUpgradeTests,
  RUN_UPGRADE_TESTS_FLAG_OPTIONS,
} from '../upgrade';

/**
 * Run upgrade scenarios from a released version to the current one
 */
export const runUpgradeTestsCmd: Command<void> = {
  name: 'run-upgrade-tests',
  description: `
  Run Scout upgrade scenarios against a real upgrade on this machine.

  Starts a released Elasticsearch and Kibana, runs every 'prepare.spec.ts', stops both, starts the
  current version on the same data and runs every 'verify.spec.ts'.

  Note:
    This starts and stops its own servers. Make sure no Scout test server is running.

  Common usage:
    node scripts/scout run-upgrade-tests --config <plugin>/test/scout_upgrade/api/playwright.config.ts
  `,
  flags: RUN_UPGRADE_TESTS_FLAG_OPTIONS,
  run: async ({ flagsReader, log }) => {
    await runUpgradeTests(log, parseRunUpgradeTestsFlags(flagsReader));
  },
};
