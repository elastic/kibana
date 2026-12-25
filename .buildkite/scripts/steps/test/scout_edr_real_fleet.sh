#!/usr/bin/env bash

set -euo pipefail

# Live Elastic Defend Scout: Docker Fleet Server + Endpoint VM (Vagrant/VirtualBox).
# Must not run in the default Scout lane — see scout_ci_config.yml excluded_configs.
# CI passes one target and one group per step, so each step runs on its own machine and retries
# on its own. ECH runs three groups in parallel; Serverless runs `shared_host` only.
# Resolve both before sourcing CI setup, which bootstraps the workspace.

USAGE="Usage: $0 stateful|serverless [all|shared_host|tamper_uninstall|tamper_unenroll]"

TARGET="${1:-}"
case "$TARGET" in
  stateful)
    ARCH=stateful
    DOMAIN=classic
    ;;
  serverless)
    ARCH=serverless
    DOMAIN=security_complete
    ;;
  *)
    echo "$USAGE" >&2
    exit 1
    ;;
esac

# `all`, the default when no group is given, runs every group of the target in one job.
GROUP="${2:-all}"
case "$GROUP" in
  all | shared_host) ;;
  tamper_uninstall | tamper_unenroll)
    if [[ "$TARGET" != "stateful" ]]; then
      echo "Group $GROUP runs on stateful only: its specs have no serverless tag" >&2
      echo "$USAGE" >&2
      exit 1
    fi
    ;;
  *)
    echo "$USAGE" >&2
    exit 1
    ;;
esac

# shared_host UI drives the browser and shared_host API talks to Kibana over HTTP; both run
# on every target. tamper_protection API runs on stateful only: its specs have no serverless
# tag, so a serverless run would find no tests. Each tamper spec boots its own Endpoint VM, so
# the config is split by spec file into two groups that run on separate machines.
# Configs of one step run against the same Elasticsearch, Kibana and Fleet Server; each creates
# its own VMs. Keep all of them out of default Scout (excluded_configs).
SHARED_HOST_UI_CONFIG="x-pack/solutions/security/plugins/security_solution/test/scout_edr_real_fleet/shared_host/ui/playwright.config.ts"
SHARED_HOST_API_CONFIG="x-pack/solutions/security/plugins/security_solution/test/scout_edr_real_fleet/shared_host/api/playwright.config.ts"
TAMPER_PROTECTION_CONFIG="x-pack/solutions/security/plugins/security_solution/test/scout_edr_real_fleet/tamper_protection/api/playwright.config.ts"
# Playwright file filters (matched against the spec path) for the two tamper groups.
TAMPER_UNINSTALL_FILTER="tests/uninstall_agent_"
TAMPER_UNENROLL_FILTER="tests/unenroll_agent_"

# Each run is "<config>|<file filter>"; an empty filter runs the whole config.
RUNS=()
if [[ "$GROUP" == "all" || "$GROUP" == "shared_host" ]]; then
  RUNS+=("${SHARED_HOST_UI_CONFIG}|" "${SHARED_HOST_API_CONFIG}|")
fi
if [[ "$GROUP" == "all" && "$TARGET" == "stateful" ]]; then
  RUNS+=("${TAMPER_PROTECTION_CONFIG}|")
fi
if [[ "$GROUP" == "tamper_uninstall" ]]; then
  RUNS+=("${TAMPER_PROTECTION_CONFIG}|${TAMPER_UNINSTALL_FILTER}")
fi
if [[ "$GROUP" == "tamper_unenroll" ]]; then
  RUNS+=("${TAMPER_PROTECTION_CONFIG}|${TAMPER_UNENROLL_FILTER}")
fi

