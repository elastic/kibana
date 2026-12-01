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
# tag, so a serverless run would find no tests. Each config boots its own stack and VM.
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

# Name `startFleetServer()` gives the container: `dev-fleet-server.<port>`.
FLEET_SERVER_CONTAINER="dev-fleet-server.8220"

# A fixture setup that times out never stops its Fleet Server. The next config would reuse that
# container, which is still tied to the previous config's Elasticsearch, and no host could enroll.
remove_leftover_fleet_server() {
  if docker container inspect "$FLEET_SERVER_CONTAINER" >/dev/null 2>&1; then
    echo "Removing leftover Fleet Server container $FLEET_SERVER_CONTAINER"
    docker rm --force "$FLEET_SERVER_CONTAINER" >/dev/null ||
      echo "Could not remove Fleet Server container $FLEET_SERVER_CONTAINER"
  fi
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

for CONFIG_PATH in "${CONFIGS[@]}"; do
  echo "--- Scout EDR Real Fleet Tests"
  echo "Config: $CONFIG_PATH"
  echo "Mode: --arch $ARCH --domain $DOMAIN"

  remove_leftover_fleet_server

  start=$(date +%s)

  set +e
  node scripts/scout run-tests --location local --arch "$ARCH" --domain "$DOMAIN" --config "$CONFIG_PATH" --kibanaInstallDir "$KIBANA_BUILD_LOCATION"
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

  if [[ $EXIT_CODE -eq 2 ]]; then
    echo "No tests found for EDR Real Fleet ($CONFIG_PATH, ${ARCH}/${DOMAIN})"
    echo "^^^ +++"
    SUITE_EXIT_CODE=10
  elif [[ $EXIT_CODE -ne 0 ]]; then
    echo "Scout test exited with code $EXIT_CODE for EDR Real Fleet ($CONFIG_PATH, ${ARCH}/${DOMAIN}, ${duration})"
    echo "^^^ +++"
    SUITE_EXIT_CODE=10
  else
    echo "EDR Real Fleet passed for $CONFIG_PATH (${ARCH}/${DOMAIN}, ${duration})"
  fi
done

exit "$SUITE_EXIT_CODE"
