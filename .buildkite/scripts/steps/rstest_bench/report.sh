#!/usr/bin/env bash

# Rstest benchmark report: collects every job's results for RSTEST_BENCH_LAYOUT and annotates the
# build with the comparison.
set -euo pipefail

results=target/rstest_bench/results/$RSTEST_BENCH_LAYOUT
mkdir -p "$results"

echo "--- Download results"
buildkite-agent artifact download "$results/*/*" .

echo "--- Report"
node src/dev/rstest_bench/categorize.js "$results" > "$results/categories.txt"
node src/dev/rstest_bench/report.js "$results" > "$results/report.md"
cat "$results/report.md"
buildkite-agent annotate --style info --context "rstest-bench-$RSTEST_BENCH_LAYOUT" < "$results/report.md"
buildkite-agent artifact upload "$results/report.md;$results/report.json;$results/categories.json;$results/categories.txt"
