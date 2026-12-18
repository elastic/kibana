#!/bin/bash

set -euo pipefail

source "$(dirname "$0")/../../common/util.sh"
export JOB=${BUILDKITE_PARALLEL_JOB:-0}

# a jest failure will result in the script returning an exit code of 10
exitCode=0
configs=""

# Parallel execution tuning (can be overridden via env)
#   JEST_MAX_PARALLEL: number of concurrent Jest config processes
#   JEST_MAX_OLD_SPACE_MB: per-process max old space size (MB)
# NOTE: the Jest steps set JEST_MAX_PARALLEL to match their agent size. Without it, defaults
# depend on TEST_TYPE — unit tests run 3 parallel processes with a lower heap limit, while
# integration tests run 1 process with more memory.
if [[ "$1" == 'jest.config.js' ]]; then
  TEST_TYPE="unit"
  JEST_MAX_PARALLEL="${JEST_MAX_PARALLEL:-3}"
  JEST_MAX_OLD_SPACE_MB="${JEST_MAX_OLD_SPACE_MB:-4096}"
else
  TEST_TYPE="integration"
  JEST_MAX_PARALLEL="${JEST_MAX_PARALLEL:-1}"
  JEST_MAX_OLD_SPACE_MB="${JEST_MAX_OLD_SPACE_MB:-6144}"
fi

export TEST_TYPE

if [ "$configs" == "" ]; then
  echo "--- downloading jest test run order"
  download_tmp_artifact jest_run_order.json . "$BUILDKITE_BUILD_ID"
  configs=$(jq -r 'getpath([env.TEST_TYPE]) | .groups[env.JOB | tonumber].names | .[]' jest_run_order.json)
fi

if [ "$configs" == "" ]; then
  echo "unable to determine configs to run"
  exit 1
fi

echo "+++ ⚠️ WARNING ⚠️"
echo "
  console.log(), console.warn(), and console.error() output in jest tests causes a massive amount
  of noise on CI without any perceivable benefit, so they have been disabled. If you want to log
  output in your test temporarily, you can modify 'src/platform/packages/shared/kbn-jest/src/setup/disable_console_logs.js'
"

# Execute all configs through the combined jest_all runner.
# The new runner will handle iterating through configs and reporting.

# Flatten configs (newline separated) into comma-separated list for flag usage.
CONFIGS_CSV=$(echo "$configs" | tr '\n' ',' | sed 's/,$//')

echo "--- Running combined jest_all for configs ($TEST_TYPE)"
echo "$configs"
echo "JEST_MAX_PARALLEL is set to: $JEST_MAX_PARALLEL"

node_opts="--max-old-space-size=${JEST_MAX_OLD_SPACE_MB} --trace-warnings"
# Integration tests run Kibana both in Jest and in child processes that bypass bin/kibana.
if [[ "$TEST_TYPE" == 'integration' ]]; then
  node_opts="$node_opts --disable-proto=delete"
fi
if should_enable_fips; then
  node_opts="$node_opts --enable-fips --openssl-config=$HOME/nodejs.cnf"
fi

full_command="NODE_OPTIONS=\"$node_opts\" node ./scripts/jest_all --configs=\"$CONFIGS_CSV\" --coverage=false --passWithNoTests --maxParallel=\"$JEST_MAX_PARALLEL\""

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
