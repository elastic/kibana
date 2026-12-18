#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/steps/functional/common.sh

SCOUT_SERVER_LOG=""
PLAYWRIGHT_BIN="./node_modules/.bin/playwright"
PLAYWRIGHT_WATCHDOG=".buildkite/scripts/steps/test/scout/run_playwright_with_watchdog.ts"
HANG_DIAGNOSTICS_DIR=".scout/hang-diagnostics"
# Per-config run deadlines, see "Test run timeouts" in the kbn-scout README
PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS="${PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS:-1800}"
if [[ ! "$PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS" =~ ^[1-9][0-9]*$ ]]; then
  echo "PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS must be a positive integer, got '$PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS'" >&2
  exit 1
fi
CONFIG_RUN_TIMEOUT_SECONDS=$(( PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS + 600 ))

LOAD_IDS=()
LOAD_CONFIG_SETS=()
PASSED_INDICES=""
PASSED=()
FAILED=()
FAILED_COUNT_AT_SERVER_START=0
SKIPPED=()
RETRY_SPEC_FILES=()
TOTAL_FLAKY=0

# Fail early if any of the given environment variable names are unset or empty
check_required_env_vars() {
  local missing=()

  for var in "$@"; do
    if [[ -z "${!var:-}" ]]; then
      missing+=("$var")
    fi
  done

  if [[ ${#missing[@]} -gt 0 ]]; then
    echo "Missing required environment variables:"
    printf '  - %s\n' "${missing[@]}"
    exit 1
  fi
}

# Download the test lane loads artifact produced by uploadAllScoutTestLaneSteps()
download_test_lane_loads() {
  echo "--- Downloading test lane loads file"
  download_tmp_artifact "$SCOUT_TEST_LANE_LOADS_PATH" . "$BUILDKITE_BUILD_ID"
}

# Per-config, attempt-stamped artifact path for a config's failed-spec snapshot.
failed_specs_artifact_path() {
  local idx="$1" attempt="$2"
  local key="${BUILDKITE_STEP_KEY//[^a-zA-Z0-9_-]/_}"
  echo ".scout/failed-specs-${key}-${idx}-attempt-${attempt}.json"
}

# Per-config path for Playwright's JSON report; set via PLAYWRIGHT_JSON_OUTPUT_FILE so it resolves
# against this script's cwd rather than the config's directory.
json_report_path() {
  echo ".scout/test-results-${1}.json"
}

# Reads stats.flaky from a config's JSON report. Echoes 0 if the report is missing or malformed.
flaky_count() {
  local idx="$1" report
  report="$(json_report_path "$idx")"
  [[ -f "$report" ]] || { echo 0; return; }
  jq -r '.stats.flaky // 0' "$report" 2>/dev/null || echo 0
}

# True if a config's JSON report exists and records no unexpected test results or run-level errors
all_tests_passed() {
  local report
  report="$(json_report_path "$1")"
  [[ -f "$report" ]] && jq -e '.stats.unexpected == 0 and (.errors | length) == 0' "$report" > /dev/null 2>&1
}

# True if a config's JSON report records that Playwright stopped the run at its --global-timeout
report_hit_global_timeout() {
  local report
  report="$(json_report_path "$1")"
  [[ -f "$report" ]] && jq -e 'any(.errors[]?; (.message // "") | contains("Timed out waiting"))' "$report" > /dev/null 2>&1
}

# After a config fails, persist its failed spec files so the next attempt can re-run only those.
# Spec-file level (not per-test) so state-sharing blocks (e.g. describe.serial) re-run together.
snapshot_failed_specs() {
  local idx="$1"

  local report
  report="$(json_report_path "$idx")"
  if [[ ! -f "$report" ]]; then
    echo "No $report produced for index $idx; whole config will re-run on retry"
    return
  fi

  # `|| true`: a non-zero jq exit (e.g. truncated report after a crash) must not abort the lane.
  local failed_specs
  # Also retry specs with tests that never got a verdict: after a timeout Playwright reports them as
  # ok (skipped). Tests skipped on purpose have expectedStatus "skipped".
  failed_specs="$(jq -r '
    [.suites[]? | recurse(.suites[]?) | .specs[]?
      | select(
          .ok == false
          or any(.tests[]?; .expectedStatus != "skipped" and all(.results[]?; .status == "skipped"))
        )
      | .file] | unique[]?' "$report" 2>/dev/null)" || true

  if [[ -z "$failed_specs" ]]; then
    echo "No failed spec files parsed for index $idx; whole config will re-run on retry"
    return
  fi

  local artifact_path
  artifact_path="$(failed_specs_artifact_path "$idx" "${BUILDKITE_RETRY_COUNT:-0}")"
  printf '%s\n' "$failed_specs" > "$artifact_path"
  # Best-effort: on upload failure the retry just re-runs the whole config.
  buildkite-agent artifact upload "$artifact_path" || echo "Failed to upload failed-specs snapshot for index $idx"
}

# On retry, load the previous attempt's failed spec files into RETRY_SPEC_FILES. Returns non-zero
# on any miss (first attempt, agent lost before snapshot, download failure) so we re-run the whole config.
restore_failed_specs() {
  local idx="$1"
  RETRY_SPEC_FILES=()

  local retry_count="${BUILDKITE_RETRY_COUNT:-0}"
  [[ "$retry_count" -gt 0 ]] || return 1

  local artifact_path
  artifact_path="$(failed_specs_artifact_path "$idx" "$(( retry_count - 1 ))")"

  # --include-retried-jobs: the snapshot was uploaded by the now-superseded previous attempt, whose
  # artifacts buildkite-agent excludes by default.
  if ! download_artifact "$artifact_path" . --include-retried-jobs >/dev/null 2>&1; then
    return 1
  fi
  [[ -f "$artifact_path" ]] || return 1

  mapfile -t RETRY_SPEC_FILES < "$artifact_path"
  [[ ${#RETRY_SPEC_FILES[@]} -gt 0 ]]
}

# Read the comma-separated list of previously passed load indices from Buildkite metadata
load_passed_indices() {
  PASSED_INDICES=$(buildkite-agent meta-data get "$PASSED_LOAD_INDICES_META_KEY" --default "" 2>/dev/null)

  if [[ -n "$PASSED_INDICES" ]]; then
    echo "Resuming: indices already passed: $PASSED_INDICES"
  fi
}

# Check if a load index was already marked as passed
has_load_index_passed() {
  local idx="$1"
  [[ ",$PASSED_INDICES," == *",$idx,"* ]]
}

# Append a load index to the passed list and persist it to Buildkite metadata
mark_index_passed() {
  local idx="$1"

  if [[ -z "$PASSED_INDICES" ]]; then
    PASSED_INDICES="$idx"
  else
    PASSED_INDICES="${PASSED_INDICES},${idx}"
  fi

  buildkite-agent meta-data set "$PASSED_LOAD_INDICES_META_KEY" "$PASSED_INDICES"
}

# Extract the load IDs (Scout test config paths) assigned to this lane and the server config set of each load
read_load_ids() {
  mapfile -t LOAD_IDS < <(jq -r --arg key "$BUILDKITE_STEP_KEY" \
    '.[$key].loadGroups[]?.loadIDs[]?' "$SCOUT_TEST_LANE_LOADS_PATH")
  mapfile -t LOAD_CONFIG_SETS < <(jq -r --arg key "$BUILDKITE_STEP_KEY" \
    '.[$key].loadGroups[]? | .configSet as $configSet | .loadIDs[]? | $configSet' "$SCOUT_TEST_LANE_LOADS_PATH")

  if [[ ${#LOAD_IDS[@]} -eq 0 ]]; then
    echo "No test lane load IDs found for step key '$BUILDKITE_STEP_KEY'"
    exit 1
  fi

  echo "Found ${#LOAD_IDS[@]} test lane load(s) for step key '$BUILDKITE_STEP_KEY'"
}

# Uploads Scout test server logs as a Buildkite artifact
upload_test_server_log() {
  if [[ ! -f "$SCOUT_SERVER_LOG" ]]; then
    echo "No server log found at $SCOUT_SERVER_LOG, skipping upload"
    return
  fi

  echo "--- Uploading test server log"
  buildkite-agent artifact upload "$SCOUT_SERVER_LOG"
}

# Start the Scout test server in the background and wait for it to become ready
start_server() {
  local timeout_seconds="$1"
  FAILED_COUNT_AT_SERVER_START=${#FAILED[@]}
  mkdir -p "$(dirname "$SCOUT_SERVER_LOG")"

  echo "--- Starting test server (timeout: ${timeout_seconds}s)"

  node scripts/scout start-server \
    --location "$SCOUT_TEST_TARGET_LOCATION" \
    --arch "$SCOUT_TEST_TARGET_ARCH" \
    --domain "$SCOUT_TEST_TARGET_DOMAIN" \
    --serverConfigSet "$SCOUT_TEST_SERVER_CONFIG_SET" \
    --kibanaInstallDir "$KIBANA_BUILD_LOCATION" \
    > "$SCOUT_SERVER_LOG" 2>&1 &
  SCOUT_SERVER_PID=$!

  local ready_marker="Elasticsearch and Kibana are ready for functional testing"

  for _ in $(seq 1 "$timeout_seconds"); do
    if grep -q "$ready_marker" "$SCOUT_SERVER_LOG" 2>/dev/null; then
      echo "Test server is ready (PID: $SCOUT_SERVER_PID)"
      return
    fi
    if ! kill -0 "$SCOUT_SERVER_PID" 2>/dev/null; then
      echo "Test server exited unexpectedly. Last 50 lines of log:"
      tail -n 50 "$SCOUT_SERVER_LOG" 2>/dev/null || true
      wait "$SCOUT_SERVER_PID" || true
      upload_test_server_log
      exit 1
    fi
    sleep 1
  done

  echo "Timed out waiting for test server to be ready. Last 50 lines of log:"
  tail -n 50 "$SCOUT_SERVER_LOG" 2>/dev/null || true
  upload_test_server_log
  exit 1
}

# Stop the test server if it's still running and upload its log if any config failed against it
stop_server() {
  if [[ -z "${SCOUT_SERVER_PID:-}" ]]; then
    return
  fi

  if kill -0 "$SCOUT_SERVER_PID" 2>/dev/null; then
    echo "--- Stopping test server (PID: $SCOUT_SERVER_PID)"
    kill "$SCOUT_SERVER_PID" 2>/dev/null || true
    wait "$SCOUT_SERVER_PID" 2>/dev/null || true
  fi
  SCOUT_SERVER_PID=""

  if [[ ${#FAILED[@]} -gt $FAILED_COUNT_AT_SERVER_START ]]; then
    upload_test_server_log
  fi
}

# Run Playwright tests for a single config and categorize the result as passed or failed
run_scout_tests() {
  local idx="$1"
  local config_path="$2"

  # On retry, re-run only the previously-failed spec files (passed as positional path filters).
  local spec_filter_args=()
  if restore_failed_specs "$idx"; then
    echo "--- Retrying ${#RETRY_SPEC_FILES[@]} failed spec file(s): $config_path"
    printf '  %s\n' "${RETRY_SPEC_FILES[@]}"
    spec_filter_args=("${RETRY_SPEC_FILES[@]}")
  else
    echo "--- Running: $config_path"
  fi

  # TEMP, do not merge: stop the first attempt of the alertzero config early to see the timeout path
  # in CI. The automatic step retry then re-runs only the specs that did not finish.
  local global_timeout_seconds="$PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS"
  if [[ "${BUILDKITE_RETRY_COUNT:-0}" == "0" && "$config_path" == *scout_alertzero/api/* ]]; then
    global_timeout_seconds=300
  fi

  local pw_args=(
    test
    "${spec_filter_args[@]+"${spec_filter_args[@]}"}"
    "--config=$config_path"
    "--grep=$PLAYWRIGHT_GREP_TAG"
    "${PLAYWRIGHT_GREP_INVERT_ARGS[@]+"${PLAYWRIGHT_GREP_INVERT_ARGS[@]}"}"
    "--project=$PLAYWRIGHT_PROJECT"
    "--global-timeout=$(( global_timeout_seconds * 1000 ))"
  )

  local pw_env=(
    "SCOUT_TARGET_LOCATION=$SCOUT_TEST_TARGET_LOCATION"
    "SCOUT_TARGET_ARCH=$SCOUT_TEST_TARGET_ARCH"
    "SCOUT_TARGET_DOMAIN=$SCOUT_TEST_TARGET_DOMAIN"
    # The report flags let the watchdog get a Node diagnostic report out of a hung Playwright
    "NODE_OPTIONS=${NODE_OPTIONS:-} --require=@kbn/swc-register/install --report-on-signal --report-signal=SIGUSR2 --report-directory=$HANG_DIAGNOSTICS_DIR"
    # Pin the JSON report to a path we control (see json_report_path).
    "PLAYWRIGHT_JSON_OUTPUT_FILE=$(json_report_path "$idx")"
  )

  local start_time
  start_time=$(date +%s)

  # Node does not create the report directory itself
  mkdir -p "$HANG_DIAGNOSTICS_DIR"

  set +e
  timeout --kill-after=1m "${CONFIG_RUN_TIMEOUT_SECONDS}s" \
    node "$PLAYWRIGHT_WATCHDOG" "$(json_report_path "$idx")" env "${pw_env[@]}" "$PLAYWRIGHT_BIN" "${pw_args[@]}"
  local exit_code=$?
  set -e

  local timed_out=false
  if [[ $exit_code -eq 124 || $exit_code -eq 137 ]]; then
    timed_out=true
    buildkite-agent artifact upload "$HANG_DIAGNOSTICS_DIR/*" || echo "No hang diagnostics to upload"
    # The report is only written once the run is over, so Playwright hung on exit, not mid-run
    if all_tests_passed "$idx"; then
      echo "Playwright hung after finishing $config_path, all tests passed"
      exit_code=0
    fi
  elif [[ $exit_code -ne 0 ]] && report_hit_global_timeout "$idx"; then
    # Playwright exits 1, not 124, when it stops itself at the global timeout
    timed_out=true
  fi

  local elapsed=$(( $(date +%s) - start_time ))
  local duration
  if [[ $elapsed -ge 60 ]]; then
    duration="$(( elapsed / 60 ))m $(( elapsed % 60 ))s"
  else
    duration="${elapsed}s"
  fi

  case $exit_code in
    0)
      upload_report_events "$config_path"
      mark_index_passed "$idx"
      local flaky
      flaky="$(flaky_count "$idx")"
      if [[ "$flaky" -gt 0 ]]; then
        TOTAL_FLAKY=$(( TOTAL_FLAKY + flaky ))
        PASSED+=("$config_path ($duration, ⚠️ $flaky flaky)")
      else
        PASSED+=("$config_path ($duration)")
      fi
      ;;
    *)
      upload_report_events "$config_path"
      snapshot_failed_specs "$idx"
      FAILED+=("$config_path")
      if [[ "$timed_out" == true ]]; then
        echo "Timed out for $config_path"
      else
        echo "Exited with code $exit_code for $config_path"
      fi
      ;;
  esac
}

# Upload Scout reporter events in the background, preserving failure reports for annotations
upload_report_events() {
  local config_path="$1"

  if [[ ! "${SCOUT_REPORTER_ENABLED:-}" =~ ^(1|true|yes)$ ]]; then
    return
  fi

  if [[ ! -d ".scout/reports" ]] || [[ -z "$(ls -A .scout/reports 2>/dev/null)" ]]; then
    echo "No Scout reports found for $config_path"
    return
  fi

  echo "Uploading report events in the background: $config_path"

  local event_dirs=()
  for dir in .scout/reports/scout-playwright-*; do
    if [[ -d "$dir" ]] && [[ "$dir" != *"scout-playwright-test-failures-"* ]]; then
      event_dirs+=("$dir")
    fi
  done

  scout_upload_events_in_background "${event_dirs[@]}"
}

# Return the final status of a config path based on the run results
get_config_status() {
  local config="$1" s
  for s in "${SKIPPED[@]+"${SKIPPED[@]}"}"; do [[ "$s" == "$config" ]] && echo "skipped" && return; done
  for s in "${PASSED[@]+"${PASSED[@]}"}"; do
    if [[ "$s" == "$config"* ]]; then
      [[ "$s" == *"⚠️"* ]] && echo "passed (⚠️ Flaky)" || echo "passed"
      return
    fi
  done
  for s in "${FAILED[@]+"${FAILED[@]}"}"; do [[ "$s" == "$config" ]] && echo "failed" && return; done
  echo "unknown"
}

display_test_load_ids_in_order_of_execution() {
  local load_count=${#LOAD_IDS[@]}
  local idx_width=${#load_count}
  local idx_sep
  idx_sep=$(printf '%*s' "$idx_width" '' | tr ' ' '-')
  printf '  %*s  %-7s  %s\n' "$idx_width" "#" "Status" "Config"
  printf '  %*s  %-7s  %s\n' "$idx_width" "$idx_sep" "-------" "------"
  local i
  for i in "${!LOAD_IDS[@]}"; do
    local config="${LOAD_IDS[$i]}"
    local status
    status=$(get_config_status "$config")
    printf '  %*d  %-7s  %s\n' "$idx_width" "$((i+1))" "$status" "$config"
  done
}

# Print a summary of test results
print_summary() {
  echo "+++ Lane summary"
  echo "Test server configuration:"
  echo "  Arch: $SCOUT_TEST_TARGET_ARCH"
  echo "  Domain: $SCOUT_TEST_TARGET_DOMAIN"
  echo "  Server config set(s): $(jq -r --arg key "$BUILDKITE_STEP_KEY" '[.[$key].loadGroups[]?.configSet] | join(", ")' "$SCOUT_TEST_LANE_LOADS_PATH")"
  echo ""
  echo "Test count by status:"
  if [[ ${#PASSED[@]} -gt 0 ]]; then
    local passed_suffix=""
    [[ "$TOTAL_FLAKY" -gt 0 ]] && passed_suffix=" (⚠️ $TOTAL_FLAKY Flaky)"
    echo "✅  Passed: ${#PASSED[@]}${passed_suffix}"
  fi
  [[ ${#FAILED[@]}   -gt 0 ]] && echo "❌  Failed: ${#FAILED[@]}"
  [[ ${#SKIPPED[@]}  -gt 0 ]] && echo "⏩️ Skipped: ${#SKIPPED[@]}"
  echo ""
  echo "Test loads ran in the following order:"
  echo ""
  display_test_load_ids_in_order_of_execution
  echo ""
}

#
# MAIN SCRIPT WORKFLOW
#
check_required_env_vars \
  BUILDKITE_STEP_KEY \
  SCOUT_TEST_LANE_LOADS_PATH \
  SCOUT_TEST_TARGET_LOCATION \
  SCOUT_TEST_TARGET_ARCH \
  SCOUT_TEST_TARGET_DOMAIN \
  SCOUT_TEST_SERVER_START_TIMEOUT_SECONDS \
  KIBANA_BUILD_LOCATION

PASSED_LOAD_INDICES_META_KEY="${BUILDKITE_STEP_KEY}_passed"
PLAYWRIGHT_GREP_TAG="@${SCOUT_TEST_TARGET_LOCATION}-${SCOUT_TEST_TARGET_ARCH}-${SCOUT_TEST_TARGET_DOMAIN}"
PLAYWRIGHT_PROJECT="local"

download_test_lane_loads
read_load_ids
load_passed_indices

# Skips tests whose '@limit/*' tags the distributed target attributes don't satisfy
PLAYWRIGHT_GREP_INVERT="$(jq -r --arg key "$BUILDKITE_STEP_KEY" '.[$key].playwright.options.grepInvert // empty' "$SCOUT_TEST_LANE_LOADS_PATH")"
PLAYWRIGHT_GREP_INVERT_ARGS=()
if [[ -n "$PLAYWRIGHT_GREP_INVERT" ]]; then
  PLAYWRIGHT_GREP_INVERT_ARGS=("--grep-invert=$PLAYWRIGHT_GREP_INVERT")
fi

trap 'scout_await_event_uploads; stop_server' EXIT

for i in "${!LOAD_IDS[@]}"; do
  config_path="${LOAD_IDS[$i]}"
  config_set="${LOAD_CONFIG_SETS[$i]}"

  if has_load_index_passed "$i"; then
    SKIPPED+=("$config_path")
    echo "~~~ Skipping (already passed): $config_path"
    continue
  fi

  # Loads are grouped by server config set; (re)start the server only when the next load needs a different one
  if [[ -z "${SCOUT_SERVER_PID:-}" || "$config_set" != "${SCOUT_TEST_SERVER_CONFIG_SET:-}" ]]; then
    stop_server
    SCOUT_TEST_SERVER_CONFIG_SET="$config_set"
    SCOUT_SERVER_LOG=".scout/server_${i}_${config_set}.log"
    start_server "$SCOUT_TEST_SERVER_START_TIMEOUT_SECONDS"
  fi

  run_scout_tests "$i" "$config_path"
done

print_summary

if [[ ${#FAILED[@]} -gt 0 ]]; then
  # Track how many lane attempts ended with real test failures (exit 10).
  # Agent-lost retries (exit -1) never reach this block, so they don't bump the counter.
  # post_command.sh uses this counter to skip GitHub issue updates until the same lane
  # has failed in at least 2 attempts of the current build.
  if [[ -n "${BUILDKITE_STEP_KEY:-}" ]]; then
    SCOUT_FAILURE_COUNT_KEY="${BUILDKITE_STEP_KEY}_scout_failure_count"
    PREV_SCOUT_FAILURE_COUNT=$(buildkite-agent meta-data get "$SCOUT_FAILURE_COUNT_KEY" --default "0" 2>/dev/null || echo 0)
    NEXT_SCOUT_FAILURE_COUNT=$((PREV_SCOUT_FAILURE_COUNT + 1))
    buildkite-agent meta-data set "$SCOUT_FAILURE_COUNT_KEY" "$NEXT_SCOUT_FAILURE_COUNT"
  fi
  exit 10
fi
