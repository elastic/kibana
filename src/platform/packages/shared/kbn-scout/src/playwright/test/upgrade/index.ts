/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { REPO_ROOT } from '@kbn/repo-info';
import {
  UPGRADE_PHASES,
  UPGRADE_PHASE_ENV,
  UPGRADE_PHASE_SPEC_FILES,
  UPGRADE_RUN_DIR_ENV,
  type UpgradePhase,
} from '../../../upgrade/constants';
import {
  getUpgradePhaseOfSpec,
  getUpgradeScenario,
  isUpgradeScenarioPrepared,
  loadUpgradeRecord,
  saveUpgradeRecord,
  saveUpgradeTestResult,
  type UpgradeRecordData,
  type UpgradeTestStatus,
} from '../../../upgrade/run_files';
import { apiTest } from '../api';

export interface UpgradeFixture {
  /** `prepare` runs on the start version, `verify` on the version after the upgrade. */
  readonly phase: UpgradePhase;
  /** Unique id of the scenario, derived from its folder. */
  readonly scenario: string;
  /** A Kibana space for this scenario alone. It exists before the first prepare test runs. */
  readonly spaceId: string;
  /** Prepare only: stores values for verify. Several calls are merged. */
  saveRecord: (data: UpgradeRecordData) => void;
  /** Verify only: returns what prepare stored. */
  loadRecord: <T extends UpgradeRecordData = UpgradeRecordData>() => T;
}

interface UpgradeTestFixtures {
  upgrade: UpgradeFixture;
  upgradeTestResult: void;
}

const RUN_COMMAND = 'node scripts/scout run-upgrade-tests';

const isUpgradePhase = (value: string | undefined): value is UpgradePhase =>
  UPGRADE_PHASES.some((phase) => phase === value);

const getRunContext = (specFile: string): { phase: UpgradePhase; runDir: string } => {
  const phase = process.env[UPGRADE_PHASE_ENV];
  const runDir = process.env[UPGRADE_RUN_DIR_ENV];

  if (!isUpgradePhase(phase) || !runDir) {
    throw new Error(
      `Upgrade tests need the upgrade runner, which starts the old version, upgrades it and runs each phase. Use '${RUN_COMMAND}'.`
    );
  }

  if (getUpgradePhaseOfSpec(specFile) !== phase) {
    throw new Error(
      `'${specFile}' was run in the '${phase}' phase. An upgrade scenario has a '${UPGRADE_PHASE_SPEC_FILES.prepare}' and a '${UPGRADE_PHASE_SPEC_FILES.verify}', and each runs in its own phase only.`
    );
  }

  return { phase, runDir };
};

/**
 * Test type for upgrade scenarios: `prepare.spec.ts` creates state on the start version and
 * `verify.spec.ts` checks that state after the upgrade. Both run in separate processes, so the
 * record is the only way to pass values from one to the other.
 */
export const upgradeTest = apiTest.extend<UpgradeTestFixtures>({
  upgrade: async ({ kbnClient, log }, use, testInfo) => {
    const { phase, runDir } = getRunContext(testInfo.file);
    const { id: scenario, spaceId } = getUpgradeScenario(testInfo.file, REPO_ROOT);

    if (phase === 'prepare') {
      // Create or reuse, so that a prepare with several tests gets the same space.
      await kbnClient.request({
        method: 'POST',
        path: '/api/spaces/space',
        body: { id: spaceId, name: spaceId, disabledFeatures: [] },
        ignoreErrors: [409],
      });
      log.debug(`[upgrade] scenario '${scenario}' prepares in space '${spaceId}'`);
    } else {
      testInfo.skip(
        !isUpgradeScenarioPrepared(runDir, scenario),
        `The prepare of upgrade scenario '${scenario}' did not pass, so there is nothing to verify`
      );
    }

    await use({
      phase,
      scenario,
      spaceId,
      saveRecord: (data) => {
        if (phase !== 'prepare') {
          throw new Error(`'upgrade.saveRecord()' can only be called in the prepare phase`);
        }
        saveUpgradeRecord(runDir, scenario, data);
      },
      loadRecord: <T extends UpgradeRecordData = UpgradeRecordData>() => {
        if (phase !== 'verify') {
          throw new Error(`'upgrade.loadRecord()' can only be called in the verify phase`);
        }
        return loadUpgradeRecord<T>(runDir, scenario);
      },
    });
  },

  // Reports every test to the runner, which fails the run when a prepared scenario has no verify result.
  upgradeTestResult: [
    async ({}, use, testInfo) => {
      await use();

      const runDir = process.env[UPGRADE_RUN_DIR_ENV];
      const phase = process.env[UPGRADE_PHASE_ENV];
      if (!runDir || !isUpgradePhase(phase)) {
        return;
      }

      const { id: scenario, dir } = getUpgradeScenario(testInfo.file, REPO_ROOT);
      const status: UpgradeTestStatus = testInfo.status ?? 'failed';
      saveUpgradeTestResult(runDir, testInfo.testId, {
        scenario,
        dir,
        phase,
        title: testInfo.title,
        status,
      });
    },
    { auto: true },
  ],
});
