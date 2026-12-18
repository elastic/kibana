/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import fs from 'fs';
import path from 'path';
import { expect } from '@kbn/scout-security/api';
import { getPlaywrightTagsFor } from '@kbn/scout-security';
import { apiTest, testData } from '../fixtures';
import {
  ALERTZERO_FLOOR_TARGET,
  LIBRARY_TARGET,
  expectedForTarget,
  ORIGINAL_TARGET,
  createContractContext,
  readSettings,
  restoreSettings,
  runScenario,
} from '../fixtures/alert_analysis/contract';
import type { ContractTarget, ScenarioResult } from '../fixtures/alert_analysis/contract';
import { startMockModel } from '../fixtures/alert_analysis/mock_model';
import type { MockModel } from '../fixtures/alert_analysis/mock_model';
import { CONTRACT_SCENARIOS } from '../fixtures/alert_analysis/scenarios';

/**
 * The workflows that this suite checks. The original is the reference: it alone records the
 * expected results. Every other target must match them, on the paths it has.
 */
const TARGETS: ContractTarget[] = [ORIGINAL_TARGET, ALERTZERO_FLOOR_TARGET, LIBRARY_TARGET];

const EXPECTED_FILE = path.join(__dirname, '../fixtures/alert_analysis/contract_expected.json');
const UPDATE_EXPECTED = process.env.UPDATE_ALERT_ANALYSIS_CONTRACT === '1';
const SCENARIO_TIMEOUT_MS = 300_000;

const readExpected = (): Record<string, ScenarioResult> =>
  fs.existsSync(EXPECTED_FILE) ? JSON.parse(fs.readFileSync(EXPECTED_FILE, 'utf8')) : {};

const sortKeys = <T>(value: T): T =>
  Array.isArray(value)
    ? (value.map(sortKeys) as unknown as T)
    : value && typeof value === 'object'
      ? (Object.fromEntries(
          Object.entries(value as Record<string, unknown>)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, inner]) => [key, sortKeys(inner)])
        ) as T)
      : value;

// Local only: the mock model listens on the runner's loopback address, which a Cloud Kibana cannot reach.
const LOCAL_STATEFUL_TAGS = getPlaywrightTagsFor('stateful', 'classic', 'local');

apiTest.describe(
  'Alert Analysis workflow contract (mocked model)',
  { tag: [...LOCAL_STATEFUL_TAGS] },
  () => {
    let headers: Record<string, string>;
    let mockModel: MockModel;
    let originalSettings: Record<string, unknown>;
    const recorded: Record<string, ScenarioResult> = {};

    // While updating, the original has just recorded its new result but the file is only written in
    // afterAll, so a copy must be checked against that result, not the old file. The tests run in
    // order on one worker, so the original runs first; a copy run on its own has nothing recorded
    // and uses the file.
    const expectedFor = (key: string): ScenarioResult | undefined =>
      (UPDATE_EXPECTED ? recorded[key] : undefined) ?? readExpected()[key];

    apiTest.beforeAll(async ({ samlAuth, apiServices, apiClient }) => {
      const credentials = await samlAuth.asInteractiveUser('admin');
      headers = { ...credentials.cookieHeader, ...testData.COMMON_HEADERS };
      // Every scenario overwrites the default space's settings, so keep them to put them back.
      originalSettings = await readSettings(apiClient, headers);
      mockModel = await startMockModel({ apiServices, name: 'alert-analysis-contract-model' });
    });

    apiTest.afterAll(async ({ apiClient }) => {
      try {
        await restoreSettings(apiClient, headers, originalSettings);
      } finally {
        await mockModel.stop();
      }
      if (UPDATE_EXPECTED) {
        fs.writeFileSync(
          EXPECTED_FILE,
          `${JSON.stringify(sortKeys({ ...readExpected(), ...recorded }), null, 2)}\n`
        );
      }
    });

    for (const target of TARGETS) {
      // Only the original records. A copy shares the original's keys, so letting it record
      // would overwrite the reference with its own result instead of checking against it.
      const recordsExpected = UPDATE_EXPECTED && target === ORIGINAL_TARGET;
      for (const scenario of CONTRACT_SCENARIOS.filter(
        ({ id }) => !target.excludedScenarioIds?.includes(id)
      )) {
        for (const contractPath of scenario.paths.filter((p) => target.paths.includes(p))) {
          const key = `${contractPath}/${scenario.id}`;

          apiTest(
            `${target.label} ${contractPath}: ${scenario.description} [${scenario.id}]`,
            async ({ apiClient, esClient }) => {
              apiTest.setTimeout(SCENARIO_TIMEOUT_MS);
              const result = await runScenario({
                context: createContractContext(apiClient, esClient, headers, mockModel),
                target,
                path: contractPath,
                scenario,
              });

              if (recordsExpected) {
                recorded[key] = result;
                return;
              }
              const expected = expectedFor(key);
              if (!expected) {
                throw new Error(
                  `No expected result for ${key}; run with UPDATE_ALERT_ANALYSIS_CONTRACT=1`
                );
              }
              expect(sortKeys(result)).toStrictEqual(sortKeys(expectedForTarget(expected, target)));
            }
          );
        }
      }
    }
  }
);
