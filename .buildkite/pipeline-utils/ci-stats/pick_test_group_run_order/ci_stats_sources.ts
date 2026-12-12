/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { CI_STATS_DEFAULTS, PIPELINES } from './const.ts';
import type { RunOrderConfig } from './env_config.ts';
import type { FTRManifestEntry } from '#pipeline-utils/ci-stats/pick_test_group_run_order/ftr_manifests';

type CiStatsSource =
  | { branch: string; jobName: string }
  | { prId: string; jobName: string }
  | { commit: string; jobName: string };

interface CiStatsGroup {
  type: string;
  queue?: string;
  defaultMin?: number;
  maxMin: number;
  tooLongMin?: number;
  minimumIsolationMin?: number;
  overheadMin?: number;
  warmupMin?: number;
  concurrency?: number;
  names: string[];
}

/**
 * Build the prioritized list of historical jobs ci-stats should consult to
 * estimate per-config durations. Order matters: earlier entries win.
 */
export function buildCiStatsSources(args: {
  trackedBranch: string;
  ownBranch: string;
  pipelineSlug: string;
  prNumber: string | undefined;
  /** Reference commit for past test durations used to size and balance groups, not to select tests. */
  timingBase: string | undefined;
}): CiStatsSource[] {
  const { trackedBranch, ownBranch, pipelineSlug, prNumber, timingBase } = args;

  const isMergeQueue = pipelineSlug === PIPELINES.MERGE_QUEUE;

  return [
    // try to get times from a recent successful job on this PR
    ...(prNumber ? [{ prId: prNumber, jobName: PIPELINES.PULL_REQUEST }] : []),
    // if we are running on an external job, try finding times that are specific to that job
    // kibana-elasticsearch-serverless-verify-and-promote is not necessarily run in commit order -
    // using kibana-on-merge groups will provide a closer approximation, with a failure mode -
    // of too many ftr groups instead of potential timeouts.
    // merge-queue builds run on throwaway gh-readonly-queue/* branches, so their own
    // branch has no history; they use timingBase and tracked-branch sources below.
    ...(!prNumber &&
    !isMergeQueue &&
    pipelineSlug !== PIPELINES.ON_MERGE &&
    pipelineSlug !== PIPELINES.ES_SERVERLESS_VERIFY
      ? [
          { branch: ownBranch, jobName: pipelineSlug },
          { branch: trackedBranch, jobName: pipelineSlug },
        ]
      : []),
    // The timing-history base remains MERGE_QUEUE_MERGE_BASE on queue builds,
    // and may have results only in kibana-merge-queue.
    ...(timingBase
      ? [
          { commit: timingBase, jobName: PIPELINES.ON_MERGE },
          { commit: timingBase, jobName: PIPELINES.MERGE_QUEUE },
        ]
      : []),
    // merge-queue builds report the target branch as their branch, so recent queue
    // builds on the tracked branch are a good source for Jest durations
    ...(isMergeQueue ? [{ branch: trackedBranch, jobName: PIPELINES.MERGE_QUEUE }] : []),
    // fallback to the latest times from the tracked branch
    { branch: trackedBranch, jobName: PIPELINES.ON_MERGE },
    // finally fallback to the latest times from the main branch in case this branch is brand new
    { branch: 'main', jobName: PIPELINES.ON_MERGE },
  ];
}

/**
 * Build the test-type groups (unit / integration / functional-by-queue) the
 * ci-stats endpoint partitions into runnable chunks.
 */
export function buildCiStatsGroups(args: {
  jestUnitConfigs: string[];
  vitestUnitConfigs?: string[];
  jestIntegrationConfigs: string[];
  ftrManifestEntriesByQueue: Map<string, FTRManifestEntry[]>;
  config: RunOrderConfig;
}): CiStatsGroup[] {
  const {
    jestUnitConfigs,
    vitestUnitConfigs = [],
    jestIntegrationConfigs,
    ftrManifestEntriesByQueue,
    config,
  } = args;

  return [
    {
      type: config.unitType,
      ...CI_STATS_DEFAULTS.JEST_UNIT,
      maxMin: config.jestUnitMaxMinutes,
      tooLongMin: config.jestUnitTooLongMinutes,
      names: jestUnitConfigs,
    },
    ...(vitestUnitConfigs.length > 0
      ? [
          {
            type: config.vitestUnitType,
            ...CI_STATS_DEFAULTS.VITEST_UNIT,
            maxMin: config.vitestUnitMaxMinutes,
            tooLongMin: config.vitestUnitTooLongMinutes,
            names: vitestUnitConfigs,
          },
        ]
      : []),
    {
      type: config.integrationType,
      ...CI_STATS_DEFAULTS.JEST_INTEGRATION,
      maxMin: config.jestIntegrationMaxMinutes,
      tooLongMin: config.jestIntegrationTooLongMinutes,
      names: jestIntegrationConfigs,
    },
    ...ftrManifestEntriesByQueue.entries().map(([queue, manifestEntries]) => ({
      type: config.functionalType,
      ...CI_STATS_DEFAULTS.FUNCTIONAL,
      queue,
      maxMin: config.functionalMaxMinutes,
      tooLongMin: config.functionalTooLongMinutes,
      minimumIsolationMin: config.functionalMinimumIsolationMin,
      names: manifestEntries.map((entry) => entry.path),
    })),
  ];
}
