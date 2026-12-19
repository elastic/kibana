#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

# Free disk space in the background — the build takes minutes, so cleanup
# finishes well before archive/copy steps that might need the space.
# stdout/stderr is discarded to avoid interleaving `docker rmi` chatter with
# the Kibana build output; clean_cached_images internally tolerates failures.
echo "--- Clean up cached images to free up space (running in background)"
clean_cached_images >/dev/null 2>&1 &
cleanup_pid=$!

# Pre-warm the GCS artifact service account token while Kibana builds so
# post_build_kibana.sh can reuse it immediately when uploading kibana-default.tar.zst.
gcs_auth_pid=""
if [[ -x "${SCRIPTS_COMMON_DIR}/activate_service_account.sh" ]]; then
  "${SCRIPTS_COMMON_DIR}/activate_service_account.sh" "kibana-ci-artifacts-${GCS_CI_ARTIFACT_REGIONS[0]}" >/dev/null 2>&1 &
  gcs_auth_pid=$!
fi

export KBN_NP_PLUGINS_BUILT=true

echo "--- Build Kibana Distribution"

BUILD_ARGS=("--with-test-plugins" "--with-example-plugins" "--no-debug" "--tar-zstd")
is_pr_with_label "ci:build-all-platforms" && BUILD_ARGS+=("--all-platforms")
is_pr_with_label "ci:build-docker-cross-compile" && BUILD_ARGS+=("--docker-cross-compile")
is_pr_with_label "ci:build-os-packages" || BUILD_ARGS+=("--skip-os-packages")
is_pr_with_label "ci:build-docker-contexts" || BUILD_ARGS+=("--skip-docker-contexts")
is_pr_with_label "ci:build-cdn-assets" || BUILD_ARGS+=("--skip-cdn-assets")

# Succeeds when the PR changes how the OpenSSL FIPS provider is built, or when that can't be determined.
fips_provider_changed() {
  local status=0
  [[ "${GITHUB_PR_MERGE_BASE:-}" ]] || return 0
  git diff --quiet "$GITHUB_PR_MERGE_BASE" HEAD -- src/dev/build/tasks/fips src/dev/build/lib/fips_config.ts || status=$?
  # 1 = changed; anything higher is a git error, so build the provider to be safe
  [[ "$status" != 0 ]]
}

# Compiling the FIPS provider takes about a minute, and it's only used when Kibana runs with
# --enable-fips. PR builds skip it unless they build packages, change how it's built, or ask for it.
if is_pr && ! is_pr_with_label "ci:build-fips-provider" && ! is_pr_with_label "ci:build-os-packages" &&
  ! is_pr_with_label "ci:build-all-platforms" && ! fips_provider_changed; then
  BUILD_ARGS+=("--skip-fips-provider")
fi

if [[ "${BUILDKITE_PIPELINE_SLUG:-}" == "kibana-pointer-compression" ]]; then
  BUILD_ARGS+=("--force-node-pointer-compression")
fi

echo "> node scripts/build" "${BUILD_ARGS[@]}"
node scripts/build "${BUILD_ARGS[@]}"

# Ensure background cleanup and GCS auth pre-warm finish before archiving/uploading
wait $cleanup_pid || true
if [[ -n "$gcs_auth_pid" ]]; then
  wait "$gcs_auth_pid" || true
fi

echo "--- Archive Kibana Distribution"
version="$(jq -r '.version' package.json)"
linuxBuildDir="$KIBANA_DIR/build/default/kibana-$version-SNAPSHOT-linux-x86_64"
if [[ -d "$linuxBuildDir" ]]; then
  rm -rf "$KIBANA_BUILD_LOCATION"
  mv "$linuxBuildDir" "$KIBANA_BUILD_LOCATION"
else
  linuxBuild="$KIBANA_DIR/target/kibana-$version-SNAPSHOT-linux-x86_64.tar.zst"
  mkdir -p "$KIBANA_BUILD_LOCATION"
  tar -xf "$linuxBuild" -I zstd -C "$KIBANA_BUILD_LOCATION" --strip=1
fi
