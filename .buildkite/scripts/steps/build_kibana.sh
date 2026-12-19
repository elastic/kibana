#!/usr/bin/env bash

set -euo pipefail

if [[ "${GCS_ASYNC_BUILD_REPLICATION:-}" == "true" ]]; then
  trap 'buildkite-agent meta-data set build-artifact-region failed || true' EXIT
fi

.buildkite/scripts/bootstrap.sh

.buildkite/scripts/build_kibana.sh
.buildkite/scripts/post_build_kibana.sh
trap - EXIT
