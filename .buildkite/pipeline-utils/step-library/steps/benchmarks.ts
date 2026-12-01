/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { commandStep } from '../helpers.ts';
import {
  agentZones,
  hyperdiskBalanced,
  onDemandAgent,
  retry,
  spotAgent,
  spotZones,
} from '../presets.ts';
import type { Step } from '../types.ts';

const benchmarkZones = [
  'us-central1-a',
  'us-central1-b',
  'us-central1-c',
  'us-central1-f',
  'us-east1-b',
  'us-east1-c',
  'us-east1-d',
] as const;

const smallerBenchmarkZones = ['us-central1-c', 'us-central1-a'] as const;

export const jestBenchSteps = (): readonly Step[] => [
  commandStep({
    command: '.buildkite/scripts/steps/jest_bench.sh',
    label: 'Jest Bench',
    key: 'jest_bench',
    agents: {
      ...onDemandAgent('c4d-standard-16'),
      ...hyperdiskBalanced,
      ...agentZones(benchmarkZones),
    },
    timeout_in_minutes: 60,
    soft_fail: true,
  }),
];

// Rstest benchmark (src/dev/rstest_bench), in one of two layouts:
// - `shard`: one job per CI shard; Jest (cold, then warm cache) and then Rstest, each single-threaded.
// - `parallel`: one job per CI Jest agent's worth of shards; Jest runs them all at once as CI does,
//   Rstest one after another with several workers each.
export type RstestBenchLayout = 'shard' | 'parallel';

const rstestBenchLabel = (layout: RstestBenchLayout): string =>
  layout === 'shard' ? 'Rstest Bench' : 'Rstest Bench (parallel)';

// This step uploads `rstestBenchJobSteps`, built from the config list in the full checkout.
export const rstestBenchSteps = (layout: RstestBenchLayout): readonly Step[] => [
  commandStep({
    command: '.buildkite/scripts/steps/rstest_bench/upload_steps.sh',
    label: rstestBenchLabel(layout),
    key: `rstest_bench_${layout}`,
    agents: spotAgent('n2-standard-2', spotZones.n2),
    env: { RSTEST_BENCH_LAYOUT: layout },
    timeout_in_minutes: 10,
    retry: retry.agentLoss,
    soft_fail: true,
  }),
];

export interface RstestBenchJob {
  // A name from src/dev/rstest_bench/configs.txt.
  config: string;
  // The CI shard, e.g. `3/8`, for a config CI shards.
  shard?: string;
}

export type RstestBenchPool = 'forks' | 'threads' | 'vmForks' | 'vmThreads';

export interface RstestBenchOptions {
  // Rstest's worker pool; without one, Rstest's default (forks).
  pool?: RstestBenchPool;
  // `parallel` layout only: Rstest variants run one after another on each agent (see
  // src/dev/rstest_bench/run_group.sh); without them, the baseline alone.
  variants?: readonly string[];
}

// One job per group of runs (a single run in the `shard` layout) on CI's Jest machine type. On
// demand, so a preemption can't cut a measurement short. Then a report of all of them.
export const rstestBenchJobSteps = (
  layout: RstestBenchLayout,
  groups: ReadonlyArray<readonly RstestBenchJob[]>,
  { pool, variants }: RstestBenchOptions = {}
): readonly Step[] => {
  const tags = [pool, variants && 'variants'].filter(Boolean);
  const label = `${rstestBenchLabel(layout)}${tags.length ? ` [${tags.join(', ')}]` : ''}`;
  const keys = groups.map((_, index) => `rstest_bench_${layout}_${index + 1}`);
  return [
    ...groups.map((group, index) =>
      commandStep({
        command: '.buildkite/scripts/steps/rstest_bench/run.sh',
        label: `${label}: ${group
          .map(({ config, shard }) => (shard ? `${config} ${shard}` : config))
          .join(', ')}`,
        key: keys[index],
        agents: onDemandAgent('n2-standard-8'),
        env: {
          RSTEST_BENCH_LAYOUT: layout,
          RSTEST_BENCH_RUNS: group
            .map(({ config, shard }) => (shard ? `${config}:${shard}` : config))
            .join(' '),
          ...(pool ? { BENCH_POOL: pool } : {}),
          ...(variants ? { RSTEST_VARIANTS: variants.join(' ') } : {}),
        },
        // Each variant reruns every shard.
        timeout_in_minutes: variants ? 180 : 120,
        retry: retry.agentLoss,
        soft_fail: true,
      })
    ),
    commandStep({
      command: '.buildkite/scripts/steps/rstest_bench/report.sh',
      label: `${label}: report`,
      key: `rstest_bench_${layout}_report`,
      depends_on: keys,
      allow_dependency_failure: true,
      agents: spotAgent('n2-standard-2', spotZones.n2),
      env: { RSTEST_BENCH_LAYOUT: layout },
      timeout_in_minutes: 15,
      retry: retry.agentLoss,
      soft_fail: true,
    }),
  ];
};

export const ftrBenchSteps = (): readonly Step[] => [
  commandStep({
    command: '.buildkite/scripts/steps/ftr_bench.sh',
    label: 'FTR Bench',
    key: 'ftr_bench',
    agents: {
      ...onDemandAgent('c4d-standard-16'),
      ...hyperdiskBalanced,
      ...agentZones(smallerBenchmarkZones),
      diskSizeGb: 200,
    },
    timeout_in_minutes: 120,
    soft_fail: true,
  }),
];

export const pageLoadBenchSteps = (): readonly Step[] => [
  commandStep({
    command: '.buildkite/scripts/steps/page_load_bench.sh',
    label: 'Page Load Bench',
    key: 'page_load_bench',
    agents: {
      ...onDemandAgent('c4d-standard-16'),
      ...hyperdiskBalanced,
      ...agentZones(smallerBenchmarkZones),
      diskSizeGb: 200,
    },
    timeout_in_minutes: 120,
    soft_fail: true,
  }),
];

export const warmStartMemoryBenchSteps = (): readonly Step[] => [
  commandStep({
    command: '.buildkite/scripts/steps/warm_start_memory_bench.sh',
    label: 'Warm-start Memory Bench',
    key: 'warm_start_memory_bench',
    depends_on: 'build',
    agents: {
      ...onDemandAgent('c4d-standard-16'),
      ...hyperdiskBalanced,
      ...agentZones(benchmarkZones),
    },
    timeout_in_minutes: 90,
    env: { WARM_START_MEMORY_COMMENT_ENABLED: 'true' },
    soft_fail: true,
  }),
];
