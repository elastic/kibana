#!/usr/bin/env bash
#
# Helpers to publish the Kibana CDN assets archive to the CDN bucket (https://kibana.estccdn.com).
# Kibana serves static assets from `<server.cdn.url>/<build sha>/...`, so assets are uploaded
# under the 12-char abbreviated commit, and a `.ready` marker is written once they are validated.
#
# The CDN service account is only reachable from the Buildkite pipelines allowlisted in the
# Workload Identity provider (elastic/cloud-infra-terraform: workspaces/gcp-global-kibana-cdn-prod).
#
# Usage (after sourcing .buildkite/scripts/common/util.sh):
#   load_cdn_config     # read Vault early: the Vault token expires ~20 minutes into a job
#   cdn_assets_ready    # returns 0 when the `.ready` marker for this commit exists
#   upload_cdn_assets <path to kibana-<version>-cdn-assets.tar.gz>

load_cdn_config() {
  GCS_SA_CDN_EMAIL="$(vault_get gcs-sa-cdn-prod email)"
  GCS_SA_CDN_BUCKET="$(vault_get gcs-sa-cdn-prod bucket)"
  GCS_SA_CDN_URL="$(vault_get gcs-sa-cdn-prod cdn)"
  GCS_SA_CDN_AUDIENCE="$(vault_get gcs-sa-cdn-prod audience)"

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

  cdn_gcloud storage cp -r "$cdn_assets_folder/*" "gs://$GCS_SA_CDN_BUCKET/$GIT_ABBREV_COMMIT"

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
