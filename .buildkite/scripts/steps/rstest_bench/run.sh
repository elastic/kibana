#!/usr/bin/env bash

# One Rstest benchmark job. RSTEST_BENCH_RUNS lists its runs as <config>[:<shard>]; the `shard`
# layout has one (run_config.sh), the `parallel` layout a CI Jest agent's worth (run_group.sh).
# Results go up as artifacts for the report.
set -euo pipefail

source .buildkite/scripts/common/util.sh

.buildkite/scripts/bootstrap.sh

read -ra runs <<< "$RSTEST_BENCH_RUNS"
results=target/rstest_bench/results/$RSTEST_BENCH_LAYOUT/$BUILDKITE_STEP_KEY

echo "--- Rstest Bench ($RSTEST_BENCH_LAYOUT): ${runs[*]}"
code=0
if [ "$RSTEST_BENCH_LAYOUT" = shard ]; then
  run=${runs[0]}
  shard=
  if [[ $run == *:* ]]; then shard=${run#*:}; fi
  OUT=$results SHARD=$shard src/dev/rstest_bench/run_config.sh "${run%%:*}" || code=$?
else
  OUT=$results src/dev/rstest_bench/run_group.sh "${BUILDKITE_STEP_KEY#rstest_bench_}" "${runs[@]}" || code=$?
fi

echo "--- Upload results"
buildkite-agent artifact upload "$results/*"

exit $code
