#!/usr/bin/env bash
# Rstest benchmark: runs one Jest config from configs.txt, or one shard of it, under Jest and Rstest,
# one after another, recording each runner's report, wall and CPU time (all child processes), and
# peak RSS of its process tree.
#
# Usage: src/dev/rstest_bench/run_config.sh <name>
# Env:
#   SHARD    Jest shard, e.g. 3/8. Both runners run exactly the files Jest picks for it.
#   MODES    any of jest-cold jest-warm rstest, run in that order (default: all three).
#            jest-cold clears data/jest-cache first; jest-warm reuses whatever cache is there.
#   WORKERS  workers per runner (default 1: Jest --runInBand, as CI runs every config).
#   OUT      results directory (default target/rstest_bench/results).
set -euo pipefail
cd "$(dirname "$0")/../../.."

BENCH=src/dev/rstest_bench
WORK=target/rstest_bench
NAME=$1
SHARD=${SHARD:-}
MODES=${MODES:-jest-cold jest-warm rstest}
WORKERS=${WORKERS:-1}
OUT=${OUT:-$WORK/results}

CONFIG=$(awk -v name="$NAME" '$1 == name { print $2 }' "$BENCH/configs.txt")
if [ -z "$CONFIG" ]; then
  echo "unknown config '$NAME', see $BENCH/configs.txt" >&2
  exit 2
fi
RUN=$NAME${SHARD:+.${SHARD/\//of}}
SHARD_ARGS=(${SHARD:+"--shard=$SHARD"})
mkdir -p "$OUT" "$WORK/jest_meta"

# The repo's @swc/plugin-emotion is built for Jest's swc; Rstest's swc needs a newer build.
if [ ! -d "$WORK/deps/node_modules/@swc/plugin-emotion" ]; then
  npm install --prefix "$WORK/deps" --no-save --no-package-lock --no-audit --no-fund @swc/plugin-emotion@20.0.3
fi

# Every `scripts/jest` call runs without CI and BUILDKITE, as locally: CI=true adds Kibana's JUnit
# and failed-test reporting, and in Buildkite a call that exits cleanly marks its config/shard done
# for the job, which makes the next call with that config skip it.
JEST_ENV=(env -u CI -u BUILDKITE)

# Jest's resolved config and its file list for this run; `scripts/jest` logs a line before both.
"${JEST_ENV[@]}" node scripts/jest --config "$CONFIG" --showConfig | sed -n '/^{/,$p' > "$WORK/jest_meta/$NAME.config.json"
"${JEST_ENV[@]}" node scripts/jest --config "$CONFIG" --listTests "${SHARD_ARGS[@]}" | grep '^/' > "$WORK/jest_meta/$RUN.files.txt"

# measure <mode> <command...>: runs the command with its output in $OUT/<mode>_<run>.{out,err}.
measure() {
  local mode=$1
  shift
  local base=$OUT/${mode}_$RUN
  local load
  load=$(node -p "require('os').loadavg()[1].toFixed(2)")
  # bash's `time` includes every waited-for descendant, on Linux and macOS alike.
  bash -c 'TIMEFORMAT="%R %U %S"; { time "${@:2}" > "$1.out" 2> "$1.err"; } 2> "$1.time"' _ "$base" "$@" &
  local pid=$!
  node "$BENCH/rss_sampler.js" "$pid" > "$base.rss" &
  local sampler=$!
  local code=0
  wait "$pid" || code=$?
  wait "$sampler"
  local real user sys tree proc
  read -r real user sys < "$base.time"
  read -r tree proc < "$base.rss"
  echo "$mode $RUN exit=$code real/user/sys=$real $user $sys peakRssMB=$tree maxProcRssMB=$proc load=$load" | tee -a "$OUT/times.txt"
}

if [ "$WORKERS" = 1 ]; then
  JEST_WORKERS=(--runInBand)
else
  JEST_WORKERS=(--maxWorkers="$WORKERS")
fi

for mode in $MODES; do
  case $mode in
    jest-cold | jest-warm)
      if [ "$mode" = jest-cold ]; then
        rm -rf data/jest-cache
      fi
      measure "$mode" "${JEST_ENV[@]}" JEST_PERF_OUT="$OUT/${mode}_$RUN.perf.jsonl" node scripts/jest \
        --config "$CONFIG" "${JEST_WORKERS[@]}" "${SHARD_ARGS[@]}" --coverage=false --passWithNoTests \
        --json --outputFile="$OUT/${mode}_$RUN.json" \
        --reporters=default --reporters="$PWD/$BENCH/jest_perf_reporter.js"
      ;;
    rstest)
      # No persistent cache: Rstest builds from scratch every run.
      rm -rf "$WORK/dist/$RUN" "$WORK/snaps/$NAME"
      measure rstest env -u CI BENCH_CONFIG="$NAME" BENCH_RUN="$RUN" BENCH_WORKERS="$WORKERS" \
        node_modules/.bin/rstest run --config-loader jiti -c "$BENCH/rstest.config.ts" --reporters=json
      rm -rf "$WORK/dist/$RUN"
      ;;
    *)
      echo "unknown mode '$mode'" >&2
      exit 2
      ;;
  esac
done
