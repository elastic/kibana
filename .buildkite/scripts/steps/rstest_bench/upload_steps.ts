/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/* eslint "no-restricted-syntax": [
            "error",
            {
                "selector": "CallExpression[callee.object.name='console'][callee.property.name!=/^(warn|error)$/]",
                "message": "Debug logging to stdout in this file will attempt to upload the log message as yaml to buildkite, which might result in pipeline syntax error. Use emitPipeline() to upload steps, or log to stderr."
            }
        ] */

// Emits the Rstest benchmark jobs for RSTEST_BENCH_LAYOUT: one per CI shard of each config in
// src/dev/rstest_bench/configs.txt (CI's shard counts from sharded_jest_configs.json), or for the
// `parallel` layout, one per group of as many shards as CI runs at once on a Jest agent.
import Fs from 'fs';
import Path from 'path';
import { emitPipeline } from '#pipeline-utils';
import { JEST_AGENTS } from '#pipeline-utils/ci-stats/pick_test_group_run_order/const';
import { getKibanaDir } from '#pipeline-utils/get_kibana_dir';
import {
  renderSteps,
  rstestBenchJobSteps,
  type RstestBenchJob,
  type RstestBenchLayout,
  type RstestBenchPool,
} from '#pipeline-utils/step-library';

const layout = process.env.RSTEST_BENCH_LAYOUT;
if (layout !== 'shard' && layout !== 'parallel') {
  console.error(`RSTEST_BENCH_LAYOUT must be 'shard' or 'parallel', got '${layout}'`);
  process.exit(1);
}

// `ci:bench-rstest-pool-<type>` (lowercase) picks Rstest's worker pool for either layout.
const POOLS: Record<string, RstestBenchPool> = {
  forks: 'forks',
  threads: 'threads',
  vmforks: 'vmForks',
  vmthreads: 'vmThreads',
};
const poolLabel = (process.env.GITHUB_PR_LABELS ?? '')
  .split(',')
  .map((label) => label.trim().match(/^ci:bench-rstest-pool-(\w+)$/)?.[1])
  .find(Boolean);
if (poolLabel && !POOLS[poolLabel]) {
  console.error(`Unknown Rstest pool label 'ci:bench-rstest-pool-${poolLabel}'`);
  process.exit(1);
}
const pool = poolLabel ? POOLS[poolLabel] : undefined;

// `ci:bench-rstest-variants` (parallel layout): Rstest also without the export-getter patch, with
// `isolate: false`, and with both, each on the same agent as the baseline.
const prLabels = (process.env.GITHUB_PR_LABELS ?? '').split(',').map((label) => label.trim());
const variants =
  layout === 'parallel' && prLabels.includes('ci:bench-rstest-variants')
    ? ['base', 'nocycle', 'noisolate', 'both']
    : undefined;

const kibanaDir = getKibanaDir();
const shardCounts: Record<string, number> = JSON.parse(
  Fs.readFileSync(Path.join(kibanaDir, '.buildkite/sharded_jest_configs.json'), 'utf8')
);

const jobs: RstestBenchJob[] = Fs.readFileSync(
  Path.join(kibanaDir, 'src/dev/rstest_bench/configs.txt'),
  'utf8'
)
  .split('\n')
  .filter(Boolean)
  .flatMap((line) => {
    const [config, jestConfig] = line.split(/\s+/);
    const count = shardCounts[jestConfig] ?? 1;
    return count === 1
      ? [{ config }]
      : Array.from({ length: count }, (_, index) => ({ config, shard: `${index + 1}/${count}` }));
  });

const groupSize = layout === 'shard' ? 1 : JEST_AGENTS.UNIT.maxParallel;
const groups = Array.from({ length: Math.ceil(jobs.length / groupSize) }, (_, index) =>
  jobs.slice(index * groupSize, (index + 1) * groupSize)
);

emitPipeline([
  renderSteps(rstestBenchJobSteps(layout satisfies RstestBenchLayout, groups, { pool, variants }), {
    header: true,
  }),
]);
