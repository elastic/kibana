/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { execFileSync } from 'node:child_process';
import { accessSync, constants, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const REPO_ROOT = resolve(__dirname, '../../..');

interface FlakyGroup {
  readonly key: string;
  readonly name: string;
  readonly command: string;
  readonly env?: Readonly<Record<string, string>>;
}

interface FlakyGroupsFile {
  readonly groups: readonly FlakyGroup[];
}

function loadGroups(): readonly FlakyGroup[] {
  const raw = readFileSync(join(__dirname, 'groups.json'), 'utf8');
  return (JSON.parse(raw) as FlakyGroupsFile).groups;
}

describe('flaky_tests groups.json', () => {
  it('points every cypress group to an existing executable script', () => {
    const groups = loadGroups();
    expect(groups.length).toBeGreaterThan(0);

    for (const group of groups) {
      expect(group.command).toBeTruthy();
      const [scriptPath] = group.command.split(/\s+/);
      const absolutePath = join(REPO_ROOT, scriptPath);
      expect(() => accessSync(absolutePath, constants.X_OK)).not.toThrow();
    }
  });

  it('emits group command and merged env from pipeline.ts', () => {
    const output = execFileSync(process.execPath, [join(__dirname, 'pipeline.ts')], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        UUID: 'test-uuid',
        KIBANA_FLAKY_TEST_RUNNER_CONFIG_V1: JSON.stringify([
          { type: 'group', key: 'cypress/security_solution_explore', count: 2 },
          { type: 'group', key: 'cypress/asset_inventory_serverless', count: 1 },
        ]),
      },
    });

    const parsed = JSON.parse(output) as {
      steps: Array<{ command?: string; env?: Record<string, string | number> }>;
    };
    const exploreStep = parsed.steps.find(
      (step) =>
        step.command ===
        '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:explore:run:ess'
    );
    const assetStep = parsed.steps.find(
      (step) =>
        step.command ===
        '.buildkite/scripts/steps/functional/security_solution_cypress.sh cypress:asset_inventory:run:serverless'
    );

    expect(exploreStep?.env).toMatchObject({
      CYPRESS_SHARE_STACKS: 'true',
      RUN_ALL_TESTS: 'true',
      CLI_NUMBER: 1,
      CLI_COUNT: 1,
    });
    expect(assetStep?.env).toMatchObject({
      JOB: 'kibana-asset-inventory-serverless-cypress',
      SKIP_BK_ANALYTICS: 'true',
      RUN_ALL_TESTS: 'true',
    });
  });
});
