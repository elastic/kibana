#!/usr/bin/env bash
# Rstest benchmark, CI layout: the work of one CI Jest agent (several configs or shards), run the way
# each runner suits it. Jest as CI runs it: every run at once from a cold cache, each `--runInBand`
# with CI's heap limit. Rstest: the same runs one after another, each with several workers. Records
# each phase's wall and CPU time and the peak RSS of its process tree (modes jest-group and
# rstest-group), plus every run's own results (modes jest and rstest).
#
# Usage: src/dev/rstest_bench/run_group.sh <group id> <name>[:<shard>]...
# Env:
#   RSTEST_WORKERS  Rstest workers per run (default: the number of runs, CI's Jest processes per agent).
#   BENCH_POOL      Rstest's worker pool, as for run_config.sh.
#   OUT             results directory (default target/rstest_bench/results).
set -euo pipefail
cd "$(dirname "$0")/../../.."

BENCH=src/dev/rstest_bench
GROUP=$1
shift
RUNS=("$@")
RSTEST_WORKERS=${RSTEST_WORKERS:-${#RUNS[@]}}
export OUT=${OUT:-target/rstest_bench/results}
mkdir -p "$OUT"
source "$BENCH/measure.sh"

echo "$GROUP rstestWorkers=$RSTEST_WORKERS pool=${BENCH_POOL:-forks} runs=${RUNS[*]}" >> "$OUT/groups.txt"

# run_config <mode> <name>[:<shard>] [env...]: one run_config.sh call for a run.
run_config() {
  local mode=$1 run=$2
  shift 2
  local shard=
  if [[ $run == *:* ]]; then shard=${run#*:}; fi
  env MODES="$mode" SHARD="$shard" "$@" "$BENCH/run_config.sh" "${run%%:*}"
}

# Jest metadata (Rstest's file lists) and the emotion plugin first, outside the timed phases.
for run in "${RUNS[@]}"; do
  run_config "" "$run"
done

# Like .buildkite/scripts/steps/test/jest_parallel.sh: one `--runInBand` process per config.
jest_phase() {
  local code=0 pids=()
  for run in "$@"; do
    run_config jest "$run" PREPARE=0 NODE_OPTIONS=--max-old-space-size=4096 &
    pids+=($!)
  done
  for pid in "${pids[@]}"; do wait "$pid" || code=$?; done
  return $code
}

rstest_phase() {
  local code=0
  for run in "$@"; do
    run_config rstest "$run" PREPARE=0 WORKERS="$RSTEST_WORKERS" || code=$?
  done
  return $code
}

export -f run_config jest_phase rstest_phase
export BENCH RSTEST_WORKERS

rm -rf data/jest-cache
measure jest-group "$GROUP" bash -c 'jest_phase "$@"' _ "${RUNS[@]}"
measure rstest-group "$GROUP" bash -c 'rstest_phase "$@"' _ "${RUNS[@]}"
