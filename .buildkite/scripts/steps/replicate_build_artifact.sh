#!/usr/bin/env bash

set -euo pipefail

source "$(dirname "$0")/../common/util.sh"

echo "--- Wait for the build's regional GCS upload"
"${SCRIPTS_COMMON_DIR}/activate_service_account.sh" "kibana-ci-artifacts-${GCS_CI_ARTIFACT_REGIONS[0]}"
# Leave five minutes of the step timeout for the transfer.
deadline=$(( $(date +%s) + 600 ))
buildkite-agent meta-data set build-artifact-replication-deadline "$deadline"
while true; do
  source_region="$(buildkite-agent meta-data get build-artifact-region --default '' 2>/dev/null || true)"
  if [[ "$source_region" == "failed" || "$source_region" == "skip" ]]; then
    echo "No replication needed: ${source_region}."
    exit 0
  fi
  if is_gcs_artifact_region "$source_region"; then
    break
  fi
  if (( $(date +%s) >= deadline )); then
    echo "Timed out waiting for the build's regional upload." >&2
    exit 1
  fi
  sleep 2
done

tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT

artifact=kibana-default.tar.zst
echo "--- Download ${artifact} from ${source_region}"
BUILDKITE_AGENT_GCP_REGION="$source_region" retry 3 2 download_tmp_artifact "$artifact" "$tmp_dir" "$BUILDKITE_BUILD_ID" false

echo "--- Replicate ${artifact} to remaining GCS buckets"
sha256="$(sha256_of "$tmp_dir/$artifact")"
upload_tmp_artifact_to_regions "$tmp_dir/$artifact" "$artifact" "$BUILDKITE_BUILD_ID" "$sha256" "$source_region"
