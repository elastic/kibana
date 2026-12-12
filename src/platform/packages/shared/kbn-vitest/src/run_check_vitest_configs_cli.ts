/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { execFileSync } from 'node:child_process';
import Path from 'node:path';

import { createFailError } from '@kbn/dev-cli-errors';
import { run } from '@kbn/dev-cli-runner';
import { REPO_ROOT } from '@kbn/repo-info';

import { getVitestConfigs } from './configs';

const fmtMs = (ms: number): string =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(Math.round(ms) / 1000).toFixed(2)} s`;

const fmtList = (items: Iterable<string>): string =>
  [...items].map((item) => ` - ${item}`).join('\n');

const findNewlyAddedJestConfigs = (baseRef: string): string[] => {
  const output = execFileSync(
    'git',
    ['diff', '--name-only', '--diff-filter=A', `${baseRef}...HEAD`],
    { cwd: REPO_ROOT, encoding: 'utf8' }
  );
  return output
    .split('\n')
    .map((line) => line.trim())
    .filter(
      (line) =>
        /(?:^|\/)jest\.config\.(?:js|cjs)$/.test(line) && !/(?:^|\/)__fixtures__\//.test(line)
    );
};

/** CLI entrypoint for `scripts/check_vitest_configs`. */
export const runCheckVitestConfigsCli = (): void => {
  run(
    async ({ log, flagsReader }) => {
      const start = performance.now();
      const freezeJestBase = flagsReader.string('freeze-jest');

      const {
        configsWithTests,
        emptyConfigs,
        duplicateTestFiles,
        jestVitestOverlaps,
        orphanedUnitTestFiles,
      } = await getVitestConfigs();

      const emptyRel = emptyConfigs.map((cfg) => Path.relative(REPO_ROOT, cfg));
      const orphanedRel = orphanedUnitTestFiles.map((file) => Path.relative(REPO_ROOT, file));
      const addedJestConfigs = freezeJestBase ? findNewlyAddedJestConfigs(freezeJestBase) : [];

      if (emptyRel.length > 0) {
        log.error(
          `The following Vitest configs match no test files. Delete each unused config or add unit tests:\n${fmtList(
            emptyRel
          )}`
        );
      }

      if (duplicateTestFiles.length > 0) {
        const lines = duplicateTestFiles.map(
          ({ testFile, configs }) =>
            `${Path.relative(REPO_ROOT, testFile)} matched by: ${configs
              .map((cfg) => Path.relative(REPO_ROOT, cfg))
              .join(', ')}`
        );
        log.error(
          `The following test files are selected by multiple Vitest configs:\n${fmtList(lines)}`
        );
      }

      if (jestVitestOverlaps.length > 0) {
        const lines = jestVitestOverlaps.map(
          ({ testFile, vitestConfig, jestConfig }) =>
            `${Path.relative(REPO_ROOT, testFile)} owned by both ${Path.relative(
              REPO_ROOT,
              vitestConfig
            )} and ${Path.relative(REPO_ROOT, jestConfig)}`
        );
        log.error(
          `The following test files are owned by both Jest and Vitest configs:\n${fmtList(lines)}`
        );
      }

      if (orphanedRel.length > 0) {
        log.error(
          `The following unit test files are not covered by any Jest or Vitest config:\n${fmtList(
            orphanedRel
          )}`
        );
      }

      if (addedJestConfigs.length > 0) {
        log.error(
          `Adding new unit jest.config.js files is frozen; create a vitest.config.ts instead:\n${fmtList(
            addedJestConfigs
          )}`
        );
      }

      log.info(
        `Summary\n` +
          `  - ${configsWithTests.length} Vitest config(s) with tests.\n` +
          `  - ${emptyRel.length} Vitest config(s) with no tests.\n` +
          `  - ${duplicateTestFiles.length} test file(s) covered by multiple Vitest configs.\n` +
          `  - ${jestVitestOverlaps.length} test file(s) overlapping between Jest and Vitest.\n` +
          `  - ${orphanedRel.length} orphaned unit test file(s) across Jest + Vitest.`
      );

      if (
        emptyRel.length > 0 ||
        duplicateTestFiles.length > 0 ||
        jestVitestOverlaps.length > 0 ||
        orphanedRel.length > 0 ||
        addedJestConfigs.length > 0
      ) {
        throw createFailError('Please resolve the previously logged Vitest config issues.');
      }

      log.success('Checked all Vitest config files in', fmtMs(performance.now() - start));
    },
    {
      description:
        'Check Vitest configs for empty configs, duplicate ownership, Jest/Vitest overlaps, combined orphaned unit tests, and optional --freeze-jest enforcement',
      flags: {
        string: ['freeze-jest'],
        help: `
          --freeze-jest <baseRef>   Reject newly added jest.config.{js,cjs} files since baseRef
        `,
      },
    }
  );
};
