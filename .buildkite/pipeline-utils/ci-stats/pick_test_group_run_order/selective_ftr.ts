/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  allChangedFilesInScope,
  filterIgnoredFiles,
  getAffectedPackages,
  touchedCriticalFiles,
} from '../../affected-packages/index.ts';
import {
  buildModuleDownstreamGraph,
  getModuleLookup,
  getPluginRuntimeDependents,
  hasZeroDownstreamDependents,
} from '../../affected-packages/module_lookup.ts';

/**
 * Modules that cannot affect FTR. When a PR only touches these (and no critical
 * paths), FTR is skipped. Do not add FTR runtime deps (e.g. scout-info,
 * scout-reporting, test-jest-helpers) or product/build packages.
 */
export const FTR_EXCLUDED_MODULES: ReadonlySet<string> = new Set([
  // Scout (Playwright)
  '@kbn/scout',
  '@kbn/scout-oblt',
  '@kbn/scout-search',
  '@kbn/scout-security',
  '@kbn/scout-synthtrace',
  '@kbn/scout-release-testing',
  '@kbn/content-list-scout',

  // Jest
  '@kbn/test-eui-helpers',
  '@kbn/jest-serializers',

  // Cypress
  '@kbn/cypress-config',
  '@kbn/cypress-test-helper',
  '@kbn/osquery-plugin-cypress',
  '@kbn/fleet-plugin-cypress',

  // Misc test-only / evals
  '@kbn/storybook',
  '@kbn/web-worker-stub',
  '@kbn/migrator-test-kit',
  '@kbn/evals',
  '@kbn/evals-extensions',
  '@kbn/performance-testing-dataset-extractor',
  '@kbn/dependency-ownership',

  // Lint
  '@kbn/eslint-plugin-alerting-v2',
  '@kbn/eslint-plugin-disable',
  '@kbn/eslint-plugin-eslint',
  '@kbn/eslint-plugin-i18n',
  '@kbn/eslint-plugin-imports',
  '@kbn/eslint-plugin-telemetry',
  '@kbn/eslint-plugin-kbn-ui',
  '@kbn/eslint-plugin-kbn-monaco',
  '@kbn/check-kibana-settings-cli',
]);

/**
 * Temporary Ops-gated allowlist of leaf plugins with zero FTR tests and zero compile-time or
 * runtime dependents. Remove once full selective FTR replaces it.
 */
export const FTR_SCOUT_ONLY_LEAF_PLUGINS: ReadonlySet<string> = new Set([
  '@kbn/digital-experience-plugin',
]);

/**
 * Platform-contract FTR configs that assert global plugin registrations (features, privileges,
 * spaces, task manager task types, alerting rule/connector types, and cases attachments) across
 * all installed Kibana plugins.
 */
export const FTR_PLUGIN_CONTRACT_CONFIGS: ReadonlySet<string> = new Set([
  'x-pack/platform/test/api_integration/apis/features/config.ts',
  'x-pack/platform/test/api_integration/apis/security/config_security_trial.ts',
  'x-pack/platform/test/api_integration_basic/apis/security/config.ts',
  'x-pack/platform/test/plugin_api_integration/config.ts',
  'x-pack/platform/test/security_api_integration/features.config.ts',
  'x-pack/platform/test/spaces_api_integration/security_and_spaces/config_basic.ts',
  'x-pack/platform/test/spaces_api_integration/security_and_spaces/config_trial.ts',
  'x-pack/platform/test/spaces_api_integration/spaces_only/config.ts',
  'x-pack/platform/test/spaces_api_integration/deployment_agnostic/spaces_only/config.ts',
  'x-pack/platform/test/spaces_api_integration/deployment_agnostic/security_and_spaces/stateful.config_basic.ts',
  'x-pack/platform/test/spaces_api_integration/deployment_agnostic/security_and_spaces/stateful.config_trial.ts',
  'x-pack/platform/test/spaces_api_integration/deployment_agnostic/security_and_spaces/serverless.config.ts',
  'x-pack/platform/test/alerting_api_integration/spaces_only/tests/alerting/group4/config.ts',
  'x-pack/platform/test/alerting_api_integration/spaces_only/tests/actions/config.ts',
  'x-pack/platform/test/alerting_api_integration/security_and_spaces/group2/config.ts',
  'x-pack/platform/test/cases_api_integration/security_and_spaces/config_trial.ts',
  'x-pack/platform/test/cases_api_integration/security_and_spaces/config_basic.ts',
]);

