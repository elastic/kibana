#!/usr/bin/env bash
#
# Boots Kibana once per serverless project type, without Elasticsearch, so that NODE_COMPILE_CACHE stores the
# code compiled during startup. Every project type adds the modules of its own plugins to the same cache.
# A failed warm-up only means a smaller (or empty) cache, so it never fails the image build.
#
# Usage: warmup.sh <cache-dir>
set -uo pipefail

CACHE_DIR="${1:?Usage: warmup.sh <cache-dir>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK_DIR=/tmp/kibana-compile-cache-warmup

# Node only reuses entries written by the same binary and V8 flags. Serverless runs bin/kibana with pointer
# compression enabled (KBN_ENABLE_POINTER_COMPRESSION=true in the kibana-controller config).
export KBN_ENABLE_POINTER_COMPRESSION=true

mkdir -p "$CACHE_DIR" "$WORK_DIR/data"

for project_type in es oblt security vectordb; do
  echo "Warming up the compile cache for --serverless=$project_type"
  started=$SECONDS
  NODE_COMPILE_CACHE="$CACHE_DIR" NODE_OPTIONS="--require $HERE/stop_when_idle.js" \
    /usr/share/kibana/bin/kibana --serverless="$project_type" -c "$HERE/kibana.yml" \
    > "$WORK_DIR/$project_type.log" 2>&1
  status=$?
  grep 'compile cache warm-up:' "$WORK_DIR/$project_type.log" || {
    echo "WARNING: Kibana exited (status $status) before the warm-up finished. Last log lines:"
    tail -n 20 "$WORK_DIR/$project_type.log"
  }
  echo "  took $((SECONDS - started))s, cache entries so far: $(find "$CACHE_DIR" -type f | wc -l)"
done

echo "Compile cache: $(du -sh "$CACHE_DIR" | cut -f1) in $(ls "$CACHE_DIR" | tr '\n' ' ')"
rm -rf "$WORK_DIR"
exit 0
