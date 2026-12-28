#!/bin/bash

# Loads the graph test archives in logsdb_columnar mode, for manual testing.
#
# The FTR suites build the logsdb_columnar variant at run time from the regular archives, so there
# are no *_logsdb_columnar copies of the log archives. This script does the same steps:
#   - log data streams (logs_okta_system, logs_gcp_audit): installs the archive's index template with
#     `index.mode` set to `logsdb_columnar`, then loads only the documents.
#   - alerts (security_alerts_modified_mappings, security_alerts_ecs_only_mappings): loads the
#     regular archive, then indexes the flat `_source` documents of its *_logsdb_columnar folder over it.
#
# Usage: bash load_logsdb_columnar_archives.sh <archive> [<archive> ...]
#        bash load_logsdb_columnar_archives.sh all

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
KIBANA_ROOT="$SCRIPT_DIR/../../../../../../.."
ARCHIVES_DIR="x-pack/solutions/security/test/cloud_security_posture_functional/es_archives"

ES_URL="${ES_URL:-http://elastic:changeme@localhost:9200}"
KIBANA_URL="${KIBANA_URL:-http://elastic:changeme@localhost:5601}"

es_archiver() {
  (cd "$KIBANA_ROOT" && node scripts/es_archiver "$@" --es-url "$ES_URL" --kibana-url "$KIBANA_URL")
}

load_logs() {
  local archive=$1
  local mappings="$KIBANA_ROOT/$ARCHIVES_DIR/$archive/mappings.json"
  local template_file
  template_file="$(mktemp)"

  # Writes the template body with the index mode replaced; prints "<template name> <data stream>"
  local names
  names="$(node -e '
    const fs = require("fs");
    const { value } = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const { name, ...template } = value.template;
    template.template.settings.index.mode = "logsdb_columnar";
    fs.writeFileSync(process.argv[2], JSON.stringify(template));
    console.log(name, value.data_stream);
  ' "$mappings" "$template_file")"
  local template_name="${names%% *}"
  local data_stream="${names##* }"

  echo "Loading $archive into '$data_stream' with index.mode logsdb_columnar..."
  # Remove a previous load so the documents are not rejected as duplicates
  curl -s -X DELETE "$ES_URL/_data_stream/$data_stream" > /dev/null
  curl -sf -X PUT "$ES_URL/_index_template/$template_name" \
    -H 'Content-Type: application/json' --data-binary "@$template_file" > /dev/null
  rm -f "$template_file"

  es_archiver load "$ARCHIVES_DIR/$archive" --docs-only
}

load_alerts() {
  local archive=$1
  echo "Loading $archive with flat _source documents..."
  es_archiver load "$ARCHIVES_DIR/$archive"
  es_archiver load "$ARCHIVES_DIR/${archive}_logsdb_columnar" --docs-only
}

if [ $# -eq 0 ]; then
  echo "Usage: bash $0 <archive> [<archive> ...] | all" >&2
  echo "Archives: logs_okta_system logs_gcp_audit security_alerts_modified_mappings security_alerts_ecs_only_mappings" >&2
  exit 1
fi

if [ "$1" = "all" ]; then
  set -- logs_okta_system logs_gcp_audit security_alerts_modified_mappings security_alerts_ecs_only_mappings
fi

for archive in "$@"; do
  case "$archive" in
    logs_okta_system | logs_gcp_audit) load_logs "$archive" ;;
    security_alerts_modified_mappings | security_alerts_ecs_only_mappings) load_alerts "$archive" ;;
    *) echo "Unknown archive: $archive" >&2; exit 1 ;;
  esac
done
