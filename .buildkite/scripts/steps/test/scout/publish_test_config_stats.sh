#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/bootstrap.sh

STATS_DIR="target/scout_test_config_stats"
GCS_DESTINATION="gs://kibana-ci-scout-metadata/test_config_stats"

echo '--- Export Scout test config stats'
node scripts/scout export-test-config-stats --lookbackDays 7 --outputDir "$STATS_DIR"

echo "--- Upload Scout test config stats to $GCS_DESTINATION"
.buildkite/scripts/common/activate_service_account.sh kibana-ci-scout-metadata
gcloud storage rsync "$STATS_DIR" "$GCS_DESTINATION" --recursive --delete-unmatched-destination-objects
