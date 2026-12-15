/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { RuleTester } from 'eslint';
import type { KibanaPackageManifest } from '@kbn/repo-packages';
import { rules } from '../..';
import { formatSuggestions } from '../helpers/report';

type EncodedModuleType =
  | 'browser-package'
  | 'server-package'
  | 'common-package'
  | 'tests-or-mocks'
  | 'tooling'
  | 'non-package';

interface ModuleSpec {
  pkgId?: string;
  moduleType?: EncodedModuleType;
  manifestType?: KibanaPackageManifest['type'] | 'none';
  devOnly?: boolean;
}

const encode = ({
  pkgId = 'prod-pkg',
  moduleType = 'common-package',
  manifestType = 'shared-common',
  devOnly = false,
}: ModuleSpec): string => `${pkgId}.${moduleType}.${manifestType}.${devOnly}`;

const EXPECTED_SUGGESTION = formatSuggestions([
  'A devOnly package is omitted from production builds and can only be imported by other devOnly packages, tests, or tooling.',
  'If you only need types, convert this to a type-only import (`import type` / `export type`).',
  'If this file is a test or tool, name or place it so it is classified as such (e.g. `*.test.ts`, `mocks/`, `scripts/`).',
  'If this package itself should not ship in production, set `"devOnly": true` in its kibana.jsonc.',
]);

jest.mock('../get_import_resolver', () => ({
  getImportResolver() {
    return {
      resolve(req: string) {
        if (req === 'unresolvable') {
          return null;
        }
        if (req === 'node-mod') {
          return {
            type: 'file',
            absolute: 'node-mod',
            nodeModule: 'node-mod',
          };
        }
        return {
          type: 'file',
          absolute: req,
        };
      },
    };
  },
}));

jest.mock('../helpers/repo_source_classifier', () => {
  const moduleTypes: Record<string, string> = {
    'browser-package': 'browser package',
    'server-package': 'server package',
    'common-package': 'common package',
    'tests-or-mocks': 'tests or mocks',
    tooling: 'tooling',
    'non-package': 'non-package',
  };
  return {
    getRepoSourceClassifier() {
      return {
        classify(path: string) {
          const [pkgId, moduleType, manifestType, devOnly] = path
            .slice(path.lastIndexOf('/') + 1)
            .replace(/\.ts$/, '')
            .split('.');
          return {
            type: moduleTypes[moduleType] ?? 'common package',
            group: 'platform',
            visibility: 'shared',
            repoRel: path,
            pkgInfo: manifestType === 'none' ? undefined : { pkgId: `@kbn/${pkgId}` },
            manifest:
              manifestType === 'none'
                ? undefined
                : {
                    type: manifestType,
                    devOnly: devOnly === 'true',
                  },
          };
        },
      };
    },
  };
});

const tsTester = [
  '@typescript-eslint/parser',
  new RuleTester({
    parser: require.resolve('@typescript-eslint/parser'),
    parserOptions: {
      sourceType: 'module',
      ecmaVersion: 2020,
      ecmaFeatures: {
        jsx: true,
      },
    },
  }),
] as const;

const babelTester = [
  '@babel/eslint-parser',
  new RuleTester({
    parser: require.resolve('@babel/eslint-parser'),
    parserOptions: {
      sourceType: 'module',
      ecmaVersion: 2020,
      requireConfigFile: false,
      babelOptions: {
        presets: ['@kbn/babel-preset/node_preset'],
      },
    },
  }),
] as const;

const PROD_BROWSER: ModuleSpec = { pkgId: 'my-plugin', moduleType: 'browser-package' };
const PROD_SERVER: ModuleSpec = { pkgId: 'my-plugin', moduleType: 'server-package' };
const PROD_COMMON: ModuleSpec = { pkgId: 'my-common', moduleType: 'common-package' };
const DEV_ONLY_PKG: ModuleSpec = { pkgId: 'dev-tools', devOnly: true };
const TEST_HELPER_PKG: ModuleSpec = {
  pkgId: 'my-test-helpers',
  manifestType: 'test-helper',
  moduleType: 'tests-or-mocks',
};
const FUNCTIONAL_TESTS_PKG: ModuleSpec = {
  pkgId: 'my-ftr-suite',
  manifestType: 'functional-tests',
  moduleType: 'tests-or-mocks',
};

