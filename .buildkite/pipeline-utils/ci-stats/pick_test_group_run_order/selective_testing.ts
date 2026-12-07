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
  filterFilesByPackages,
  getAffectedPackages,
  listChangedFiles,
  touchedCriticalFiles,
} from '../../affected-packages/index.ts';
import type { MoonTestSelection } from '../../affected-packages/moon_test_tasks.ts';
import { expandJestImplicitConsumers } from './jest_implicit_consumers.ts';

/**
 * The shared inputs both per-variant filters need: which packages the PR
 * affects and which files it changed. Returned as `null` when affected-packages
 * detection failed or yielded nothing — callers then skip filtering entirely.
 */
export interface SelectiveTestingContext {
  affectedPackages: Set<string>;
  prChangedFiles: string[];
}

/**
 * Resolve the affected-packages context once for a PR's mergeBase.
 * Returns `null` when detection failed, signaling that selective testing should be skipped.
 * An empty set means that no packages are affected, so no tests should be run.
 */
export async function resolveSelectiveTestingContext(
  mergeBase: string
): Promise<SelectiveTestingContext | null> {
  const affectedPackages = await getAffectedPackages(mergeBase, {
    strategy: 'git',
    includeDownstream: true,
    // Documentation files (README, *.md, CHANGELOG*) can't affect runtime behaviour.
    ignorePatterns: ['**/README*', '**/*.md', '**/CHANGELOG*'],
    ignoreUncategorizedChanges: true,
  }).catch((error) => {
    console.error('Error getting affected packages', error);
    return null;
  });

  if (!affectedPackages) {
    console.log('Not filtering Jest unit/integration tests because no affected packages found');
    return null;
  }

  const prChangedFiles = listChangedFiles({ mergeBase, commit: 'HEAD' });
  const expandedAffectedPackages = expandJestImplicitConsumers(affectedPackages, prChangedFiles);
  console.log(
    'Filtering Jest unit/integration tests for affected packages:',
    expandedAffectedPackages
  );
  return { affectedPackages: expandedAffectedPackages, prChangedFiles };
}

/** Lazily queries Moon so critical-file runs, which ignore the selection, skip the query. */
export type MoonSelectionQuery = () => MoonTestSelection;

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

/** Narrow Jest integration configs to those owned by affected packages, unless a critical file changed. */
export function filterJestIntegrationConfigsByAffected(
  jestIntegrationConfigs: string[],
  context: SelectiveTestingContext,
  queryMoonSelection?: MoonSelectionQuery
): string[] {
  const packageSelected = filterByAffected({
    label: 'integration',
    configs: jestIntegrationConfigs,
    criticalFiles: CRITICAL_FILES_JEST_INTEGRATION_TESTS,
    context,
    queryMoonSelection,
  });
  const selected = new Set([...packageSelected, ...ALWAYS_RUN_JEST_INTEGRATION_CONFIGS]);
  return jestIntegrationConfigs.filter((config) => selected.has(config));
}

function filterByAffected(args: {
  label: 'unit' | 'integration';
  configs: string[];
  criticalFiles: string[];
  context: SelectiveTestingContext;
  queryMoonSelection?: MoonSelectionQuery;
}): string[] {
  const { label, configs, criticalFiles, context, queryMoonSelection } = args;

  if (touchedCriticalFiles(context.prChangedFiles, criticalFiles)) {
    console.log(`Not filtering Jest ${label} tests because critical files changed`);
    return configs;
  }

  const packageSelected = filterFilesByPackages(configs, context.affectedPackages);
  if (queryMoonSelection) {
    compareMoonSelection(label, configs, packageSelected, queryMoonSelection);
  }
  console.log(`Filtering Jest ${label} tests: ${configs.length} -> ${packageSelected.length}`);
  return packageSelected;
}

function compareMoonSelection(
  label: 'unit' | 'integration',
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

function baseConfigPath(config: string): string {
  const idx = config.indexOf('||shard=');
  return idx === -1 ? config : config.slice(0, idx);
}
