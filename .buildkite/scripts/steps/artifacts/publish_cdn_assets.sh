#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh
source .buildkite/scripts/steps/artifacts/env.sh
source .buildkite/scripts/steps/artifacts/cdn_assets.sh

print_if_dry_run

# main is published by the serverless container image pipeline (docker_image.sh)
if [[ "$BUILDKITE_BRANCH" == "main" ]] || [[ "$BUILDKITE_BRANCH" != "$KIBANA_BASE_BRANCH" ]]; then
  echo "Skipping CDN assets publishing for branch $BUILDKITE_BRANCH"
  exit 0
fi

echo "--- Check CDN readiness"
load_cdn_config
if cdn_assets_ready; then
  echo "CDN assets for $GIT_ABBREV_COMMIT are already available at $CDN_READINESS_URL, skipping upload"
  exit 0
fi

if [[ "${DRY_RUN:-}" =~ ^(1|true)$ ]]; then
  echo "DRY_RUN enabled, skipping the upload of CDN assets for $GIT_ABBREV_COMMIT"
  exit 0
fi

.buildkite/scripts/bootstrap.sh

echo "--- Download CDN assets"
CDN_ASSETS_ARCHIVE="kibana-$FULL_VERSION-cdn-assets.tar.gz"
mkdir -p target
download_artifact "$CDN_ASSETS_ARCHIVE" target --build "$BUILDKITE_BUILD_ID"

echo "--- Upload CDN assets"
upload_cdn_assets "target/$CDN_ASSETS_ARCHIVE"

cat << EOF | buildkite-agent annotate --style "info" --context cdn-assets
### CDN assets

Published to \`$GCS_SA_CDN_URL/$GIT_ABBREV_COMMIT\`
EOF
