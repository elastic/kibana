/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import JSON5 from 'json5';
import {
  allChangedFilesInScope,
  getAffectedPackages,
  touchedCriticalFiles,
} from '../../affected-packages/index.ts';
import { getModuleLookup } from '../../affected-packages/module_lookup.ts';
import { getKibanaDir } from '../../utils.ts';

const FTR_SOLUTIONS = ['observability', 'search', 'security', 'vectordb'] as const;
type FtrSolution = (typeof FTR_SOLUTIONS)[number];

export type FtrSelection =
  | { mode: 'full' }
  | { mode: 'skip'; modules: string[] }
  | { mode: 'solution'; solution: FtrSolution };

/** Applies a dependency-based decision to the configs already eligible for this build. */
export function filterFtrManifestEntries<T extends { domain: string }>(
  entries: readonly T[],
  selection: FtrSelection
): T[] {
  if (selection.mode === 'full') return [...entries];
  if (selection.mode === 'skip') return [];
  return entries.filter(({ domain }) => domain === selection.solution);
}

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
  '@kbn/workflow-step-schema-cli',
]);

/** Always keep FTR on when these paths change. */
export const FTR_CRITICAL_PATHS: readonly string[] = [
  '.buildkite/ftr-manifests/**',
  '.buildkite/scripts/steps/test/ftr_configs.sh',
  '.buildkite/scripts/steps/test/ftr_smart_retry.sh',
  '.buildkite/scripts/steps/functional/**',
  '.buildkite/pipeline-utils/ci-stats/pick_test_group_run_order/**',
  '.buildkite/pipeline-utils/affected-packages/**',
  // FTR suites and fixtures take precedence over the Jest test-file exclusion below.
  '**/test/functional/**',
  '**/test/api_integration/**',
  '**/test_suites/**',
  'scripts/functional_tests.js',
  'scripts/functional_tests_server.js',
  'scripts/functional_test_runner.js',
  'scripts/ftr_check_retry_result.js',
  '**/kibana.jsonc',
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
  // Scout (Playwright) test trees never affect FTR, whichever module owns them.
  '**/test/scout{_*,}/**',
  // Jest test bodies do not run in FTR; keep shared source and FTR suites relevant.
  '**/*.test.{ts,tsx}',
  // Enforced in Build Kibana Distribution; cannot affect FTR runtime.
  'packages/kbn-rspack-optimizer/limits.yml',
];

/**
 * Modules affected by changed files, ignoring FTR-irrelevant paths so e.g. a plugin's
 * `test/scout/**` changes don't count as changes to that plugin. Returns null on failure.
 */
export async function getFtrRelevantModules(
  changedFiles: readonly string[],
  includeDownstream = false
): Promise<Set<string> | null> {
  return getAffectedPackages(undefined, {
    changedFiles: [...changedFiles],
    strategy: 'git',
    includeDownstream,
    ignorePatterns: FTR_IRRELEVANT_PATHS,
    ignoreUncategorizedChanges: false,
  }).catch((error) => {
    console.error('Error getting affected packages for FTR selection', error);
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

const getSingleSolution = (modules: ReadonlySet<string>): FtrSolution | null => {
  const { byId } = getModuleLookup();
  const solutions = new Set<FtrSolution>();

  for (const id of modules) {
    if (FTR_EXCLUDED_MODULES.has(id)) continue;

    const moduleDir = byId.get(id);
    if (!moduleDir) return null;

    const manifest = JSON5.parse(
      readFileSync(path.join(getKibanaDir(), moduleDir, 'kibana.jsonc'), 'utf8')
    ) as { group?: string; visibility?: string };
    const solution = FTR_SOLUTIONS.find((group) => group === manifest.group);
    if (!solution || manifest.visibility !== 'private') return null;
    solutions.add(solution);
    if (solutions.size > 1) return null;
  }

  return solutions.size === 1 ? [...solutions][0] : null;
};

/** Select FTR for one private solution only when its downstream closure stays there. */
export async function getFtrSelection(changedFiles: string[]): Promise<FtrSelection> {
  if (changedFiles.length === 0 || touchedCriticalFiles(changedFiles, [...FTR_CRITICAL_PATHS])) {
    return { mode: 'full' };
  }

  const directlyAffected = await getFtrRelevantModules(changedFiles);
  if (directlyAffected === null) return { mode: 'full' };
  if (shouldSkipFtrTests(directlyAffected, changedFiles)) {
    return { mode: 'skip', modules: [...directlyAffected] };
  }

  try {
    const solution = getSingleSolution(directlyAffected);
    if (!solution) return { mode: 'full' };

    const downstream = await getFtrRelevantModules(changedFiles, true);
    if (downstream === null || getSingleSolution(downstream) !== solution) {
      return { mode: 'full' };
    }

    return { mode: 'solution', solution };
  } catch (error) {
    console.error('Error resolving FTR solution from affected modules', error);
    return { mode: 'full' };
  }
}
