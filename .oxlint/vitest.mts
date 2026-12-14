/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'node:fs';
import Path from 'node:path';

import { REPO_ROOT } from '@kbn/repo-info';
import { getPackages } from '@kbn/repo-packages';
import type { DummyRuleMap, OxlintOverride } from 'oxlint';

import { RESTRICTED_GLOBALS } from './javascript.mts';

const VITEST_CONFIG_NAMES = [
  'vitest.config.ts',
  'vitest.config.mts',
  'vitest.config.js',
  'vitest.config.mjs',
];

const getVitestOwnedPackageDirs = (): string[] =>
  getPackages(REPO_ROOT).flatMap((pkg) => {
    const dirAbs = Path.resolve(REPO_ROOT, pkg.normalizedRepoRelativeDir);
    const hasVitestConfig = VITEST_CONFIG_NAMES.some((name) =>
      Fs.existsSync(Path.join(dirAbs, name))
    );
    return hasVitestConfig ? [pkg.normalizedRepoRelativeDir] : [];
  });

const VITEST_OWNED_TEST_FILES = getVitestOwnedPackageDirs().map(
  (pkgDir) => `${pkgDir}/**/*.{test,vitest}.{js,mjs,ts,tsx}`
);

export const vitestRules: DummyRuleMap = {
  'vitest/no-focused-tests': 'error',
  'vitest/no-alias-methods': 'error',
};

/**
 * Vitest rules, Jest-global ban inside Vitest-owned tests, and ESM config allowances
 * for `vitest.config.*` files.
 */
export const vitestOverrides: OxlintOverride[] = [
  {
    files: ['**/vitest.config.{ts,mts,js,mjs}'],
    rules: {
      'import/no-default-export': 'off',
      'import/no-commonjs': 'error',
    },
  },
  {
    files: [
      'src/platform/packages/shared/kbn-vitest/src/mocks/**/*.ts',
      'src/platform/packages/shared/kbn-vitest/benchmark.config.ts',
    ],
    rules: {
      'import/no-default-export': 'off',
    },
  },
  {
    files: [
      'src/platform/packages/shared/kbn-vitest/src/negative/__fixtures__/suite_import_error/**',
    ],
    rules: {
      '@kbn/imports/no_unresolvable_imports': 'off',
    },
  },
  ...(VITEST_OWNED_TEST_FILES.length > 0
    ? [
        {
          files: VITEST_OWNED_TEST_FILES,
          env: { jest: false },
          rules: {
            'jest/no-focused-tests': 'off',
            'jest/no-alias-methods': 'off',
            'jest/no-identical-title': 'off',
            'vitest/no-focused-tests': 'error',
            'vitest/no-identical-title': 'error',
            'vitest/no-alias-methods': 'error',
            'vitest/valid-describe-callback': 'error',
            'vitest/hoisted-apis-on-top': 'error',
            'vitest/no-import-node-test': 'error',
            'no-restricted-globals': [
              'error',
              ...RESTRICTED_GLOBALS,
              {
                name: 'jest',
                message:
                  'Use `vi` imported from "vitest" instead of `jest.*` inside Vitest-owned tests.',
              },
            ],
            '@kbn/compat/import-order': 'off',
          },
        } satisfies OxlintOverride,
      ]
    : []),
];