const expectedError = (from: ModuleSpec, to: ModuleSpec) => ({
  line: 1,
  messageId: 'DEV_ONLY_IMPORT',
  data: {
    importerPackage: `@kbn/${from.pkgId ?? 'prod-pkg'}`,
    importedPackage: `@kbn/${to.pkgId ?? 'prod-pkg'}`,
    sourcePath: `${encode(from)}.ts`,
    suggestion: EXPECTED_SUGGESTION,
  },
});

for (const [name, tester] of [tsTester, babelTester]) {
  describe(name, () => {
    tester.run('@kbn/imports/no_dev_only_imports', rules.no_dev_only_imports, {
      valid: [
        // Production code importing production code
        {
          filename: `${encode(PROD_BROWSER)}.ts`,
          code: `import { foo } from '${encode({ pkgId: 'other-prod', moduleType: 'browser-package' })}';`,
        },
        {
          filename: `${encode(PROD_SERVER)}.ts`,
          code: `import { foo } from '${encode({ pkgId: 'other-prod', moduleType: 'server-package' })}';`,
        },
        // devOnly package importing another devOnly / test-helper / functional-tests package
        {
          filename: `${encode({ pkgId: 'dev-a', devOnly: true })}.ts`,
          code: `import { foo } from '${encode(DEV_ONLY_PKG)}';`,
        },
        {
          filename: `${encode({ pkgId: 'helper-a', manifestType: 'test-helper' })}.ts`,
          code: `import { foo } from '${encode(DEV_ONLY_PKG)}';`,
        },
        {
          filename: `${encode({ pkgId: 'ftr-a', manifestType: 'functional-tests' })}.ts`,
          code: `import { foo } from '${encode(DEV_ONLY_PKG)}';`,
        },
        // Non-package file (no manifest) importing devOnly package
        {
          filename: `${encode({ pkgId: 'root-script', moduleType: 'non-package', manifestType: 'none' })}.ts`,
          code: `import { foo } from '${encode(DEV_ONLY_PKG)}';`,
        },
        // Test or mock file inside a production package importing devOnly packages
        {
          filename: `${encode({ pkgId: 'my-plugin', moduleType: 'tests-or-mocks' })}.ts`,
          code: `import { foo } from '${encode(DEV_ONLY_PKG)}';`,
        },
        {
          filename: `${encode({ pkgId: 'my-plugin', moduleType: 'tests-or-mocks' })}.ts`,
          code: `import { foo } from '${encode(TEST_HELPER_PKG)}';`,
        },
        // Tooling file inside a production package importing devOnly package
        {
          filename: `${encode({ pkgId: 'my-plugin', moduleType: 'tooling' })}.ts`,
          code: `import { foo } from '${encode(DEV_ONLY_PKG)}';`,
        },
        // Type-only imports and exports from production code
        {
          filename: `${encode(PROD_BROWSER)}.ts`,
          code: `import type { Foo } from '${encode(DEV_ONLY_PKG)}';`,
        },
        {
          filename: `${encode(PROD_SERVER)}.ts`,
          code: `import type Foo from '${encode(DEV_ONLY_PKG)}';`,
        },
        {
          filename: `${encode(PROD_SERVER)}.ts`,
          code: `import type * as Foo from '${encode(DEV_ONLY_PKG)}';`,
        },
        {
          filename: `${encode(PROD_COMMON)}.ts`,
          code: `import { type Foo, type Bar } from '${encode(DEV_ONLY_PKG)}';`,
        },
        {
          filename: `${encode(PROD_COMMON)}.ts`,
          code: `export type { Foo } from '${encode(DEV_ONLY_PKG)}';`,
        },
        {
          filename: `${encode(PROD_COMMON)}.ts`,
          code: `export { type Foo } from '${encode(DEV_ONLY_PKG)}';`,
        },
        // Importing a non-package file, node_module, unresolvable, or dynamic expression
        {
          filename: `${encode(PROD_SERVER)}.ts`,
          code: `import { foo } from '${encode({ pkgId: 'none', moduleType: 'non-package', manifestType: 'none' })}';`,
        },
        {
          filename: `${encode(PROD_SERVER)}.ts`,
          code: `import { foo } from 'node-mod';`,
        },
        {
          filename: `${encode(PROD_SERVER)}.ts`,
          code: `import { foo } from 'unresolvable';`,
        },
        {
          filename: `${encode(PROD_SERVER)}.ts`,
          code: 'const mod = import(dynamicPath);',
        },
      ],

      invalid: [
        // Production browser/server/common importing devOnly: true package
        {
          filename: `${encode(PROD_BROWSER)}.ts`,
          code: `import { foo } from '${encode(DEV_ONLY_PKG)}';`,
          errors: [expectedError(PROD_BROWSER, DEV_ONLY_PKG)],
        },
        {
          filename: `${encode(PROD_SERVER)}.ts`,
          code: `import { foo } from '${encode(DEV_ONLY_PKG)}';`,
          errors: [expectedError(PROD_SERVER, DEV_ONLY_PKG)],
        },
        {
          filename: `${encode(PROD_COMMON)}.ts`,
          code: `import { foo } from '${encode(DEV_ONLY_PKG)}';`,
          errors: [expectedError(PROD_COMMON, DEV_ONLY_PKG)],
        },
        // Production importing test-helper and functional-tests packages
        {
          filename: `${encode(PROD_BROWSER)}.ts`,
          code: `import { foo } from '${encode(TEST_HELPER_PKG)}';`,
          errors: [expectedError(PROD_BROWSER, TEST_HELPER_PKG)],
        },
        {
          filename: `${encode(PROD_SERVER)}.ts`,
          code: `import { foo } from '${encode(FUNCTIONAL_TESTS_PKG)}';`,
          errors: [expectedError(PROD_SERVER, FUNCTIONAL_TESTS_PKG)],
        },
        // Side-effect import
        {
          filename: `${encode(PROD_BROWSER)}.ts`,
          code: `import '${encode(DEV_ONLY_PKG)}';`,
          errors: [expectedError(PROD_BROWSER, DEV_ONLY_PKG)],
        },
        // Mixed type + value import
        {
          filename: `${encode(PROD_BROWSER)}.ts`,
          code: `import { type Foo, bar } from '${encode(DEV_ONLY_PKG)}';`,
          errors: [expectedError(PROD_BROWSER, DEV_ONLY_PKG)],
        },
        // Runtime re-exports (named, mixed, wildcard)
        {
          filename: `${encode(PROD_COMMON)}.ts`,
          code: `export { foo } from '${encode(DEV_ONLY_PKG)}';`,
          errors: [expectedError(PROD_COMMON, DEV_ONLY_PKG)],
        },
        {
          filename: `${encode(PROD_COMMON)}.ts`,
          code: `export { type Foo, bar } from '${encode(DEV_ONLY_PKG)}';`,
          errors: [expectedError(PROD_COMMON, DEV_ONLY_PKG)],
        },
        {
          filename: `${encode(PROD_COMMON)}.ts`,
          code: `export * from '${encode(DEV_ONLY_PKG)}';`,
          errors: [expectedError(PROD_COMMON, DEV_ONLY_PKG)],
        },
        // Dynamic import, require, require.resolve, template literal
        {
          filename: `${encode(PROD_BROWSER)}.ts`,
          code: `const mod = import('${encode(DEV_ONLY_PKG)}');`,
          errors: [expectedError(PROD_BROWSER, DEV_ONLY_PKG)],
        },
        {
          filename: `${encode(PROD_SERVER)}.ts`,
          code: `const mod = require('${encode(DEV_ONLY_PKG)}');`,
          errors: [expectedError(PROD_SERVER, DEV_ONLY_PKG)],
        },
        {
          filename: `${encode(PROD_SERVER)}.ts`,
          code: `const p = require.resolve('${encode(DEV_ONLY_PKG)}');`,
          errors: [expectedError(PROD_SERVER, DEV_ONLY_PKG)],
        },
        {
          filename: `${encode(PROD_SERVER)}.ts`,
          code: `const mod = require(\`${encode(DEV_ONLY_PKG)}\`);`,
          errors: [expectedError(PROD_SERVER, DEV_ONLY_PKG)],
        },
      ],
    });
  });
}

// `export type *` requires TS 5.0 syntax, which @typescript-eslint/parser and Oxlint support
describe(`${tsTester[0]} (export type *)`, () => {
  tsTester[1].run('@kbn/imports/no_dev_only_imports', rules.no_dev_only_imports, {
    valid: [
      {
        filename: `${encode(PROD_COMMON)}.ts`,
        code: `export type * from '${encode(DEV_ONLY_PKG)}';`,
      },
    ],
    invalid: [],
  });
});
