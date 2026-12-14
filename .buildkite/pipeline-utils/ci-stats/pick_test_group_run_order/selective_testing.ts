/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  ALWAYS_RUN_JEST_INTEGRATION_CONFIGS,
  CRITICAL_FILES_JEST_INTEGRATION_TESTS,
  CRITICAL_FILES_JEST_UNIT_TESTS,
  CRITICAL_FILES_VITEST_UNIT_TESTS,
  filterFilesByPackages,
  filterIgnoredFiles,
  getAffectedPackages,
  createScopeMatcher,
} from '../../affected-packages/index.ts';

import { expandJestImplicitConsumers } from './jest_implicit_consumers.ts';
import { SHARD_ANNOTATION_SEP } from './jest_configs.ts';
import type { MoonTestSelection } from '../../affected-packages/moon_test_tasks.ts';

const MAX_LOGGED_CRITICAL_FILES = 20;

// Files that cannot affect Jest test behavior; limits.yml is validated in Build Kibana Distribution
// and would otherwise fan out from @kbn/rspack-optimizer -> @kbn/storybook across UI packages.
const JEST_SELECTIVE_IGNORE_PATTERNS = [
  '**/README*',
  '**/*.md',
  '**/CHANGELOG*',
  'packages/kbn-rspack-optimizer/limits.yml',
] as const;

/** Inputs shared by Jest package filtering and critical-file checks. */
export interface SelectiveTestingContext {
  affectedPackages: Set<string>;
  changedFiles: string[];
}

/** Returns null on detection failure; an empty affectedPackages set is a valid result. */
export async function resolveSelectiveTestingContext(
  changedFiles: string[]
): Promise<SelectiveTestingContext | null> {
  const affectedPackages = await getAffectedPackages(undefined, {
    changedFiles,
    strategy: 'git',
    includeDownstream: true,
    ignorePatterns: JEST_SELECTIVE_IGNORE_PATTERNS,
    ignoreUncategorizedChanges: true,
  }).catch((error) => {
    console.error('Error getting affected packages', error);
    return null;
  });

  if (!affectedPackages) {
    console.log('Not filtering Jest unit/integration tests because no affected packages found');
    return null;
  }

  const expandedAffectedPackages = expandJestImplicitConsumers(affectedPackages, changedFiles);
  console.log(
    'Filtering Jest unit/integration tests for affected packages:',
    expandedAffectedPackages
  );
  return { affectedPackages: expandedAffectedPackages, changedFiles };
}

/** Lazily queries Moon so critical-file runs, which ignore the selection, skip the query. */
export type MoonSelectionQuery = () => MoonTestSelection;

/** Select Vitest unit configs from affected packages and compare Moon selection. */
export function filterVitestUnitConfigsByAffected(
  vitestUnitConfigs: string[],
  context: SelectiveTestingContext,
  queryMoonSelection?: MoonSelectionQuery
): string[] {
  return filterByAffected({
    label: 'vitest',
    configs: vitestUnitConfigs,
    context,
    criticalFiles: CRITICAL_FILES_VITEST_UNIT_TESTS,
    alwaysRun: [],
    queryMoonSelection,
  });
}

/** Select Jest unit configs from affected packages and compare Moon selection. */
export function filterJestUnitConfigsByAffected(
  jestUnitConfigs: string[],
  context: SelectiveTestingContext,
  queryMoonSelection?: MoonSelectionQuery
): string[] {
  return filterByAffected({
    label: 'unit',
    configs: jestUnitConfigs,
    criticalFiles: CRITICAL_FILES_JEST_UNIT_TESTS,
    context,
    queryMoonSelection,
  });
}

/** Like the unit filter, but always re-adds ALWAYS_RUN_JEST_INTEGRATION_CONFIGS. */
export function filterJestIntegrationConfigsByAffected(
  jestIntegrationConfigs: string[],
  context: SelectiveTestingContext,
  queryMoonSelection?: MoonSelectionQuery
): string[] {
  return filterByAffected({
    label: 'integration',
    configs: jestIntegrationConfigs,
    criticalFiles: CRITICAL_FILES_JEST_INTEGRATION_TESTS,
    alwaysRun: ALWAYS_RUN_JEST_INTEGRATION_CONFIGS,
    context,
    queryMoonSelection,
  });
}

