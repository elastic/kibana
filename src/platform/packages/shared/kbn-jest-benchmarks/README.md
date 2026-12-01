# @kbn/jest-benchmarks

Compare merge-base Jest with Rstest in the current checkout through the existing `@kbn/bench` runner and Jest Bench CI step.

The four existing workloads remain unchanged: Cases shard 1/32, Security server-lib shard 1/16, the Alerting plugin test, and all Streams tests. Each side warms up once and runs five measured repetitions. Jest selects the baseline files once; both runners then execute that exact repository-relative manifest. Preparation, dependency installation, metadata and snapshot copying happen before measurement.

The merge-base worktree runs Jest with `--runInBand`. The current checkout runs Rstest 1.0.0-beta.1 with one `forks` worker and `isolate: false`, so compatible test files reuse the worker and its dependency modules. Both runners use `NODE_ENV=test` and unset `CI` and `BUILDKITE` to avoid reporting overhead and checkpoint skips. Rstest retains Rspack's native barrel optimization.

The standard bench report compares wall time, CPU, GC and aggregate process memory. Max RSS sums each monitored process's lifetime maximum; it is not a simultaneous process-tree peak. The same runner measures both sides; the Rstest harness's separate sampler is not used.

Test failures, file or test-count mismatches, unmatched snapshot counts, unhandled errors and new or updated snapshot assertions invalidate the comparison. Jest's `--ci` and Rstest's `--no-update` disable snapshot writes while the `CI` environment variable remains unset. Expected snapshots are copied to the inherited scratch location; repository snapshots are never regenerated. The shared compatibility setup matches Jest's thrown-message snapshot format while retaining ordinary Error snapshots.

Run from the candidate checkout, using its exact current commit as the right ref:

```sh
node scripts/bench.js --config src/platform/packages/shared/kbn-jest-benchmarks/benchmark.config.ts --left <merge-base-sha> --right <current-head-sha> --profile --verbose --config-from-cwd
```

The benchmark configuration is loaded from the current checkout for both sides. Its shared command dispatches by execution directory: the current checkout uses Rstest; the isolated baseline worktree uses Jest. Select the existing `ci:bench-jest` step for CI; the separate sharded Rstest benchmark is not required.

The regular unit and integration CI jobs execute their selected files through Rstest using `scripts/jest_all --runner=rstest`. Jest retains config discovery, sharding, global setup and teardown, checkpoints, and its existing JUnit, CI-stats, and Scout reporters. A custom runner groups files with the same resolved config and environment options into a Rstest process, uses the benchmark's persistent-worker settings, and returns file results to Jest; a missing file, unsupported test environment, or runner failure fails the job. External snapshots use Jest's existing keys, and Rstest cannot update snapshots. These correctness jobs include Jest orchestration overhead; the benchmark candidate executes Rstest directly for resource measurement. Local Jest commands continue to use Jest unless the Rstest runner is selected explicitly.
