#!/bin/bash

set -euo pipefail

# node scripts/build rebuilds the shared webpack bundles without the remote cache
export KBN_BOOTSTRAP_NO_PREBUILT=true

.buildkite/scripts/bootstrap.sh

source .buildkite/scripts/steps/artifacts/env.sh
source .buildkite/scripts/common/util.sh

GCS_SA_CDN_EMAIL="$(vault_get gcs-sa-cdn-prod email)"
GCS_SA_CDN_BUCKET="$(vault_get gcs-sa-cdn-prod bucket)"
GCS_SA_CDN_URL="$(vault_get gcs-sa-cdn-prod cdn)"
GCS_SA_CDN_AUDIENCE="$(vault_get gcs-sa-cdn-prod audience)"

GIT_ABBREV_COMMIT=${BUILDKITE_COMMIT:0:12}
if [[ "${BUILDKITE_PULL_REQUEST:-false}" == "false" ]]; then
  KIBANA_IMAGE_TAG="git-$GIT_ABBREV_COMMIT"
else
  KIBANA_IMAGE_TAG="pr-$BUILDKITE_PULL_REQUEST-$GIT_ABBREV_COMMIT"
fi

# CDN readiness file - uploaded at the very end of successful CDN asset validation
CDN_READINESS_FILE="$GIT_ABBREV_COMMIT/.ready"
CDN_READINESS_URL="$GCS_SA_CDN_URL/$CDN_READINESS_FILE"

check_cdn_assets_ready() {
  local url="$1"
  if curl --output /dev/null --silent --head --fail "$url"; then
    return 0
  else
    return 1
  fi
}

echo "--- Clean up cached images"
clean_cached_images

# node scripts/build always names images kibana-ci/<name>; PR pipelines push them to <name>-pr
BUILD_OUTPUT_IMAGE="docker.elastic.co/kibana-ci/kibana-serverless:$KIBANA_IMAGE_TAG"
KIBANA_PUSH_REPOSITORY="$(kibana_ci_image_repository kibana-serverless)"
export KIBANA_IMAGE="$KIBANA_PUSH_REPOSITORY:$KIBANA_IMAGE_TAG"

WORKPLACE_AI_BUILD_OUTPUT_IMAGE="docker.elastic.co/kibana-ci/kibana-serverless-workplaceai:$KIBANA_IMAGE_TAG"
KIBANA_WORKPLACE_AI_PUSH_REPOSITORY="$(kibana_ci_image_repository kibana-serverless-workplaceai)"
export KIBANA_WORKPLACE_AI_IMAGE="$KIBANA_WORKPLACE_AI_PUSH_REPOSITORY:$KIBANA_IMAGE_TAG"

OBSERVABILITY_BUILD_OUTPUT_IMAGE="docker.elastic.co/kibana-ci/kibana-serverless-observability:$KIBANA_IMAGE_TAG"
KIBANA_OBSERVABILITY_PUSH_REPOSITORY="$(kibana_ci_image_repository kibana-serverless-observability)"
export KIBANA_OBSERVABILITY_IMAGE="$KIBANA_OBSERVABILITY_PUSH_REPOSITORY:$KIBANA_IMAGE_TAG"

SEARCH_BUILD_OUTPUT_IMAGE="docker.elastic.co/kibana-ci/kibana-serverless-elasticsearch:$KIBANA_IMAGE_TAG"
KIBANA_SEARCH_PUSH_REPOSITORY="$(kibana_ci_image_repository kibana-serverless-elasticsearch)"
export KIBANA_SEARCH_IMAGE="$KIBANA_SEARCH_PUSH_REPOSITORY:$KIBANA_IMAGE_TAG"

