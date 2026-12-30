/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as Fs from 'fs';

import { getAffectedPackages, listChangedFiles } from '../../affected-packages/index.ts';
import type { BuildkiteStep } from '../../buildkite/index.ts';
import { BuildkiteClient } from '../../buildkite/index.ts';
import { getTrackedBranch } from '../../utils.ts';
import { CiStatsClient } from '../client.ts';

import { buildCiStatsGroups, buildCiStatsSources } from './ci_stats_sources.ts';
import { AGENT_DISK_GIB, DURATION_PERCENTILE, STEP_KEYS } from './const.ts';
import { loadRunOrderConfig } from './env_config.ts';
import { getEnabledFtrConfigs } from './ftr_manifests.ts';
import { discoverJestIntegrationConfigs, discoverJestUnitConfigs } from './jest_configs.ts';
import { queryMoonTestSelections } from '../../affected-packages/moon_test_tasks.ts';
import type { MoonTestSelection, MoonTestTag } from '../../affected-packages/moon_test_tasks.ts';
import { getRunGroup, getRunGroups, labelJestSubgroups } from './run_groups.ts';
import { shouldSkipFtrTests } from './selective_ftr.ts';
import { isScoutPathOnlyDiff } from './selective_scout.ts';
import {
  filterJestIntegrationConfigsByAffected,
  filterJestUnitConfigsByAffected,
  resolveSelectiveTestingContext,
} from './selective_testing.ts';
import {
  buildFunctionalAggregateWaitStep,
  buildFunctionalStepGroups,
  buildJestStep,
  registerCancelKeys,
} from './steps.ts';
import type { FtrRunOrder, FunctionalGroup } from './types.ts';

/**
 * Orchestrates the per-build test group sizing for Buildkite:
 *  1. read env into a typed config
 *  2. discover ftr manifests + jest configs (with optional selective filter)
 *  3. ask ci-stats how many parallel slots each test type needs
 *  4. annotate any warnings, write run-order artifacts
 *  5. upload the unit / integration / ftr Buildkite steps
 */
