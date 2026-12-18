/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

// Configuration for `knip` (https://knip.dev).
//
// Kibana is a pnpm workspace monorepo. Workspaces are read from `deps.pnpm-workspace.yaml`.
//
// Usage:
//   node scripts/knip [...args]
//
// Find unused root dependencies/devDependencies:
//   node scripts/knip --include dependencies,devDependencies
//
// Scope to a single workspace (its ancestors, including root, are included automatically):
//   node scripts/knip --workspace src/platform/packages/shared/kbn-safer-lodash-set --include unlisted

import { readFileSync } from 'fs';
import { parse } from 'yaml';
import type { KnipConfiguration } from 'knip';

const { packages } = parse(readFileSync(`${__dirname}/deps.pnpm-workspace.yaml`, 'utf8')) as {
  packages: string[];
};

const config: KnipConfiguration = {
  playwright: false,
  cypress: false,
  // @kbn/* and @elastic/* are internal linked packages managed outside of knip.
  // @babel/plugin-* and babel-plugin-* are consumed via require.resolve() in
  // packages/kbn-babel-preset/ which knip cannot trace (it only detects require/import).
  ignoreDependencies: [
    '^@kbn/',
    '^@elastic/',
    '^@babel/plugin-',
    '^babel-plugin-',
    // babel-jest is a transitive dependency of eslint-jest-plugin
    'babel-jest',
    '^eslint-plugin-',
    '@eslint-community/eslint-plugin-eslint-comments',
    // @types/d3-color is used by @elastic/kibana-d3-color; knip can't trace this.
    '@types/d3-color',
    // used by our FTR; knip can't trace this.
    'geckodriver',
    // these are used as Cypress reporters via reporter_config.json; knip can't trace the
    // cypress-multi-reporters -> configFile -> reporterEnabled chain.
    'cypress-multi-reporters',
    'buildkite-test-collector',
    // This provides the moon binary used by @kbn/moon; knip can't trace this.
    '@moonrepo/cli',
    'marge',
    'mocha-junit-reporter',
    'mocha-multi-reporters',
    'mochawesome',
    'mochawesome-merge',
    // oxlint is invoked as a binary via procRunner in @kbn/lint-cli;
    // knip can't trace dynamic cmd invocations.
    'oxlint',
    // Imported by the maps plugin (public/classes/styles/vector/symbol_utils.tsx),
    // which relies on root hoisting; knip can't trace it through the workspace graph.
    'canvg',
    // Declared once in the root package.json but consumed only by kbnGenerated
    // packages, which carry no dependency manifest and resolve everything via root
    // hoisting: svgo by @kbn/dev (src/dev/build/tasks/copy_source_worker.js),
    // http-proxy/@types/http-proxy by @kbn/test-suites-xpack-platform (x-pack/platform/test
    // alerting_api_integration connector_types). Knip attributes those imports to the
    // nested package (which can't declare them), so the root declaration looks unused.
    // NOTE: knip may hint to remove http-proxy/@types/http-proxy because it traces them
    // locally with a complete module graph — keep them: CI's partial graph still flags them.
    'svgo',
    'http-proxy',
    '@types/http-proxy',
    // typescript-7 is invoked via resolveTypeCheckCompiler() in kbn-ts-type-check-cli;
    // knip can't trace dynamic require.resolve() calls.
    'typescript-7',
    // @rsdoctor/rspack-plugin is loaded lazily via nativeRequire() in the
    // @kbn/rspack-optimizer rspack_runtime shim; knip can't trace dynamic require.
    '@rsdoctor/rspack-plugin',
    // Owned by @kbn/connector-specs (which declares its own graphql) and referenced
    // as a dynamic string by @kbn/evals-phoenix-executor's codegen script; the root
    // declaration backs that untraceable usage, so knip's partial graph flags it.
    'graphql',
    // Consumed only by @kbn/cli-dev-mode (packages/kbn-cli-dev-mode/src/base_path_proxy/http2.ts)
    // for the HTTP/2 dev base-path proxy. That package declares no deps and resolves via root
    // hoisting, so knip attributes the imports to it; the root declaration then looks unused on
    // CI's partial graph (it traces fine locally with the complete module graph).
    'http2-proxy',
    'http2-wrapper',
    // mongodb and mongodb-connection-string-url are loaded via dynamic import() in
    // @kbn/connector-specs (the MongoDB connector); knip can't trace dynamic imports.
    'mongodb',
    'mongodb-connection-string-url',
    // Rspack resolves these string entries from create_shared_npm_config.ts;
    // knip does not recognize dependencies referenced this way.
    '@babel/runtime',
    'immer',
    'qs',
    // Imported by the kbn-ui and console packaging webpack configs, which live in packages
    // without their own dependency manifest, so knip attributes the import to those packages.
    'clean-webpack-plugin',
    // Peer dependencies of @prometheus-io/codemirror-promql (pulled in by monaco-promql).
    // autoInstallPeers is disabled, so they must be declared at the root even though
    // nothing in Kibana imports them directly.
    '@codemirror/autocomplete',
    '@codemirror/language',
    '@codemirror/lint',
    '@codemirror/state',
    '@codemirror/view',
    '@lezer/common',
  ],
  workspaces: {
    // Workspace members come from deps.pnpm-workspace.yaml, which knip does not follow via `include`.
    ...Object.fromEntries(packages.map((dir) => [dir, {}])),
    '.': {
      ignore: ['**/node_modules/**', '**/target/**', '**/build/**'],
      entry: ['scripts/**/*.{js,ts}', 'src/**/*.{js,ts,tsx}', 'x-pack/**/*.{js,ts,tsx}'],
      storybook: {
        config: [
          'src/platform/packages/shared/kbn-storybook/src/lib/default_config.ts',
          '**/.storybook/main.{js,ts}',
        ],
      },
      babel: {
        config: [
          'packages/kbn-babel-preset/common_preset.js',
          'packages/kbn-babel-preset/webpack_preset.js',
          'packages/kbn-babel-preset/node_preset.js',
        ],
      },
      webpack: {
        config: [
          'src/platform/plugins/shared/console/packaging/webpack.config.js',
          'src/platform/kbn-ui/side-navigation/packaging/webpack.config.js',
        ],
      },
    },
    'src/platform/packages/shared/kbn-safer-lodash-set': {
      entry: ['set.js', 'setWith.js', 'fp/*.js'],
    },
    'src/platform/packages/private/kbn-esql-scripts': {
      // generate.ts is a standalone CLI invoked via swc-register from the package's generate.sh,
      // not from an index/main entry. Declaring it as an entry lets knip follow its imports.
      entry: ['generate.ts'],
    },
    'src/platform/packages/shared/kbn-jest': {
      // Jest setup/polyfill/serializer files referenced from jest-preset.js via `<rootDir>/...`.
      // knip can't resolve `<rootDir>` inside a shared preset.
      entry: ['**/*.{js,ts}'],
    },
    'x-pack/platform/test': {
      entry: ['**/*.{js,ts,tsx}'],
    },
    'src/platform/packages/private/kbn-scout-reporting': {
      entry: ['**/*.{js,ts}'],
    },
    // The cypress plugin for knip is disabled because it cannot parse the JSX syntax that our config files transitively include.
    // These entries allow knip to follow the cypress config files without parsing the JSX.
    'x-pack/platform/plugins/shared/fleet-cypress': {
      entry: ['**/*.ts'],
    },
    'x-pack/solutions/observability/plugins/apm/ftr_e2e': {
      entry: ['**/*.ts'],
    },
    'x-pack/solutions/security/plugins/security_solution': {
      entry: ['public/management/cypress/**/*.{ts,tsx}'],
    },
  },
};

export default config;
