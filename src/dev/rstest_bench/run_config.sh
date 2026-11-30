#!/usr/bin/env bash
# Rstest benchmark: runs one Jest config from configs.txt, or one shard of it, under Jest and Rstest,
# one after another, recording each runner's report, wall and CPU time (all child processes), and
# peak RSS of its process tree.
#
# Usage: src/dev/rstest_bench/run_config.sh <name>
# Env:
#   SHARD    Jest shard, e.g. 3/8. Both runners run exactly the files Jest picks for it.
#   MODES    any of jest-cold jest-warm jest rstest, run in that order (default: jest-cold jest-warm
#            rstest; empty: only prepare). jest-cold clears data/jest-cache first; jest-warm and jest
#            reuse whatever cache is there (jest: for run_group.sh, which clears it once).
#   PREPARE  0 skips writing Jest's metadata and installing the emotion plugin (already done).
#   WORKERS  workers per runner (default 1: Jest --runInBand, as CI runs every config).
#   BENCH_POOL  Rstest's worker pool: forks, threads, vmForks or vmThreads (default: Rstest's, forks).
#   BENCH_ISOLATE  false: test files in a Rstest worker share its module cache (Rstest's `isolate`).
#   BENCH_NO_CYCLE_SAFE  1: drop the export-getter patch that makes import-cycle reads return undefined.
#   BENCH_VARIANT  names the Rstest results rstest-<variant>_<run> instead of rstest_<run>.
#   OUT      results directory (default target/rstest_bench/results).
#   BENCH_JEST_CONFIG  explicit config path instead of resolving NAME through configs.txt.
#   BENCH_TEST_FILES   prepared absolute file list instead of asking Jest to select the files again.
set -euo pipefail
cd "$(dirname "$0")/../../.."

BENCH=src/dev/rstest_bench
WORK=target/rstest_bench
NAME=$1
SHARD=${SHARD:-}
MODES=${MODES-jest-cold jest-warm rstest}
PREPARE=${PREPARE:-1}
WORKERS=${WORKERS:-1}
OUT=${OUT:-$WORK/results}
source "$BENCH/measure.sh"

CONFIG=${BENCH_JEST_CONFIG:-$(awk -v name="$NAME" '$1 == name { print $2 }' "$BENCH/configs.txt")}
if [ -z "$CONFIG" ]; then
  echo "unknown config '$NAME', see $BENCH/configs.txt" >&2
  exit 2
fi
RUN=$NAME${SHARD:+.${SHARD/\//of}}
SHARD_ARGS=(${SHARD:+"--shard=$SHARD"})
mkdir -p "$OUT" "$WORK/jest_meta"

# Every `scripts/jest` call runs without CI and BUILDKITE, as locally: CI=true adds Kibana's JUnit
# and failed-test reporting, and in Buildkite a call that exits cleanly marks its config/shard done
# for the job, which makes the next call with that config skip it.
JEST_ENV=(env -u CI -u BUILDKITE)

if [ "$PREPARE" != 0 ]; then
  # The repo's @swc/plugin-emotion is built for Jest's swc; Rstest's swc needs a newer build.
  if [ ! -d "$WORK/deps/node_modules/@swc/plugin-emotion" ]; then
    npm install --prefix "$WORK/deps" --no-save --no-package-lock --no-audit --no-fund @swc/plugin-emotion@20.0.3
  fi
  # Jest's resolved config and its file list for this run; `scripts/jest` logs a line before both.
  "${JEST_ENV[@]}" node scripts/jest --config "$CONFIG" --showConfig | sed -n '/^{/,$p' > "$WORK/jest_meta/$NAME.config.json"
  if [ -n "${BENCH_TEST_FILES:-}" ]; then
    cp "$BENCH_TEST_FILES" "$WORK/jest_meta/$RUN.files.txt"
  else
    "${JEST_ENV[@]}" node scripts/jest --config "$CONFIG" --listTests "${SHARD_ARGS[@]}" | grep '^/' > "$WORK/jest_meta/$RUN.files.txt"
  fi
fi
if [ "$WORKERS" = 1 ]; then
  JEST_WORKERS=(--runInBand)
else
  JEST_WORKERS=(--maxWorkers="$WORKERS")
fi

for mode in $MODES; do
  case $mode in
    jest-cold | jest-warm | jest)
      if [ "$mode" = jest-cold ]; then
        rm -rf data/jest-cache
      fi
      measure "$mode" "$RUN" "${JEST_ENV[@]}" JEST_PERF_OUT="$OUT/${mode}_$RUN.perf.jsonl" node scripts/jest \
        --config "$CONFIG" "${JEST_WORKERS[@]}" "${SHARD_ARGS[@]}" --coverage=false --passWithNoTests \
        --json --outputFile="$OUT/${mode}_$RUN.json" \
        --reporters=default --reporters="$PWD/$BENCH/jest_perf_reporter.js"
      ;;
    rstest)
      # No persistent cache: Rstest builds from scratch every run.
      mode=rstest${BENCH_VARIANT:+-$BENCH_VARIANT}
      rm -rf "$WORK/dist/$RUN" "$WORK/snaps/$NAME"
      measure "$mode" "$RUN" env -u CI BENCH_CONFIG="$NAME" BENCH_RUN="$RUN" BENCH_WORKERS="$WORKERS" \
        node_modules/.bin/rstest run --config-loader jiti -c "$BENCH/rstest.config.ts" --reporters=json
      rm -rf "$WORK/dist/$RUN"
      ;;
    *)
      echo "unknown mode '$mode'" >&2
      exit 2
      ;;
  esac
done