export async function pickTestGroupRunOrder() {
  const bk = new BuildkiteClient();
  const ciStats = new CiStatsClient();
  const config = loadRunOrderConfig();

  const selectiveTestingMergeBase = config.useSelectiveTesting ? config.prMergeBase : undefined;

  // Fast path: a PR whose diff is exclusively Scout test files cannot affect
  // any Jest unit/integration or FTR config — skip emitting them entirely.
  // The Scout pipeline still runs its own selective testing in parallel.
  let selectiveChangedFiles: string[] | undefined;
  if (selectiveTestingMergeBase) {
    selectiveChangedFiles = listChangedFiles({
      mergeBase: selectiveTestingMergeBase,
      commit: 'HEAD',
    });
    if (isScoutPathOnlyDiff(selectiveChangedFiles)) {
      console.log('Scout-test-tree-only diff detected — skipping Jest/FTR test steps');
      bk.setAnnotation(
        'selective-testing-scout-tests-only',
        'info',
        'Selective testing: Scout-test-tree-only diff — Jest/FTR test steps were skipped.'
      );
      return;
    }
  }

  const unitIncluded = config.limitConfigType.includes('unit');
  const integrationIncluded = config.limitConfigType.includes('integration');
  const ftrConfigsIncluded = config.limitConfigType.includes('functional');

  let jestUnitConfigs = unitIncluded ? discoverJestUnitConfigs(config.limitSolutions) : [];
  let jestIntegrationConfigs = integrationIncluded
    ? discoverJestIntegrationConfigs(config.limitSolutions)
    : [];
  const { defaultQueue, ftrConfigsByQueue } = getEnabledFtrConfigs(
    config.ftrConfigPatterns,
    config.limitSolutions
  );
  if (!ftrConfigsIncluded) ftrConfigsByQueue.clear();

  if (selectiveTestingMergeBase && selectiveChangedFiles) {
    const directlyAffected = await getAffectedPackages(selectiveTestingMergeBase, {
      strategy: 'git',
      includeDownstream: false,
      ignoreUncategorizedChanges: true,
    }).catch((error) => {
      console.error('Error getting affected packages for FTR skip check', error);
      return null;
    });

    if (directlyAffected !== null && shouldSkipFtrTests(directlyAffected, selectiveChangedFiles)) {
      console.log(
        `Skipping FTR configs — diff cannot affect FTR: ${
          directlyAffected.size ? [...directlyAffected].join(', ') : '(irrelevant paths only)'
        }`
      );
      bk.setAnnotation(
        'selective-testing-ftr-excluded',
        'info',
        'Selective testing: FTR configs skipped (excluded modules / irrelevant paths only).'
      );
      ftrConfigsByQueue.clear();
    }

    const selectiveCtx = await resolveSelectiveTestingContext(selectiveTestingMergeBase);
    if (selectiveCtx !== null) {
      const queryMoon = createMoonJestQuery(selectiveChangedFiles, [
        ...(unitIncluded ? (['jest-unit-tests'] as const) : []),
        ...(integrationIncluded ? (['jest-integration-tests'] as const) : []),
      ]);
      if (unitIncluded) {
        jestUnitConfigs = filterJestUnitConfigsByAffected(jestUnitConfigs, selectiveCtx, () =>
          queryMoon('jest-unit-tests')
        );
      }
      if (integrationIncluded) {
        jestIntegrationConfigs = filterJestIntegrationConfigsByAffected(
          jestIntegrationConfigs,
          selectiveCtx,
          () => queryMoon('jest-integration-tests')
        );
      }
    }
  }

  if (!ftrConfigsByQueue.size && !jestUnitConfigs.length && !jestIntegrationConfigs.length) {
    if (config.useSelectiveTesting) {
      console.log('Selective testing: no Jest/FTR configs to run for this diff');
      bk.setAnnotation(
        'selective-testing-no-jest-ftr',
        'info',
        'Selective testing: no Jest unit/integration or FTR configs were scheduled for this diff.'
      );
      return;
    }
    throw new Error('unable to find any unit, integration, or FTR configs');
  }

  const trackedBranch = getTrackedBranch();
  const { sources, types } = await ciStats.pickTestGroupRunOrder({
    durationPercentile: DURATION_PERCENTILE,
    sources: buildCiStatsSources({
      trackedBranch,
      ownBranch: config.ownBranch,
      pipelineSlug: config.pipelineSlug,
      prNumber: config.prNumber,
      prMergeBase: config.prMergeBase,
    }),
    groups: buildCiStatsGroups({
      jestUnitConfigs,
      jestIntegrationConfigs,
      ftrConfigsByQueue,
      config,
    }),
  });

  console.log('test run order is determined by builds:');
  console.dir(sources, { depth: Infinity, maxArrayLength: Infinity });

  const unit = getRunGroup(bk, types, config.unitType);
  const integration = getRunGroup(bk, types, config.integrationType);
  labelJestSubgroups(unit, config.unitType);
  labelJestSubgroups(integration, config.integrationType);

  const { functionalGroups, ftrRunOrder } = ftrConfigsByQueue.size
    ? collectFunctionalGroups(getRunGroups(bk, types, config.functionalType), defaultQueue)
    : { functionalGroups: [], ftrRunOrder: {} };

  Fs.writeFileSync('jest_run_order.json', JSON.stringify({ unit, integration }, null, 2));
  bk.uploadArtifacts('jest_run_order.json');

  if (ftrConfigsIncluded) {
    Fs.writeFileSync('ftr_run_order.json', JSON.stringify(ftrRunOrder, null, 2));
    bk.uploadArtifacts('ftr_run_order.json');
  }

  const steps: BuildkiteStep[] = [
    unit.count > 0 &&
      buildJestStep({
        command: requireVariable(config.jestUnitScript, 'JEST_UNIT_SCRIPT'),
        label: 'Jest Tests',
        parallelism: unit.count,
        key: STEP_KEYS.JEST_UNIT,
        agentDiskSize: AGENT_DISK_GIB.JEST_UNIT,
        envFromLabels: config.envFromLabels,
        dependsOn: config.jestConfigsDeps,
        retryCount: config.jestConfigsRetryCount,
      }),
    integration.count > 0 &&
      buildJestStep({
        command: requireVariable(config.jestIntegrationScript, 'JEST_INTEGRATION_SCRIPT'),
        label: 'Jest Integration Tests',
        parallelism: integration.count,
        key: STEP_KEYS.JEST_INTEGRATION,
        agentDiskSize: AGENT_DISK_GIB.JEST_INTEGRATION,
        envFromLabels: config.envFromLabels,
        dependsOn: config.jestConfigsDeps,
        retryCount: config.jestConfigsRetryCount,
      }),
  ].filter((s): s is BuildkiteStep => Boolean(s));

  const functionalStepGroups = functionalGroups.length
    ? buildFunctionalStepGroups({
        command: requireVariable(config.ftrConfigsScript, 'FTR_CONFIGS_SCRIPT'),
        functionalGroups,
        defaultQueue,
        ftrExtraArgs: config.ftrExtraArgs,
        envFromLabels: config.envFromLabels,
        dependsOn: config.ftrConfigsDeps,
        retryCount: config.ftrConfigsRetryCount,
      })
    : [];

  registerCancelKeys(bk, {
    unitCount: unit.count,
    integrationCount: integration.count,
    functionalGroups,
  });

  if (steps.length) bk.uploadSteps(steps);
  for (const group of functionalStepGroups) bk.uploadSteps([group]);
  const aggregateWaitStep = buildFunctionalAggregateWaitStep(functionalStepGroups);
  if (aggregateWaitStep) bk.uploadSteps([aggregateWaitStep]);
}

