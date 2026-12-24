#!/usr/bin/env bash

set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <pnpm-script>" >&2
  exit 1
fi

script="$1"

source .buildkite/scripts/steps/functional/common.sh

if [[ "$script" == *serverless* ]]; then
  default_job="kibana-defend-workflows-serverless-cypress"
else
  default_job="kibana-defend-workflows-cypress"
fi

export JOB="${JOB:-$default_job}"
export KIBANA_INSTALL_DIR="${KIBANA_BUILD_LOCATION}"

source .buildkite/scripts/steps/functional/ensure_virtualbox.sh

echo "--- ${BUILDKITE_LABEL:-Defend Workflows Cypress Tests} (${script})"

cd x-pack/solutions/security/plugins/security_solution

set +e
BK_ANALYTICS_API_KEY="$(vault_get security-solution-ci defend-workflows-bk-api-key)"
export BK_ANALYTICS_API_KEY

pnpm "$script"
status=$?
pnpm junit:merge || :

upload_scout_cypress_events "${BUILDKITE_LABEL:-Cypress tests}"

exit "$status"
