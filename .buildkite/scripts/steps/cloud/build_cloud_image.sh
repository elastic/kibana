#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh
source .buildkite/scripts/steps/artifacts/cdn_assets.sh

.buildkite/scripts/bootstrap.sh

export KBN_NP_PLUGINS_BUILT=true

load_cdn_config

VERSION="$(jq -r '.version' package.json)-SNAPSHOT"
BUILD_OUTPUT_IMAGE="docker.elastic.co/kibana-ci/kibana-cloud:$VERSION-$GIT_COMMIT"
KIBANA_CLOUD_IMAGE="$(kibana_ci_image_repository kibana-cloud):$VERSION-$GIT_COMMIT"

echo "--- Build Cloud Distribution"

set +e
DISTRIBUTION_EXISTS=$(docker manifest inspect $KIBANA_CLOUD_IMAGE &> /dev/null; echo $?)
set -e

# ECH deployments may serve static assets from the CDN (server.cdn.url), so the image is only reusable with its CDN assets
if [ $DISTRIBUTION_EXISTS -eq 0 ] && cdn_assets_ready; then
  echo "Distribution and CDN assets already exist, skipping build"
else
  node scripts/build \
    --cloud \
    --skip-docker-contexts \
    --skip-docker-image-archive \
    --tar-zstd \
    --docker-tag-qualifier="$GIT_COMMIT"
  set_image_cdn_url "$BUILD_OUTPUT_IMAGE"
  retag_and_push_image "$BUILD_OUTPUT_IMAGE" "$KIBANA_CLOUD_IMAGE"

  echo "--- Upload CDN assets"
  upload_cdn_assets "target/kibana-$VERSION-cdn-assets.tar.gz"
fi

cat <<EOF | buildkite-agent annotate --style "info" --context kibana-cloud-image

  Kibana cloud image: \`$KIBANA_CLOUD_IMAGE\`
EOF