# Playwright matches a file filter as a regex anywhere in the spec path, and the tamper config
# discovers `tests/**/*.spec.ts` recursively. Every spec must match exactly one tamper filter:
# none means no CI job runs it, both means two jobs run it. Fail instead of skipping or duplicating.
if [[ "$GROUP" == tamper_* ]]; then
  TAMPER_TESTS_DIR="$(dirname "$TAMPER_PROTECTION_CONFIG")/tests"
  UNMATCHED_SPECS=()
  DOUBLE_MATCHED_SPECS=()
  while IFS= read -r spec; do
    matches=0
    [[ "$spec" == *"$TAMPER_UNINSTALL_FILTER"* ]] && matches=$((matches + 1))
    [[ "$spec" == *"$TAMPER_UNENROLL_FILTER"* ]] && matches=$((matches + 1))
    if [[ $matches -eq 0 ]]; then
      UNMATCHED_SPECS+=("$spec")
    elif [[ $matches -gt 1 ]]; then
      DOUBLE_MATCHED_SPECS+=("$spec")
    fi
  done < <(find "$TAMPER_TESTS_DIR" -type f -name '*.spec.ts' | sort)

  if [[ ${#UNMATCHED_SPECS[@]} -gt 0 ]]; then
    echo "These tamper protection specs match neither ${TAMPER_UNINSTALL_FILTER} nor ${TAMPER_UNENROLL_FILTER}, so no CI job would run them:" >&2
    printf '  %s\n' "${UNMATCHED_SPECS[@]}" >&2
  fi
  if [[ ${#DOUBLE_MATCHED_SPECS[@]} -gt 0 ]]; then
    echo "These tamper protection specs match both ${TAMPER_UNINSTALL_FILTER} and ${TAMPER_UNENROLL_FILTER}, so two CI jobs would run them:" >&2
    printf '  %s\n' "${DOUBLE_MATCHED_SPECS[@]}" >&2
  fi
  if [[ ${#UNMATCHED_SPECS[@]} -gt 0 || ${#DOUBLE_MATCHED_SPECS[@]} -gt 0 ]]; then
    echo "Put each spec directly in tests/ with a name starting uninstall_agent_ or unenroll_agent_, or add a group for it in this script and the Buildkite steps." >&2
    exit 1
  fi
fi

source .buildkite/scripts/steps/functional/common.sh
source .buildkite/scripts/steps/functional/ensure_virtualbox.sh

# All configs use the `edr_real_fleet` server config set, so one Elasticsearch and Kibana serve them all.
SCOUT_SERVER_CONFIG_SET="edr_real_fleet"
SCOUT_SERVER_LOG=".scout/server_${SCOUT_SERVER_CONFIG_SET}.log"
SCOUT_SERVER_START_TIMEOUT_SECONDS=300
SCOUT_SERVER_PID=""
PLAYWRIGHT_GREP_TAG="@local-${ARCH}-${DOMAIN}"
# Each tamper protection spec boots and enrolls its own Endpoint VM (~4 min), so the whole config
# takes 29-33 min and would hit the default 30 min Playwright global timeout. Only group `all`, which
# runs all its specs in one invocation, gets more time. The split groups (`tamper_uninstall`,
# `tamper_unenroll`, ~19 and ~11 min of tests) keep the default 30 min, so Playwright times out and
# reports before the 60 min Buildkite step timeout kills the job.
# PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS from the environment still wins.
TAMPER_PROTECTION_GLOBAL_TIMEOUT_SECONDS=2700
# Written by `scout start-server`: the URLs and credentials the Scout fixtures use.
SCOUT_SERVERS_CONFIG=".scout/servers/local.json"
# Port Kibana advertises for Fleet Server in this config set (`EDR_REAL_FLEET_SERVER_PORT`).
FLEET_SERVER_PORT=8220
# Matches the setup limit of the fixtures, which covers a config starting its own Fleet Server.
FLEET_SERVER_START_TIMEOUT=10m

upload_test_server_log() {
  if [[ ! -f "$SCOUT_SERVER_LOG" ]]; then
    echo "No server log found at $SCOUT_SERVER_LOG, skipping upload"
    return
  fi

  echo "--- Uploading test server log"
  buildkite-agent artifact upload "$SCOUT_SERVER_LOG"
}

# Start Elasticsearch and Kibana in the background and wait for them to become ready
start_server() {
  mkdir -p "$(dirname "$SCOUT_SERVER_LOG")"

  echo "--- Starting test server (timeout: ${SCOUT_SERVER_START_TIMEOUT_SECONDS}s)"

  node scripts/scout start-server \
    --location local \
    --arch "$ARCH" \
    --domain "$DOMAIN" \
    --serverConfigSet "$SCOUT_SERVER_CONFIG_SET" \
    --kibanaInstallDir "$KIBANA_BUILD_LOCATION" \
    > "$SCOUT_SERVER_LOG" 2>&1 &
  SCOUT_SERVER_PID=$!

  local ready_marker="Elasticsearch and Kibana are ready for functional testing"

  for _ in $(seq 1 "$SCOUT_SERVER_START_TIMEOUT_SECONDS"); do
    if grep -q "$ready_marker" "$SCOUT_SERVER_LOG" 2>/dev/null; then
      echo "Test server is ready (PID: $SCOUT_SERVER_PID)"
      return
    fi
    if ! kill -0 "$SCOUT_SERVER_PID" 2>/dev/null; then
      echo "Test server exited unexpectedly. Last 50 lines of log:"
      tail -n 50 "$SCOUT_SERVER_LOG" 2>/dev/null || true
      wait "$SCOUT_SERVER_PID" || true
      SCOUT_SERVER_PID=""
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

# Stop the test server if it is still running and upload its log if any config failed
stop_server() {
  if [[ -z "$SCOUT_SERVER_PID" ]]; then
    return
  fi

  if kill -0 "$SCOUT_SERVER_PID" 2>/dev/null; then
    echo "--- Stopping test server (PID: $SCOUT_SERVER_PID)"
    kill "$SCOUT_SERVER_PID" 2>/dev/null || true
    wait "$SCOUT_SERVER_PID" 2>/dev/null || true
  fi
  SCOUT_SERVER_PID=""

  if [[ $SUITE_EXIT_CODE -ne 0 ]]; then
    upload_test_server_log
  fi
}

# Fail the job if the test server is gone, rather than run a config against a stack that is not there
ensure_server_running() {
  if kill -0 "$SCOUT_SERVER_PID" 2>/dev/null; then
    return
  fi

  echo "--- Test server is no longer running"
  echo "Skipping the remaining configs. Last 50 lines of log:"
  tail -n 50 "$SCOUT_SERVER_LOG" 2>/dev/null || true
  echo "^^^ +++"
  SUITE_EXIT_CODE=1
  exit "$SUITE_EXIT_CODE"
}

# Start one Fleet Server for all configs. The fixtures leave a Fleet Server that is already
# running alone, so they neither start nor stop one. If this fails or takes too long, each
# config starts its own.
start_fleet_server() {
  echo "--- Starting Fleet Server (timeout: ${FLEET_SERVER_START_TIMEOUT})"

  set +e
  timeout --kill-after=30s "$FLEET_SERVER_START_TIMEOUT" \
    node x-pack/solutions/security/plugins/security_solution/scripts/endpoint/start_fleet_server.js \
    --kibanaUrl "$(jq -r '.hosts.kibana' "$SCOUT_SERVERS_CONFIG")" \
    --elasticUrl "$(jq -r '.hosts.elasticsearch' "$SCOUT_SERVERS_CONFIG")" \
    --username "$(jq -r '.auth.username' "$SCOUT_SERVERS_CONFIG")" \
    --password "$(jq -r '.auth.password' "$SCOUT_SERVERS_CONFIG")" \
    --port "$FLEET_SERVER_PORT"
  local exit_code=$?
  set -e

  if [[ $exit_code -ne 0 ]]; then
    echo "Fleet Server did not start (exit code $exit_code); each config will start its own"
    echo "^^^ +++"
    # The CLI can fail after launching the container; remove it so the configs do not reuse it.
    stop_fleet_server
  fi
}

stop_fleet_server() {
  docker ps --quiet --filter "publish=$FLEET_SERVER_PORT" 2>/dev/null | while read -r container_id; do
    echo "--- Stopping Fleet Server (container: $container_id)"
    docker rm --force "$container_id" >/dev/null || echo "Could not remove Fleet Server container $container_id"
  done || true
}

upload_events_if_available() {
  if [[ "${SCOUT_REPORTER_ENABLED:-}" =~ ^(1|true)$ ]]; then
    if [ -d ".scout/reports" ] && [ "$(ls -A .scout/reports 2>/dev/null)" ]; then
      echo "--- Upload Scout reporter events for EDR Real Fleet"
      set +e
      node scripts/scout upload-events --dontFailOnError
      UPLOAD_EXIT_CODE=$?
      set -e

      if [[ $UPLOAD_EXIT_CODE -eq 0 ]]; then
        echo "Upload completed for EDR Real Fleet"
      else
        echo "Upload failed for EDR Real Fleet with exit code $UPLOAD_EXIT_CODE"
      fi

      echo "Cleaning up Scout events reports (preserving failure reports for annotations)"
      if [ -d ".scout/reports" ]; then
        for dir in .scout/reports/scout-playwright-*; do
          if [ -d "$dir" ] && [[ "$dir" != *"scout-playwright-test-failures-"* ]]; then
            rm -rf "$dir"
          fi
        done
      fi
    else
      echo "No Scout reports found for EDR Real Fleet"
    fi
  fi
}

SUITE_EXIT_CODE=0

trap 'stop_fleet_server; stop_server' EXIT
start_server
start_fleet_server

for RUN in "${RUNS[@]}"; do
  CONFIG_PATH="${RUN%%|*}"
  FILE_FILTER="${RUN#*|}"
  # An empty filter adds no argument (the `+` expansion also keeps `set -u` happy on old bash).
  FILE_FILTER_ARGS=()
  if [[ -n "$FILE_FILTER" ]]; then
    FILE_FILTER_ARGS=("$FILE_FILTER")
  fi

  ensure_server_running

  echo "--- Scout EDR Real Fleet Tests"
  echo "Config: $CONFIG_PATH"
  echo "Group: $GROUP${FILE_FILTER:+ (specs matching $FILE_FILTER)}"
  echo "Mode: --arch $ARCH --domain $DOMAIN"

  # Empty means the Scout default.
  GLOBAL_TIMEOUT_SECONDS="${PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS:-}"
  if [[ -z "$GLOBAL_TIMEOUT_SECONDS" && "$GROUP" == "all" && "$CONFIG_PATH" == */tamper_protection/* ]]; then
    GLOBAL_TIMEOUT_SECONDS="$TAMPER_PROTECTION_GLOBAL_TIMEOUT_SECONDS"
  fi

  start=$(date +%s)

  set +e
  SCOUT_TARGET_LOCATION=local SCOUT_TARGET_ARCH="$ARCH" SCOUT_TARGET_DOMAIN="$DOMAIN" SCOUT_LOG_LEVEL=debug \
    PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS="$GLOBAL_TIMEOUT_SECONDS" \
    node scripts/playwright test --config="$CONFIG_PATH" \
    ${FILE_FILTER_ARGS[@]+"${FILE_FILTER_ARGS[@]}"} \
    --grep="$PLAYWRIGHT_GREP_TAG" --project=local
  EXIT_CODE=$?
  set -e

  timeSec=$(($(date +%s)-start))
  if [[ $timeSec -gt 60 ]]; then
    min=$((timeSec/60))
    sec=$((timeSec-(min*60)))
    duration="${min}m ${sec}s"
  else
    duration="${timeSec}s"
  fi

  upload_events_if_available

  if [[ $EXIT_CODE -ne 0 ]]; then
    echo "Playwright exited with code $EXIT_CODE for EDR Real Fleet ($CONFIG_PATH, group $GROUP, ${ARCH}/${DOMAIN}, ${duration})"
    echo "^^^ +++"
    SUITE_EXIT_CODE=10
  else
    echo "EDR Real Fleet passed for $CONFIG_PATH (group $GROUP, ${ARCH}/${DOMAIN}, ${duration})"
  fi
done

exit "$SUITE_EXIT_CODE"