/** Queries every requested Moon Jest tag once, on first use, and logs how long it took. */
function createMoonJestQuery(
  changedFiles: string[],
  tags: readonly MoonTestTag[]
): (tag: MoonTestTag) => MoonTestSelection {
  let selections: Map<MoonTestTag, MoonTestSelection> | undefined;
  // Remember a failed query so later tags rethrow instead of waiting on Moon again.
  let failure: Error | undefined;
  return (tag) => {
    if (failure) throw failure;
    if (!selections) {
      const start = Date.now();
      try {
        selections = queryMoonTestSelections(changedFiles, tags);
      } catch (error) {
        failure = error instanceof Error ? error : new Error(String(error));
        throw failure;
      } finally {
        console.log(`Moon Jest shadow query took ${((Date.now() - start) / 1000).toFixed(1)}s`);
      }
    }
    const selection = selections.get(tag);
    if (!selection) throw new Error(`Moon returned no selection for ${tag}`);
    return selection;
  };
}

/**
 * Throws an error if the variable's value is missing at runtime.
 */
function requireVariable(value: string | undefined, envName: string): string {
  if (!value) {
    throw new Error(`Missing required environment variable "${envName}"`);
  }
  return value;
}

/**
 * Walk the ci-stats functional groups and assign each a stable Buildkite key,
 * deriving the step title from a single-config name or a sequential counter.
 * Also returns the artifact map consumed by individual ftr-config jobs.
 */
function collectFunctionalGroups(
  ftrTypes: ReturnType<typeof getRunGroups>,
  defaultQueue: string
): { functionalGroups: FunctionalGroup[]; ftrRunOrder: FtrRunOrder } {
  const functionalGroups: FunctionalGroup[] = [];
  const ftrRunOrder: FtrRunOrder = {};

  let configCounter = 0;
  let groupCounter = 0;

  for (const { groups, queue } of ftrTypes) {
    for (const group of groups) {
      if (!group.names.length) continue;

      const key = `ftr_configs_${configCounter++}`;
      const isSingle = group.names.length === 1;
      const sortBy = isSingle ? group.names[0] : ++groupCounter;
      const title = isSingle ? group.names[0] : `FTR Configs #${sortBy}`;

      functionalGroups.push({ title, key, sortBy, queue: queue ?? defaultQueue });
      ftrRunOrder[key] = {
        title,
        expectedDurationMin: group.durationMin,
        names: group.names,
      };
    }
  }

  return { functionalGroups, ftrRunOrder };
}
