/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { RunWithCommands } from '@kbn/dev-cli-runner';
import { cli as reportingCLI } from '@kbn/scout-reporting';
import { pickCmd } from './pick';
import { updateTestConfigManifests } from './manifests';
import { startServerCmd } from './start_server';
import { runTestsCmd } from './run_tests';
import { runUpgradeTestsCmd } from './run_upgrade_tests';
import { runPlaywrightTestCheckCmd } from './run_playwright_test_check';
import { discoverPlaywrightConfigsCmd } from './config_discovery';
import { resolveTestingScopeCmd } from './resolve_testing_scope';
import { createTestTracks } from './create_test_tracks';
import { generateCmd } from './generate';
import { auditCmd } from './audit';
import { doctorCmd } from './doctor';

export async function run() {
  await new RunWithCommands(
    {
      description: 'Scout CLI',
    },
    [
      pickCmd,
      startServerCmd,
      runTestsCmd,
      runUpgradeTestsCmd,
      runPlaywrightTestCheckCmd,
      discoverPlaywrightConfigsCmd,
      resolveTestingScopeCmd,
      reportingCLI.initializeReportDatastream,
      reportingCLI.uploadEvents,
      reportingCLI.updateTestConfigStats,
      reportingCLI.exportTestConfigStats,
      reportingCLI.discoverFlakyTests,
      createTestTracks,
      updateTestConfigManifests,
      generateCmd,
      auditCmd,
      doctorCmd,
    ]
  ).execute();
}
