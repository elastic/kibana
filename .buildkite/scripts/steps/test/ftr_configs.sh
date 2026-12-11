#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/steps/functional/common.sh
source .buildkite/scripts/steps/test/ftr_smart_retry.sh

trap scout_await_event_uploads EXIT

BUILDKITE_PARALLEL_JOB=${BUILDKITE_PARALLEL_JOB:-}
FTR_CONFIG_GROUP_KEY=${FTR_CONFIG_GROUP_KEY:-}
if [ "$FTR_CONFIG_GROUP_KEY" == "" ] && [ "$BUILDKITE_PARALLEL_JOB" == "" ]; then
  echo "Missing FTR_CONFIG_GROUP_KEY env var"
  exit 1
fi

BAIL_ARG="--bail"
if [[ "${FTR_SMART_RETRY_ENABLED:-}" =~ ^(1|true)$ ]]; then
  BAIL_ARG=""
fi

RETRY_ARG=""
if [[ -z "${KIBANA_FLAKY_TEST_RUNNER_CONFIG:-}" && "${FTR_AUTO_RETRY_COUNT:-}" =~ ^[1-9][0-9]*$ ]]; then
  RETRY_ARG="--retry $FTR_AUTO_RETRY_COUNT"
  BAIL_ARG=""
fi

EXTRA_ARGS=${FTR_EXTRA_ARGS:-}
test -z "$EXTRA_ARGS" || buildkite-agent meta-data set "ftr-extra-args" "$EXTRA_ARGS"

export JOB="$FTR_CONFIG_GROUP_KEY"

FAILED_CONFIGS_KEY="${BUILDKITE_STEP_ID}${FTR_CONFIG_GROUP_KEY}"

# a FTR failure will result in the script returning an exit code of 10
exitCode=0

configs="${FTR_CONFIG:-}"

# The first retry should only run the configs that failed in the previous attempt
# Any subsequent retries, which would generally only happen by someone clicking the button in the UI, will run everything
if [[ ! "$configs" && "${BUILDKITE_RETRY_COUNT:-0}" == "1" ]]; then
  configs=$(buildkite-agent meta-data get "$FAILED_CONFIGS_KEY" --default '')
  if [[ "$configs" ]]; then
    echo "--- Retrying only failed configs"
    echo "$configs"
  fi
fi

if [ "$configs" == "" ] && [ "$FTR_CONFIG_GROUP_KEY" != "" ]; then
  echo "--- downloading ftr test run order"
  download_tmp_artifact ftr_run_order.json . "$BUILDKITE_BUILD_ID"
  configs=$(jq -r '.[env.FTR_CONFIG_GROUP_KEY].names[]' ftr_run_order.json)
fi

if [ "$configs" == "" ]; then
  echo "unable to determine configs to run"
  exit 1
fi

failedConfigs=""
results=()

# Configs this build already passed (e.g. in an earlier attempt of this job), read with one meta-data
# call instead of one per config. Flaky test runs always run every config.
executedConfigKeys=""
if [[ -z "${KIBANA_FLAKY_TEST_RUNNER_CONFIG:-}" ]]; then
  executedConfigKeys=$(buildkite-agent meta-data keys --log-level error) || true
fi