function filterByAffected(args: {
  label: 'unit' | 'vitest' | 'integration';
  configs: string[];
  criticalFiles: string[];
  alwaysRun?: readonly string[];
  context: SelectiveTestingContext;
  queryMoonSelection?: MoonSelectionQuery;
}): string[] {
  const { label, configs, criticalFiles, alwaysRun = [], context, queryMoonSelection } = args;

  // Docs are ignored here too, so a docs-only change in a critical package doesn't run everything.
  const matchedCriticalFiles = filterIgnoredFiles(
    context.changedFiles,
    JEST_SELECTIVE_IGNORE_PATTERNS
  ).filter(createScopeMatcher(criticalFiles));
  if (matchedCriticalFiles.length > 0) {
    const displayedFiles = matchedCriticalFiles.slice(0, MAX_LOGGED_CRITICAL_FILES);
    const omittedCount = matchedCriticalFiles.length - displayedFiles.length;
    const suffix = omittedCount > 0 ? `, and ${omittedCount} more` : '';
    console.log(
      `Not filtering Jest ${label} tests because critical files changed: ${displayedFiles.join(
        ', '
      )}${suffix}`
    );
    return configs;
  }

  const packageSelected = filterFilesByPackages(configs, context.affectedPackages);
  if (queryMoonSelection) {
    compareMoonSelection(label, configs, packageSelected, queryMoonSelection);
  }
  const withAlwaysRun = addAlwaysRunConfigs(packageSelected, configs, alwaysRun);
  console.log(`Filtering Jest ${label} tests: ${configs.length} -> ${withAlwaysRun.length}`);
  return withAlwaysRun;
}

function compareMoonSelection(
  label: 'unit' | 'vitest' | 'integration',
  configs: string[],
  packageSelected: string[],
  queryMoonSelection: MoonSelectionQuery
): void {
  let selection: MoonTestSelection;
  try {
    selection = queryMoonSelection();
  } catch (error) {
    console.error(`Moon Jest ${label} comparison failed; using package selection`, error);
    return;
  }

  const { modeledConfigs, affectedConfigs } = selection;
  const packageSet = new Set(packageSelected);
  const moonSelected = configs.filter((config) => affectedConfigs.has(baseConfigPath(config)));
  const moonOnly = moonSelected.filter((config) => !packageSet.has(config));
  const packageOnly = packageSelected.filter(
    (config) =>
      modeledConfigs.has(baseConfigPath(config)) && !affectedConfigs.has(baseConfigPath(config))
  );
  const unmodeled = packageSelected.filter((config) => !modeledConfigs.has(baseConfigPath(config)));
  console.log(
    `Moon Jest ${label} shadow selection: ${moonSelected.length} selected, ${moonOnly.length} Moon-only, ${packageOnly.length} package-only`
  );
  if (moonOnly.length || packageOnly.length || unmodeled.length) {
    // One JSON line with full, shard-collapsed paths so mismatches can be analyzed from logs alone.
    console.log(
      `Moon Jest ${label} shadow diff: ${JSON.stringify({
        moonOnly: uniqueBasePaths(moonOnly),
        packageOnly: uniqueBasePaths(packageOnly),
        unmodeled: uniqueBasePaths(unmodeled),
      })}`
    );
  }
}

const uniqueBasePaths = (configs: string[]): string[] =>
  [...new Set(configs.map(baseConfigPath))].sort();

// Matches on the base path so every shard of an always-run config is restored.
function addAlwaysRunConfigs(
  filtered: string[],
  allConfigs: string[],
  alwaysRun: readonly string[]
): string[] {
  if (alwaysRun.length === 0) {
    return filtered;
  }

  const alwaysRunSet = new Set(alwaysRun);
  const result = new Set(filtered);
  for (const config of allConfigs) {
    if (alwaysRunSet.has(baseConfigPath(config)) && !result.has(config)) {
      result.add(config);
      console.log(`Always-run Jest integration config re-added: ${config}`);
    }
  }
  return [...result];
}

function baseConfigPath(config: string): string {
  const idx = config.indexOf(SHARD_ANNOTATION_SEP);
  return idx === -1 ? config : config.slice(0, idx);
}
