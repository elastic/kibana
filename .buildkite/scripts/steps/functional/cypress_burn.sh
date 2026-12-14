#!/usr/bin/env bash

set -euo pipefail

if [[ $# -lt 2 ]]; then
  echo "Usage: $0 <package-dir> <pnpm-script>" >&2
  exit 1
fi

package_dir="$1"
script="$2"

source .buildkite/scripts/steps/functional/common.sh

export JOB="${JOB:-kibana-security-solution-chrome}"
export KIBANA_INSTALL_DIR="${KIBANA_BUILD_LOCATION}"

buildkite-agent meta-data set "${BUILDKITE_JOB_ID}_is_test_execution_step" 'false'

if [[ "${USE_VIRTUALBOX:-}" == "true" ]]; then
  source .buildkite/scripts/steps/functional/ensure_virtualbox.sh
fi

echo "--- ${BUILDKITE_LABEL:-Cypress Burn Tests} (${script})"

pnpm --dir "$package_dir" "$script"