while read -r config; do
  if [[ ! "$config" ]]; then
    continue;
  fi

  FULL_COMMAND="node scripts/functional_tests $BAIL_ARG $RETRY_ARG --config $config $EXTRA_ARGS"

  # see if this config has already been executed successfully
  # Buildkite metadata keys must be shorter than 255 bytes, even for deeply nested config paths.
  CONFIG_EXECUTION_KEY="ftr_config_$(printf '%s' "$config" | sha256sum | cut -d' ' -f1)_executed"

  if grep -Fxq -- "$CONFIG_EXECUTION_KEY" <<< "$executedConfigKeys"; then
    echo "--- [ already-tested ] $FULL_COMMAND"
    continue
  else
    echo "--- $ $FULL_COMMAND"
  fi

  start=$(date +%s)

  if [[ "${USE_CHROME_BETA:-}" =~ ^(1|true)$ ]]; then
    echo "USE_CHROME_BETA was set - using google-chrome-beta"
    export TEST_BROWSER_BINARY_PATH="$(which google-chrome-beta)"

    # Download the chromedriver that matches the google-chrome-beta installed on the
    # agent. The live Beta channel can be a major version ahead of the agent image, and
    # a chromedriver from another major version refuses to start a session.
    CHROME_BETA_BUILD=$("$TEST_BROWSER_BINARY_PATH" --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -n 1)
    CHROMEDRIVER_VERSION=$(curl https://googlechromelabs.github.io/chrome-for-testing/latest-patch-versions-per-build.json -s | jq -r --arg build "$CHROME_BETA_BUILD" '.builds[$build].version // empty')

    if [[ -z "$CHROMEDRIVER_VERSION" ]]; then
      echo "No chromedriver published for Chrome Beta build $CHROME_BETA_BUILD, falling back to the Beta channel"
      CHROMEDRIVER_VERSION=$(curl https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions.json -s | jq -r '.channels.Beta.version')
    fi

    export CHROMEDRIVER_VERSION
    export DETECT_CHROMEDRIVER_VERSION=false
    node node_modules/chromedriver/install.js --chromedriver-force-download

    # set annotation on the build
    buildkite-agent annotate --style info --context chrome-beta """
  ⚠️This build uses Google Chrome Beta
  Path: ${TEST_BROWSER_BINARY_PATH}
  Version: $($TEST_BROWSER_BINARY_PATH --version)
  Chromedriver version: ${CHROMEDRIVER_VERSION} / $(node node_modules/chromedriver/bin/chromedriver --version)
  """
  fi

  # prevent non-zero exit code from breaking the loop
  set +e;
  node ./scripts/functional_tests \
    --kibana-install-dir "$KIBANA_BUILD_LOCATION" \
    --config="$config" \
    $BAIL_ARG \
    $RETRY_ARG \
    "$EXTRA_ARGS"
  lastCode=$?
  set -e;

  # Scout reporter
  if [[ "${SCOUT_REPORTER_ENABLED:-}" =~ ^(1|true)$ ]]; then
    # Upload events after running each config
    echo "Upload Scout reporter events to AppEx QA's team cluster for config $config"
    scout_upload_events_in_background .scout/reports
  else
    echo "SCOUT_REPORTER_ENABLED=$SCOUT_REPORTER_ENABLED, skipping event upload."
  fi

  timeSec=$(($(date +%s)-start))
  if [[ $timeSec -gt 60 ]]; then
    min=$((timeSec/60))
    sec=$((timeSec-(min*60)))
    duration="${min}m ${sec}s"
  else
    duration="${timeSec}s"
  fi

  results+=("- $config
    duration: ${duration}
    result: ${lastCode}")

  if [ $lastCode -eq 0 ]; then
    # Test was successful, so mark it as executed (in the background, so the next config doesn't wait)
    buildkite-agent meta-data set "$CONFIG_EXECUTION_KEY" "true" &
  else
    exitCode=10
    echo "FTR exited with code $lastCode"
    echo "^^^ +++"

    if [[ "$failedConfigs" ]]; then
      failedConfigs="${failedConfigs}"$'\n'"$config"
    else
      failedConfigs="$config"
    fi
  fi
done <<< "$configs"

# Let the background meta-data writes finish
wait

if [[ "$failedConfigs" ]]; then
  buildkite-agent meta-data set "$FAILED_CONFIGS_KEY" "$failedConfigs"
fi

if smart_retry_applicable; then
  retryCount=${BUILDKITE_RETRY_COUNT:-0}

  if [[ "$retryCount" == "0" ]]; then
    store_failing_tests
  fi

  if [[ "$retryCount" == "1" ]]; then
    apply_smart_retry
  fi
fi

echo "--- FTR configs complete"
printf "%s\n" "${results[@]}"
echo ""

exit $exitCode
