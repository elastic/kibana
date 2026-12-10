#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT

echo "--- Download kibana-default.tar.zst"
download_tmp_artifact kibana-default.tar.zst "$tmp_dir" "$BUILDKITE_BUILD_ID"

echo "--- Replicate kibana-default.tar.zst to regional GCS buckets"
upload_tmp_artifact "${tmp_dir}/kibana-default.tar.zst" kibana-default.tar.zst "$BUILDKITE_BUILD_ID"
