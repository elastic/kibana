#!/usr/bin/env bash

set -euo pipefail

script="${1:-cypress:run}"

source .buildkite/scripts/steps/functional/common.sh

if [[ "$script" == *serverless* ]]; then
  default_job="kibana-osquery-cypress-serverless"
else
  default_job="kibana-osquery-cypress"
fi

export JOB="${JOB:-$default_job}"
export KIBANA_INSTALL_DIR="${KIBANA_BUILD_LOCATION}"

echo "--- ${BUILDKITE_LABEL:-Osquery Cypress Tests} (${script})"

cd x-pack/platform/plugins/shared/osquery

set +e
pnpm "$script"
status=$?
pnpm junit:merge || :

upload_scout_cypress_events "${BUILDKITE_LABEL:-Cypress tests}"

exit "$status"
