#!/usr/bin/env bash
# Builds the INSIGHTS_DIR folder that load_insights_logsdb.js expects (ep1..ep8 alert files, the rule definition, the mapping).
# The eight alert files come from the Kibana checkout (they are vendored there, gzipped); endpoint_alert.ndjson and mapping.json come from this pack.
# usage: tools/prepare_dataset.sh <path to your kibana checkout> [target dir, default ./insights_dir]
set -euo pipefail
KIBANA="${1:?path to your Kibana checkout}"
HERE="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${2:-$HERE/insights_dir}"
SRC="$KIBANA/x-pack/solutions/security/plugins/security_solution/scripts/data/episodes/attacks"
mkdir -p "$OUT"
for n in 1 2 3 4 5 6 7 8; do
  [ -f "$SRC/ep${n}alerts.ndjson.gz" ] || { echo "missing $SRC/ep${n}alerts.ndjson.gz" >&2; exit 1; }
  gunzip -c "$SRC/ep${n}alerts.ndjson.gz" > "$OUT/ep${n}alerts.ndjson"
done
cp "$HERE/dataset/endpoint_alert.ndjson" "$HERE/dataset/mapping.json" "$OUT/"
echo "dataset ready in $OUT"
echo "expected alert counts per episode: 9 11 32 16 5 5 6 11 (95 alerts); check: $(cat "$OUT"/ep[1-8]alerts.ndjson | wc -l | tr -d ' ') lines"
echo "next: export INSIGHTS_DIR=$OUT"
