#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

echo --- Vitest Bench
node scripts/bench.js --config src/platform/packages/shared/kbn-vitest/benchmark.config.ts --left "${GITHUB_PR_MERGE_BASE}" --right "${BUILDKITE_COMMIT}" --profile --debug --config-from-cwd
