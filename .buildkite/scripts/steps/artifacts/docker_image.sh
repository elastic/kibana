#!/bin/bash

set -euo pipefail

.buildkite/scripts/bootstrap.sh

source .buildkite/scripts/steps/artifacts/env.sh
source .buildkite/scripts/common/util.sh
source .buildkite/scripts/steps/artifacts/cdn_assets.sh

load_cdn_config

if [[ "${BUILDKITE_PULL_REQUEST:-false}" == "false" ]]; then
  KIBANA_IMAGE_TAG="git-$GIT_ABBREV_COMMIT"
else
  KIBANA_IMAGE_TAG="pr-$BUILDKITE_PULL_REQUEST-$GIT_ABBREV_COMMIT"
fi

echo "--- Clean up cached images"
clean_cached_images

# node scripts/build always names the image kibana-ci/kibana-serverless, PR pipelines push it to kibana-serverless-pr
BUILD_OUTPUT_IMAGE="docker.elastic.co/kibana-ci/kibana-serverless:$KIBANA_IMAGE_TAG"
KIBANA_PUSH_REPOSITORY="$(kibana_ci_image_repository kibana-serverless)"
export KIBANA_IMAGE="$KIBANA_PUSH_REPOSITORY:$KIBANA_IMAGE_TAG"

retag_image_with_architecture() {
  local build_output_image="$1"
  local target_image="$2"
  local artifact="$3"

  docker rmi "$build_output_image" || true
  docker load < "target/${artifact}-amd64.tar.gz"
  docker tag "$build_output_image" "$target_image-amd64"

  docker rmi "$build_output_image" || true
  docker load < "target/${artifact}-arm64.tar.gz"
  docker tag "$build_output_image" "$target_image-arm64"
}

create_and_push_manifest() {
  local image="$1"
  docker manifest create \
    "$image" \
    --amend "$image-arm64" \
    --amend "$image-amd64"
  docker manifest push "$image"
}

set_image_cdn_url() {
  local image="$1"
  # Release images keep the CDN URL their deployment provides; kibana-docker applies the override
  if [[ "$(docker_registry_tier)" == "publish" ]]; then
    echo "Release image, keeping the deployment's CDN URL"
  else
    # docker create/commit runs nothing in the image, so it works for images of any architecture
    local container_id
    container_id="$(docker create "$image")"
    docker commit --change "ENV KBN_CDN_URL_OVERRIDE=$GCS_SA_CDN_URL" "$container_id" "$image"
    docker rm "$container_id"
    echo "Image $image loads static assets from $GCS_SA_CDN_URL"
  fi
}

echo "--- Verify manifest and CDN assets do not already exist"
echo "Checking manifest for $KIBANA_IMAGE"
MANIFEST_EXISTS=false
CDN_ASSETS_READY=false
SKIP_BUILD=false

if docker manifest inspect "$KIBANA_IMAGE" &> /dev/null; then
  MANIFEST_EXISTS=true
  echo "Manifest exists: $KIBANA_IMAGE"
fi

echo "Checking CDN readiness at $CDN_READINESS_URL"
if cdn_assets_ready; then
  CDN_ASSETS_READY=true
  echo "CDN assets ready: $CDN_READINESS_URL"
fi

if [[ "$MANIFEST_EXISTS" == "true" ]]; then
  # If a staging build manifest already exists, there's a workflow error and the root cause should be investigated.
  if [[ "${BUILDKITE_PULL_REQUEST:-false}" == "false" ]]; then
    echo "Manifest already exists, exiting"
    exit 1
  elif [[ "$CDN_ASSETS_READY" == "true" ]]; then
    echo "Manifest and CDN assets already exist, skipping build. Look up previous build for artifacts."
    SKIP_BUILD=true
  else
    echo "Manifest exists but CDN assets are not ready (readiness file missing), rebuilding..."
  fi
fi

