/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'node:path';

import type { ViteUserConfig } from 'vitest/config';
import { REPO_ROOT } from '@kbn/repo-info';

import {
  kbnAssetsPlugin,
  kbnBarrelFlattenPlugin,
  kbnImportReportPlugin,
  kbnResolverPlugin,
  kbnSyntaxTransformsPlugin,
} from './plugins';
import {
  CiStatsVitestReporter,
  CompletionSentinelReporter,
  JUnitVitestReporter,
  SlowTestVitestReporter,
} from './reporters';

export const VITEST_TEST_INCLUDE = ['**/*.test.{js,mjs,ts,tsx}', '**/*.vitest.{js,mjs,ts,tsx}'];
export const VITEST_TEST_EXCLUDE = [
  '**/node_modules/**',
  '**/integration_tests/**',
  '**/__fixtures__/**',
  '**/target/**',
  '**/dist/**',
];

export const VITEST_FS_MODULE_CACHE_PATH = Path.resolve(REPO_ROOT, 'data/vitest-cache');
export const VITEST_COVERAGE_DIR = Path.resolve(REPO_ROOT, 'target/kibana-coverage/vitest');

const SETUP_DIR = Path.resolve(__dirname, 'setup');
const SCOUT_VITEST_REPORTER_PATH = Path.resolve(
  REPO_ROOT,
  'src/platform/packages/private/kbn-scout-reporting/src/reporting/vitest/index.js'
);

const isScoutReporterEnabled = (): boolean =>
  ['1', 'yes', 'true'].includes((process.env.SCOUT_REPORTER_ENABLED ?? '').toLowerCase());

/** Overrides accepted by `createVitestNodeConfig`, including top-level `isolate` shorthand. */
export interface VitestNodeConfigOverrides extends ViteUserConfig {
  isolate?: boolean;
}

/** Builds the default Node setup file list for `@kbn/vitest`. */
export const getDefaultNodeSetupFiles = (): string[] => [
  Path.resolve(SETUP_DIR, 'disallow_code_generation.ts'),
  Path.resolve(SETUP_DIR, 'stack_trace_limit.ts'),
  Path.resolve(SETUP_DIR, 'mocks.moment_timezone.ts'),
  Path.resolve(SETUP_DIR, 'jest_compat_bridge.ts'),
  ...(process.env.CI ? [Path.resolve(SETUP_DIR, 'disable_console_logs.ts')] : []),
];

/** Builds the standard Vitest reporter list used by standalone and batched runs. */
export const createDefaultVitestReporters = (): NonNullable<
  NonNullable<ViteUserConfig['test']>['reporters']
> => [
  'default',
  new SlowTestVitestReporter({ warnOnSlowerThan: 300, color: true }),
  new JUnitVitestReporter({ rootDirectory: REPO_ROOT }),
  ...(process.env.TEST_GROUP_TYPE_VITEST_UNIT
    ? [
        new CiStatsVitestReporter({
          testGroupType: process.env.TEST_GROUP_TYPE_VITEST_UNIT,
        }),
      ]
    : []),
  ...(isScoutReporterEnabled()
    ? [
        [
          SCOUT_VITEST_REPORTER_PATH,
          { name: 'Vitest tests (unit)', configCategory: 'unit-test' },
        ] as [string, Record<string, unknown>],
      ]
    : []),
  ...(process.env.KBN_VITEST_COMPLETION_FILE
    ? [new CompletionSentinelReporter(process.env.KBN_VITEST_COMPLETION_FILE)]
    : []),
];

const toArray = <T>(value: T | T[] | undefined): T[] => {
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
};

/**
 * Creates a standardized Node Vitest configuration for a Kibana package or plugin directory.
 *
 * Defaults to `environment: 'node'`, `pool: 'forks'`, `globals: false`, `@vitest/coverage-v8`
 * (`target/kibana-coverage/vitest`), legacy Jest-compatible `snapshotFormat`, Kibana Vite plugins,
 * Node setup files, Node 24 externalized `node_modules`, and CI reporters.
 */
export const createVitestNodeConfig = (
  dir: string,
  overrides: VitestNodeConfigOverrides = {}
): ViteUserConfig => {
  const { isolate: topLevelIsolate, ...viteOverrides } = overrides;
  const resolvedDir = Path.resolve(dir);
  const relDir = Path.relative(REPO_ROOT, resolvedDir).split(Path.sep).join('/');
  const projectName = relDir || 'root';

  const overrideTest = viteOverrides.test ?? {};
  const overrideServer = viteOverrides.server ?? {};
  const overrideFs = overrideServer.fs ?? {};
  const overrideCoverage = overrideTest.coverage;
  const overrideExperimental = overrideTest.experimental ?? {};
  const overrideTestServer = overrideTest.server ?? {};
  const overrideTestServerDeps = overrideTestServer.deps ?? {};

  const defaultPlugins = [
    ...(process.env.KBN_VITEST_IMPORT_REPORT_DIR ? [kbnImportReportPlugin()] : []),
    kbnResolverPlugin(),
    kbnAssetsPlugin(),
    kbnSyntaxTransformsPlugin(),
    kbnBarrelFlattenPlugin(),
  ];

  const defaultSetupFiles = getDefaultNodeSetupFiles();
  const extraSetupFiles = toArray(overrideTest.setupFiles);

  const defaultAllow = [REPO_ROOT];
  const extraAllow = toArray(overrideFs.allow);

  const resolvedIsolate = overrideTest.isolate ?? topLevelIsolate;

  return {
    ...viteOverrides,
    root: viteOverrides.root ?? resolvedDir,
    cacheDir: viteOverrides.cacheDir ?? Path.resolve(REPO_ROOT, 'data/vitest-vite-cache'),
    plugins: [...defaultPlugins, ...toArray(viteOverrides.plugins)],
    server: {
      ...overrideServer,
      fs: {
        ...overrideFs,
        allow: [...new Set([...defaultAllow, ...extraAllow])],
      },
    },
    test: {
      name: projectName,
      environment: 'node',
      pool: 'forks',
      execArgv: ['--disallow-code-generation-from-strings'],
      globals: false,
      retry: process.env.CI ? 3 : 0,
      teardownTimeout: Number(process.env.VITEST_TEARDOWN_TIMEOUT_MS ?? 10_000),
      include: VITEST_TEST_INCLUDE,
      exclude: VITEST_TEST_EXCLUDE,
      snapshotFormat: {
        escapeString: true,
        printBasicPrototype: true,
      },
      reporters: createDefaultVitestReporters(),
      ...overrideTest,
      ...(resolvedIsolate !== undefined ? { isolate: resolvedIsolate } : {}),
      setupFiles: [...defaultSetupFiles, ...extraSetupFiles],
      server: {
        ...overrideTestServer,
        deps: {
          external: [/\/node_modules\//],
          ...overrideTestServerDeps,
        },
      },
      experimental: {
        fsModuleCache: !process.env.KBN_VITEST_IMPORT_REPORT_DIR,
        fsModuleCachePath: VITEST_FS_MODULE_CACHE_PATH,
        ...overrideExperimental,
      },
      coverage: {
        provider: 'v8',
        reportsDirectory: VITEST_COVERAGE_DIR,
        reporter: ['html', 'text'],
        exclude: ['**/node_modules/**', '**/*.d.ts', '**/vitest.config.{ts,mts,js,mjs}'],
        ...(overrideCoverage ?? {}),
      },
    },
  };
};