SECURITY_BUILD_OUTPUT_IMAGE="docker.elastic.co/kibana-ci/kibana-serverless-security:$KIBANA_IMAGE_TAG"
KIBANA_SECURITY_PUSH_REPOSITORY="$(kibana_ci_image_repository kibana-serverless-security)"
export KIBANA_SECURITY_IMAGE="$KIBANA_SECURITY_PUSH_REPOSITORY:$KIBANA_IMAGE_TAG"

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
if check_cdn_assets_ready "$CDN_READINESS_URL"; then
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
  retag_image_with_architecture "$WORKPLACE_AI_BUILD_OUTPUT_IMAGE" "$KIBANA_WORKPLACE_AI_IMAGE" "kibana-serverless-workplaceai-$BASE_VERSION-docker-image"
  retag_image_with_architecture "$OBSERVABILITY_BUILD_OUTPUT_IMAGE" "$KIBANA_OBSERVABILITY_IMAGE" "kibana-serverless-observability-$BASE_VERSION-docker-image"
  retag_image_with_architecture "$SEARCH_BUILD_OUTPUT_IMAGE" "$KIBANA_SEARCH_IMAGE" "kibana-serverless-elasticsearch-$BASE_VERSION-docker-image"
  retag_image_with_architecture "$SECURITY_BUILD_OUTPUT_IMAGE" "$KIBANA_SECURITY_IMAGE" "kibana-serverless-security-$BASE_VERSION-docker-image"

  echo "--- Push images"
  docker_with_retry push "$KIBANA_IMAGE-arm64"
  docker_with_retry push "$KIBANA_IMAGE-amd64"
  docker_with_retry push "$KIBANA_WORKPLACE_AI_IMAGE-arm64"
  docker_with_retry push "$KIBANA_WORKPLACE_AI_IMAGE-amd64"
  docker_with_retry push "$KIBANA_OBSERVABILITY_IMAGE-arm64"
  docker_with_retry push "$KIBANA_OBSERVABILITY_IMAGE-amd64"
  docker_with_retry push "$KIBANA_SEARCH_IMAGE-arm64"
  docker_with_retry push "$KIBANA_SEARCH_IMAGE-amd64"
  docker_with_retry push "$KIBANA_SECURITY_IMAGE-arm64"
  docker_with_retry push "$KIBANA_SECURITY_IMAGE-amd64"

  echo "--- Create and push manifests"
  create_and_push_manifest "$KIBANA_IMAGE"
  create_and_push_manifest "$KIBANA_WORKPLACE_AI_IMAGE"
  create_and_push_manifest "$KIBANA_OBSERVABILITY_IMAGE"
  create_and_push_manifest "$KIBANA_SEARCH_IMAGE"
  create_and_push_manifest "$KIBANA_SECURITY_IMAGE"

  # Update latest tags when building off main
  if [[ "$BUILDKITE_BRANCH" == "$KIBANA_BASE_BRANCH" ]] && [[ "${BUILDKITE_PULL_REQUEST:-false}" == "false" ]]; then
    docker buildx imagetools create -t "$KIBANA_PUSH_REPOSITORY:latest" "$KIBANA_IMAGE"
    docker buildx imagetools create -t "$KIBANA_WORKPLACE_AI_PUSH_REPOSITORY:latest" "$KIBANA_WORKPLACE_AI_IMAGE"
    docker buildx imagetools create -t "$KIBANA_OBSERVABILITY_PUSH_REPOSITORY:latest" "$KIBANA_OBSERVABILITY_IMAGE"
    docker buildx imagetools create -t "$KIBANA_SEARCH_PUSH_REPOSITORY:latest" "$KIBANA_SEARCH_IMAGE"
    docker buildx imagetools create -t "$KIBANA_SECURITY_PUSH_REPOSITORY:latest" "$KIBANA_SECURITY_IMAGE"
  fi

  echo "--- Build dependencies report"
  node scripts/licenses_csv_report "--csv=target/dependencies-$GIT_ABBREV_COMMIT.csv"

  echo "--- Upload archives"
  cd target
  buildkite-agent artifact upload "kibana-serverless*-$BASE_VERSION-linux-x86_64.tar.gz"
  buildkite-agent artifact upload "kibana-serverless*-$BASE_VERSION-linux-aarch64.tar.gz"
  buildkite-agent artifact upload "kibana-serverless*-$BASE_VERSION-docker-image-amd64.tar.gz"
  buildkite-agent artifact upload "kibana-serverless*-$BASE_VERSION-docker-image-arm64.tar.gz"
  buildkite-agent artifact upload "kibana-serverless-$BASE_VERSION-docker-build-context.tar.gz"
  buildkite-agent artifact upload "kibana-$BASE_VERSION-cdn-assets.tar.gz"
  buildkite-agent artifact upload "dependencies-$GIT_ABBREV_COMMIT.csv"

  echo "--- Upload CDN assets"
  CDN_CREDS_DIR="$(mktemp -d)"

  gcloud iam workload-identity-pools create-cred-config \
    "${GCS_SA_CDN_AUDIENCE#//iam.googleapis.com/}" \
    --service-account="$GCS_SA_CDN_EMAIL" \
    --credential-source-file="$CDN_CREDS_DIR/token.jwt" \
    --credential-source-type=text \
    --output-file="$CDN_CREDS_DIR/credentials.json"

  cdn_gcloud() {
    buildkite-agent oidc request-token --audience "$GCS_SA_CDN_AUDIENCE" > "$CDN_CREDS_DIR/token.jwt"
    CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE="$CDN_CREDS_DIR/credentials.json" gcloud "$@"
  }

  CDN_ASSETS_FOLDER="$(mktemp -d)"
  tar -xf "kibana-$BASE_VERSION-cdn-assets.tar.gz" -C "$CDN_ASSETS_FOLDER" --strip=1

  cdn_gcloud storage cp -r "$CDN_ASSETS_FOLDER/*" "gs://$GCS_SA_CDN_BUCKET/$GIT_ABBREV_COMMIT"

  echo "--- Validate CDN assets"
  node "$(git rev-parse --show-toplevel)/.buildkite/scripts/steps/artifacts/validate_cdn_assets.ts" \
    "$GCS_SA_CDN_URL" \
    "$CDN_ASSETS_FOLDER"

  echo "--- Upload CDN readiness file"
  # Upload readiness file to mark CDN assets as complete
  # This file is checked at the start to determine if a rebuild is needed
  echo "ready" | cdn_gcloud storage cp - "gs://$GCS_SA_CDN_BUCKET/$CDN_READINESS_FILE"
  echo "Readiness file uploaded to gs://$GCS_SA_CDN_BUCKET/$CDN_READINESS_FILE"

  rm -rf "$CDN_CREDS_DIR"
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
        DEVCTL_CREATE_DIRECT: true
        DEVCTL_VERSION: 0.7.1
EOF

else
  echo "Skipping update for untracked branch $BUILDKITE_BRANCH"
fi