if [[ "$SKIP_BUILD" == "false" ]]; then
  echo "--- Build Kibana"
  node scripts/build \
    --debug \
    --release \
    --serverless \
    --docker-cross-compile \
    --docker-namespace="kibana-ci" \
    --docker-tag="$KIBANA_IMAGE_TAG"

  echo "--- Tag images"
  retag_image_with_architecture "$BUILD_OUTPUT_IMAGE" "$KIBANA_IMAGE" "kibana-serverless-$BASE_VERSION-docker-image"
  set_image_cdn_url "$KIBANA_IMAGE-amd64"
  set_image_cdn_url "$KIBANA_IMAGE-arm64"

  echo "--- Push images"
  docker_with_retry push "$KIBANA_IMAGE-arm64"
  docker_with_retry push "$KIBANA_IMAGE-amd64"

  echo "--- Create and push manifests"
  create_and_push_manifest "$KIBANA_IMAGE"

  # Update latest tags when building off main
  if [[ "$BUILDKITE_BRANCH" == "$KIBANA_BASE_BRANCH" ]] && [[ "${BUILDKITE_PULL_REQUEST:-false}" == "false" ]]; then
    docker buildx imagetools create -t "$KIBANA_PUSH_REPOSITORY:latest" "$KIBANA_IMAGE"
  fi

  echo "--- Build dependencies report"
  node scripts/licenses_csv_report "--csv=target/dependencies-$GIT_ABBREV_COMMIT.csv"

  echo "--- Upload archives"
  cd target
  buildkite-agent artifact upload "kibana-serverless-$BASE_VERSION-linux-x86_64.tar.gz"
  buildkite-agent artifact upload "kibana-serverless-$BASE_VERSION-linux-aarch64.tar.gz"
  buildkite-agent artifact upload "kibana-serverless-$BASE_VERSION-docker-image-amd64.tar.gz"
  buildkite-agent artifact upload "kibana-serverless-$BASE_VERSION-docker-image-arm64.tar.gz"
  buildkite-agent artifact upload "kibana-serverless-$BASE_VERSION-docker-build-context.tar.gz"
  buildkite-agent artifact upload "kibana-$BASE_VERSION-cdn-assets.tar.gz"
  buildkite-agent artifact upload "dependencies-$GIT_ABBREV_COMMIT.csv"

  echo "--- Upload CDN assets"
  upload_cdn_assets "kibana-$BASE_VERSION-cdn-assets.tar.gz"
fi

cat << EOF | buildkite-agent annotate --style "info" --context image
  ### Serverless Images

  Manifest: \`$KIBANA_IMAGE\`

  AMD64: \`$KIBANA_IMAGE-amd64\`

  ARM64: \`$KIBANA_IMAGE-arm64\`
EOF

if [[ "${BUILDKITE_PULL_REQUEST:-false}" != "false" ]]; then
  buildkite-agent meta-data set pr_comment:build_serverless:head "* Kibana Serverless Image: \`$KIBANA_IMAGE\`"
  buildkite-agent meta-data set pr_comment:early_comment_job_id "$BUILDKITE_JOB_ID"
fi

# Publish the workflow step-schema artifact to the rolling serverless CDN path
# on every main-branch image promotion. This runs before the image-tag-update
# trigger so that a Vault or GCS failure does not block the trigger upload.
if [[ "$BUILDKITE_BRANCH" == "$KIBANA_BASE_BRANCH" ]] && [[ "${BUILDKITE_PULL_REQUEST:-false}" == "false" ]]; then
  echo "--- Publish workflow step schema to CDN"
  if [[ "${DRY_RUN:-false}" == "true" ]]; then
    echo "DRY_RUN enabled — skipping workflow step schema CDN publish"
  elif ! (cd "$(git rev-parse --show-toplevel)" && .buildkite/scripts/steps/workflow_step_schema/publish_schema.sh serverless); then
    echo "^^^ Workflow step schema CDN publish failed; continuing so the image-tag-update trigger is not blocked."
    buildkite-agent annotate \
      "**Workflow step schema CDN publish (serverless) failed.** The schema at https://workflows.elastic.co/schema/v1/serverless may be stale. Check the job log for details." \
      --style warning --context workflow-schema-cdn
  fi
fi

# This part is related with updating the configuration of kibana-controller,
# so that new stack instances contain the latest and greatest image of kibana,
# and the respective stack components of course.
echo "--- Trigger image tag update"
if [[ "$BUILDKITE_BRANCH" == "$KIBANA_BASE_BRANCH" ]] && [[ "${BUILDKITE_PULL_REQUEST:-false}" == "false" ]]; then
  cat << EOF | buildkite-agent pipeline upload
steps:
  - label: "Trigger cve-slo-status pipeline for $KIBANA_IMAGE"
    trigger: cve-slo-status
    build:
      env:
        CONTAINER: "$KIBANA_IMAGE"
    soft_fail: true
  - label: ":serverless::argo: Run synthetics tests and update kibana image tag to ${GIT_ABBREV_COMMIT} for kibana-controller"
    branches: main
    trigger: gpctl-promote-after-serverless-devenv-synthetics
    build:
      env:
        SERVICE_COMMIT_HASH: "$GIT_ABBREV_COMMIT"
        SERVICE: kibana
        REMOTE_SERVICE_CONFIG: https://raw.githubusercontent.com/elastic/serverless-gitops/main/gen/gpctl/kibana/dev.yaml
        GPCTL_PROMOTE_DRY_RUN: ${DRY_RUN:-false}
        CHANGE_WINDOW_OVERRIDE: true
EOF

else
  echo "Skipping update for untracked branch $BUILDKITE_BRANCH"
fi
