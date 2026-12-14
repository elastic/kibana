#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

export JOB=${BUILDKITE_PARALLEL_JOB:-0}
configs="${1:-}"
exitCode=0

VITEST_MAX_PARALLEL="${VITEST_MAX_PARALLEL:-6}"
VITEST_MAX_OLD_SPACE_MB="${VITEST_MAX_OLD_SPACE_MB:-4096}"

if [ "$configs" == "" ]; then
  echo "--- downloading vitest test run order"
  download_tmp_artifact vitest_run_order.json . "$BUILDKITE_BUILD_ID"
  configs=$(jq -r '.unit.groups[env.JOB | tonumber].names | .[]' vitest_run_order.json)
fi

if [ "$configs" == "" ]; then
  echo "unable to determine vitest configs to run"
  exit 1
fi

CONFIGS_CSV=$(echo "$configs" | tr '\n' ',' | sed 's/,$//')

echo "--- Running combined vitest_all for configs"
echo "$configs"
echo "VITEST_MAX_PARALLEL is set to: $VITEST_MAX_PARALLEL"

node_opts="--max-old-space-size=${VITEST_MAX_OLD_SPACE_MB} --trace-warnings"
if should_enable_fips; then
  node_opts="$node_opts --enable-fips --openssl-config=$HOME/nodejs.cnf"
fi

full_command="NODE_OPTIONS=\"$node_opts\" node ./scripts/vitest_all --configs=\"$CONFIGS_CSV\" --passWithNoTests --maxParallel=\"$VITEST_MAX_PARALLEL\""

echo "Actual full command is:"
echo "$full_command"
echo ""

set +e
eval "$full_command"
code=$?
set -e

if [ $code -ne 0 ]; then
  exitCode=10
fi

# Scout reporter
source .buildkite/scripts/steps/test/scout/upload_report_events.sh

exit $exitCode
