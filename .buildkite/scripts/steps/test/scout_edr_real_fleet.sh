#!/usr/bin/env bash

set -euo pipefail

# Live Elastic Defend Scout: Docker Fleet Server + Endpoint VM (Vagrant/VirtualBox).
# Must not run in the default Scout lane — see scout_ci_config.yml excluded_configs.
# CI passes one target per step so ECH and Serverless retry independently.
# Resolve it before sourcing CI setup, which bootstraps the workspace.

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
    echo "Usage: $0 stateful|serverless" >&2
    exit 1
    ;;
esac

source .buildkite/scripts/steps/functional/common.sh
source .buildkite/scripts/steps/functional/ensure_virtualbox.sh

# shared_host UI drives the browser and shared_host API talks to Kibana over HTTP; both run
# on every target. tamper_protection API runs on stateful only: its specs have no serverless
# tag, so a serverless run would find no tests. All configs run against the same Elasticsearch,
# Kibana and Fleet Server; each creates its own VMs.
# Keep all of them out of default Scout (excluded_configs).
CONFIGS=(
  "x-pack/solutions/security/plugins/security_solution/test/scout_edr_real_fleet/shared_host/ui/playwright.config.ts"
  "x-pack/solutions/security/plugins/security_solution/test/scout_edr_real_fleet/shared_host/api/playwright.config.ts"
)
STATEFUL_ONLY_CONFIGS=(
  "x-pack/solutions/security/plugins/security_solution/test/scout_edr_real_fleet/tamper_protection/api/playwright.config.ts"
)
if [[ "$TARGET" == "stateful" ]]; then
  CONFIGS+=("${STATEFUL_ONLY_CONFIGS[@]}")
fi

# All configs use the `edr_real_fleet` server config set, so one Elasticsearch and Kibana serve them all.
SCOUT_SERVER_CONFIG_SET="edr_real_fleet"
SCOUT_SERVER_LOG=".scout/server_${SCOUT_SERVER_CONFIG_SET}.log"
SCOUT_SERVER_START_TIMEOUT_SECONDS=300
SCOUT_SERVER_PID=""
PLAYWRIGHT_GREP_TAG="@local-${ARCH}-${DOMAIN}"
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

# FAULT INJECTION (experiment, do not merge): show what earlier configs left on the shared stack
print_shared_state() {
  local kibana_url auth
  kibana_url="$(jq -r '.hosts.kibana' "$SCOUT_SERVERS_CONFIG")"
  auth="$(jq -r '.auth.username' "$SCOUT_SERVERS_CONFIG"):$(jq -r '.auth.password' "$SCOUT_SERVERS_CONFIG")"

  echo "--- [fault-injection] Shared state before $1"
  echo "Fleet agents (id, hostname, status, policy):"
  curl -sk -u "$auth" -H 'elastic-api-version: 2023-10-31' \
    "$kibana_url/api/fleet/agents?showInactive=true&perPage=100" |
    jq -r '.items[]? | [.id, .local_metadata.host.hostname, .status, .policy_id] | @tsv' || true
  echo "Agent policies (id, name, agents):"
  curl -sk -u "$auth" -H 'elastic-api-version: 2023-10-31' \
    "$kibana_url/api/fleet/agent_policies?perPage=100&withAgentCount=true" |
    jq -r '.items[]? | [.id, .name, .agents] | @tsv' || true
  echo "Detection rules (name, enabled):"
  curl -sk -u "$auth" -H 'elastic-api-version: 2023-10-31' \
    "$kibana_url/api/detection_engine/rules/_find?per_page=100" |
    jq -r '.data[]? | [.name, .enabled] | @tsv' || true
  echo "Running VMs:"
  VBoxManage list runningvms || true
  echo "Containers:"
  docker ps --format '{{.Names}}\t{{.Status}}' || true
}

for CONFIG_PATH in "${CONFIGS[@]}"; do
  ensure_server_running
  print_shared_state "$CONFIG_PATH"

  echo "--- Scout EDR Real Fleet Tests"
  echo "Config: $CONFIG_PATH"
  echo "Mode: --arch $ARCH --domain $DOMAIN"

  start=$(date +%s)

  set +e
  SCOUT_TARGET_LOCATION=local SCOUT_TARGET_ARCH="$ARCH" SCOUT_TARGET_DOMAIN="$DOMAIN" SCOUT_LOG_LEVEL=debug \
    node scripts/playwright test --config="$CONFIG_PATH" --grep="$PLAYWRIGHT_GREP_TAG" --project=local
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
    echo "Playwright exited with code $EXIT_CODE for EDR Real Fleet ($CONFIG_PATH, ${ARCH}/${DOMAIN}, ${duration})"
    echo "^^^ +++"
    SUITE_EXIT_CODE=10
  else
    echo "EDR Real Fleet passed for $CONFIG_PATH (${ARCH}/${DOMAIN}, ${duration})"
  fi
done

print_shared_state "the end of the job"

exit "$SUITE_EXIT_CODE"
