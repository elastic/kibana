#!/usr/bin/env bash
#
# Helpers to publish the Kibana CDN assets archive to the CDN bucket of the pipeline's trust tier.
# Kibana serves static assets from `<server.cdn.url>/<build sha>/...`, so assets are uploaded
# under the 12-char abbreviated commit, and a `.ready` marker is written once they are validated.
#
# Each CDN service account is only reachable from the Buildkite pipelines allowlisted in its
# Workload Identity provider (elastic/cloud-infra-terraform: workspaces/gcp-global-kibana-cdn-{prod,qa}).
#
# Usage (after sourcing .buildkite/scripts/common/util.sh):
#   load_cdn_config     # read Vault early: the Vault token expires ~20 minutes into a job
#   cdn_assets_ready    # returns 0 when the `.ready` marker for this commit exists
#   upload_cdn_assets <path to kibana-<version>-cdn-assets.tar.gz>
#   set_image_cdn_url <local image>   # serverless PR images only: point Kibana at the PR CDN
#                                     # (ECH skips kibana-docker; cloud/deploy.sh sets it in user settings)

load_cdn_config() {
  # Only publish pipelines may write to the production CDN; PR pipelines get their own bucket and CDN
  local cdn_vault_path="kv/ci-shared/kibana/pr/cdn"
  if [[ "$(docker_registry_tier)" == "publish" ]]; then
    cdn_vault_path="kv/ci-shared/kibana/publish/cdn"
  fi
  GCS_SA_CDN_EMAIL="$(retry 5 5 vault kv get -field=email "$cdn_vault_path")"
  GCS_SA_CDN_BUCKET="$(retry 5 5 vault kv get -field=bucket "$cdn_vault_path")"
  GCS_SA_CDN_URL="$(retry 5 5 vault kv get -field=cdn "$cdn_vault_path")"
  GCS_SA_CDN_AUDIENCE="$(retry 5 5 vault kv get -field=audience "$cdn_vault_path")"

  # Must match the build sha embedded by `node scripts/build` (src/dev/build/lib/version_info.ts)
  GIT_ABBREV_COMMIT="$(git rev-parse HEAD | cut -c1-12)"
  CDN_READINESS_FILE="$GIT_ABBREV_COMMIT/.ready"
  CDN_READINESS_URL="$GCS_SA_CDN_URL/$CDN_READINESS_FILE"
}

cdn_assets_ready() {
  curl --output /dev/null --silent --head --fail "$CDN_READINESS_URL"
}

upload_cdn_assets() {
  local archive
  archive="$(realpath "$1")"

  local cdn_creds_dir
  cdn_creds_dir="$(mktemp -d)"

  gcloud iam workload-identity-pools create-cred-config \
    "${GCS_SA_CDN_AUDIENCE#//iam.googleapis.com/}" \
    --service-account="$GCS_SA_CDN_EMAIL" \
    --credential-source-file="$cdn_creds_dir/token.jwt" \
    --credential-source-type=text \
    --output-file="$cdn_creds_dir/credentials.json"

  cdn_gcloud() {
    buildkite-agent oidc request-token --audience "$GCS_SA_CDN_AUDIENCE" > "$cdn_creds_dir/token.jwt"
    CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE="$cdn_creds_dir/credentials.json" gcloud "$@"
  }

  local cdn_assets_folder
  cdn_assets_folder="$(mktemp -d)"
  tar -xf "$archive" -C "$cdn_assets_folder" --strip=1

  # Release writers are create-only; a retried upload must skip assets that already landed.
  # Copy into the bucket root: copying to an existing gs://<bucket>/<commit> would nest the folder.
  cdn_gcloud storage cp -r --no-clobber "$cdn_assets_folder/$GIT_ABBREV_COMMIT" "gs://$GCS_SA_CDN_BUCKET/"

  echo "--- Validate CDN assets"
  node "$(git rev-parse --show-toplevel)/.buildkite/scripts/steps/artifacts/validate_cdn_assets.ts" \
    "$GCS_SA_CDN_URL" \
    "$cdn_assets_folder"

  echo "--- Upload CDN readiness file"
  # Uploaded last, so its presence means every asset for this commit is available on the CDN
  echo "ready" | cdn_gcloud storage cp - "gs://$GCS_SA_CDN_BUCKET/$CDN_READINESS_FILE"
  echo "Readiness file uploaded to gs://$GCS_SA_CDN_BUCKET/$CDN_READINESS_FILE"

  rm -rf "$cdn_creds_dir" "$cdn_assets_folder"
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