/** Always keep FTR on when these paths change. */
export const FTR_CRITICAL_PATHS: readonly string[] = [
  '.buildkite/ftr-manifests/**',
  '.buildkite/scripts/steps/test/ftr_configs.sh',
  '.buildkite/scripts/steps/functional/**',
  '.buildkite/pipeline-utils/ci-stats/pick_test_group_run_order/**',
  '.buildkite/pipeline-utils/affected-packages/**',
  'scripts/functional_tests.js',
  'scripts/functional_tests_server.js',
  'scripts/functional_test_runner.js',
  'package.json',
  'pnpm-lock.yaml',
  '.nvmrc',
  'config/**/*.yml',
  'config/node.options',
];

/** Skip FTR when every changed file matches, regardless of owning module. */
export const FTR_IRRELEVANT_PATHS: readonly string[] = [
  'docs/**',
  '**/docs/**',
  'oas_docs/**',
  '**/*.md',
  '**/*.mdx',
  '**/*.asciidoc',
  'fleet_packages.json',
  '.buildkite/**',
  '.claude/**',
  '.github/**',
  '**/.github/**',
  'CODEOWNERS',
  '**/CODEOWNERS',
  'OWNERS',
  '**/OWNERS',
  '**/.oxfmtrc*',
  '.mise.toml',
  '.river/**',
  '**/.i18nrc.json',
  '.i18nrc.json',
  'renovate.json',
  'catalog-info.yaml',
  'NOTICE.txt',
  'LICENSE',
  'LICENSE.txt',
  '.backportrc.json',
  '**/*.png',
  '**/*.svg',
  '**/*.gif',
  '**/*.jpg',
  '**/*.jpeg',
  '**/*.webp',
  // Scout (Playwright) test trees never affect FTR, whichever module owns them.
  '**/test/scout{_*,}/**',
  // Jest unit tests, snapshots, and configs never load into FTR-booted Kibana.
  '**/*.test.{ts,tsx,js,jsx}',
  '**/*.test_helpers.{ts,tsx,js,jsx}',
  '**/__snapshots__/**',
  '**/jest.config.{js,cjs,ts}',
  // Enforced in Build Kibana Distribution; cannot affect FTR runtime.
  'packages/kbn-rspack-optimizer/limits.yml',
];

export type FtrSelection =
  | { action: 'skip'; modules: string[]; reason: string }
  | { action: 'filter'; modules: string[]; configPaths: ReadonlySet<string>; reason: string }
  | { action: 'all' };

/**
 * Modules directly owning changed files, ignoring FTR-irrelevant paths so e.g. a plugin's
 * `test/scout/**` changes don't count as changes to that plugin. Returns null on failure.
 */
export async function getFtrRelevantModules(
  changedFiles: readonly string[]
): Promise<Set<string> | null> {
  return getAffectedPackages(undefined, {
    changedFiles: [...changedFiles],
    strategy: 'git',
    includeDownstream: false,
    ignorePatterns: FTR_IRRELEVANT_PATHS,
    ignoreUncategorizedChanges: true,
  }).catch((error) => {
    console.error('Error getting affected packages for FTR skip check', error);
    return null;
  });
}

/** True when this PR should omit FTR configs. */
export function shouldSkipFtrTests(
  affectedModules: ReadonlySet<string>,
  changedFiles: readonly string[]
): boolean {
  if (changedFiles.length === 0) {
    return false;
  }

  if (touchedCriticalFiles([...changedFiles], [...FTR_CRITICAL_PATHS])) {
    return false;
  }

  if (allChangedFilesInScope(changedFiles, FTR_IRRELEVANT_PATHS)) {
    return true;
  }

  if (affectedModules.size > 0) {
    for (const id of affectedModules) {
      if (!FTR_EXCLUDED_MODULES.has(id)) {
        return false;
      }
    }
    return true;
  }

  return false;
}

/**
 * Determines whether FTR configs should be skipped, narrowed to platform-contract configs for
 * FTR-free leaf plugins, or run in full.
 */
