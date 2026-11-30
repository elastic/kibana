#!/usr/bin/env bash

# One Rstest benchmark job: a config (RSTEST_BENCH_CONFIG), or one CI shard of it
# (RSTEST_BENCH_SHARD, e.g. 3/8), under Jest and Rstest. Results go up as artifacts for the report.
set -euo pipefail

source .buildkite/scripts/common/util.sh

.buildkite/scripts/bootstrap.sh

shard=${RSTEST_BENCH_SHARD:-}
results=target/rstest_bench/results/${RSTEST_BENCH_CONFIG}${shard:+_${shard/\//of}}

echo "--- Rstest Bench: $RSTEST_BENCH_CONFIG ${shard}"
code=0
OUT=$results SHARD=$shard src/dev/rstest_bench/run_config.sh "$RSTEST_BENCH_CONFIG" || code=$?

echo "--- Upload results"
buildkite-agent artifact upload "$results/*"

exit $code
