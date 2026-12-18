#!/usr/bin/env bash

set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <pnpm-script>" >&2
  exit 1
fi

script="$1"

source .buildkite/scripts/steps/functional/common.sh

export JOB="${JOB:-kibana-security-solution-chrome}"
export KIBANA_INSTALL_DIR="${KIBANA_BUILD_LOCATION}"

echo "--- ${BUILDKITE_LABEL:-Security Solution Cypress Tests} (${script})"

cd x-pack/solutions/security/test/security_solution_cypress

set +e
if [[ "${SKIP_BK_ANALYTICS:-}" != "true" ]]; then
  BK_ANALYTICS_API_KEY="$(vault_get security-solution-ci sec-sol-cypress-bk-api-key)"
  export BK_ANALYTICS_API_KEY
fi

pnpm "$script"
status=$?
pnpm junit:merge || :

upload_scout_cypress_events "${BUILDKITE_LABEL:-Cypress tests}"

exit "$status"