export function selectFtrMode(
  affectedModules: ReadonlySet<string>,
  changedFiles: readonly string[],
  deps?: {
    byId?: Map<string, string>;
    leafAllowlist?: ReadonlySet<string>;
    downstreamGraph?: Map<string, Set<string>>;
    runtimeDependents?: Map<string, Set<string>>;
  }
): FtrSelection {
  if (shouldSkipFtrTests(affectedModules, changedFiles)) {
    return {
      action: 'skip',
      modules: [...affectedModules],
      reason: 'excluded modules / irrelevant paths only',
    };
  }

  if (
    changedFiles.length === 0 ||
    affectedModules.size === 0 ||
    touchedCriticalFiles([...changedFiles], [...FTR_CRITICAL_PATHS])
  ) {
    return { action: 'all' };
  }

  const leafAllowlist = deps?.leafAllowlist ?? FTR_SCOUT_ONLY_LEAF_PLUGINS;
  const leafPlugins: string[] = [];
  for (const id of affectedModules) {
    if (FTR_EXCLUDED_MODULES.has(id)) continue;
    if (!leafAllowlist.has(id)) {
      return { action: 'all' };
    }
    leafPlugins.push(id);
  }

  if (leafPlugins.length === 0) {
    return { action: 'all' };
  }

  const byId = deps?.byId ?? getModuleLookup().byId;
  const downstreamGraph = deps?.downstreamGraph ?? buildModuleDownstreamGraph();
  const runtimeDependents = deps?.runtimeDependents ?? getPluginRuntimeDependents();

  // Safety guard: if someone later adds a compile-time or runtime dependent on a listed leaf
  // plugin, immediately fall back to full FTR instead of skipping.
  for (const id of leafPlugins) {
    if (!hasZeroDownstreamDependents(id, downstreamGraph, runtimeDependents)) {
      return { action: 'all' };
    }
  }

  const relevantFiles = filterIgnoredFiles([...changedFiles], FTR_IRRELEVANT_PATHS);
  const leafDirPrefixes = leafPlugins
    .map((id) => byId.get(id))
    .filter((dir): dir is string => Boolean(dir))
    .map((dir) => `${dir.replace(/\\/g, '/').replace(/\/$/, '')}/`);

  if (leafDirPrefixes.length !== leafPlugins.length) {
    return { action: 'all' };
  }

  const excludedPrefixes = [...affectedModules]
    .filter((id) => FTR_EXCLUDED_MODULES.has(id))
    .map((id) => byId.get(id))
    .filter((dir): dir is string => Boolean(dir))
    .map((dir) => `${dir.replace(/\\/g, '/').replace(/\/$/, '')}/`);

  const allInsideLeafOrExcluded =
    relevantFiles.length > 0 &&
    relevantFiles.every((file) => {
      const normalized = file.replace(/\\/g, '/');
      return (
        leafDirPrefixes.some((prefix) => normalized.startsWith(prefix)) ||
        excludedPrefixes.some((prefix) => normalized.startsWith(prefix))
      );
    });

  if (!allInsideLeafOrExcluded) {
    return { action: 'all' };
  }

  const leafPublicPrefixes = leafDirPrefixes.map((prefix) => `${prefix}public/`);

  const allPublicOrExcluded = relevantFiles.every((file) => {
    const normalized = file.replace(/\\/g, '/');
    return (
      leafPublicPrefixes.some((prefix) => normalized.startsWith(prefix)) ||
      excludedPrefixes.some((prefix) => normalized.startsWith(prefix))
    );
  });

  if (allPublicOrExcluded) {
    return {
      action: 'skip',
      modules: [...affectedModules],
      reason: `public-only changes in FTR-free leaf plugin(s): ${leafPlugins.join(', ')}`,
    };
  }

  return {
    action: 'filter',
    modules: [...affectedModules],
    configPaths: FTR_PLUGIN_CONTRACT_CONFIGS,
    reason: `FTR-free leaf plugin(s) (${leafPlugins.join(', ')}) — running platform contract FTR configs only`,
  };
}

/** Resolves the FTR selection strategy for `changedFiles`. */
export async function resolveFtrSelection(changedFiles: readonly string[]): Promise<FtrSelection> {
  const directlyAffected = await getFtrRelevantModules(changedFiles);
  if (directlyAffected === null) {
    return { action: 'all' };
  }
  return selectFtrMode(directlyAffected, changedFiles);
}

/** Directly affected modules when the diff cannot affect FTR; null when FTR must run. */
export async function getFtrSkipModules(changedFiles: string[]): Promise<string[] | null> {
  const selection = await resolveFtrSelection(changedFiles);
  return selection.action === 'skip' ? selection.modules : null;
}
