#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

echo "--- pnpm install and bootstrap"
BOOTSTRAP_PARAMS=()
if [[ "${BOOTSTRAP_ALWAYS_FORCE_INSTALL:-}" ]]; then
  BOOTSTRAP_PARAMS+=(--force-install)
fi
if [[ "${BOOTSTRAP_NO_FROZEN_LOCKFILE:-}" ]]; then
  BOOTSTRAP_PARAMS+=(--no-frozen-lockfile)
fi

# Use the packages that are baked into the agent image, if they exist, as a cache
# But only for agents not mounting the workspace on a local ssd or in memory
# It actually ends up being slower to move all of the tiny files between the disks vs extracting archives from the pnpm store
if [[ "$(pwd)" != *"/local-ssd/"* && "$(pwd)" != "/dev/shm"* ]]; then
  if [[ -d ~/.cache/kibana/pnpm/node_modules ]] && [[ ! -d ./node_modules ]]; then
      echo "Using ~/.cache/kibana/pnpm/node_modules as a starting point"
      mv ~/.cache/kibana/pnpm/node_modules ./
  fi
  if [[ -d ~/.cache/kibana/pnpm/.pnpm-store ]]; then
    echo "Using ~/.cache/kibana/pnpm/.pnpm-store as a starting point"
    mv ~/.cache/kibana/pnpm/.pnpm-store ./.pnpm-store
  fi
  .buildkite/scripts/common/activate_service_account.sh --unset-impersonation
elif [[ "$(pwd)" == "/dev/shm"* ]]; then
  if [[ -f ~/.kibana/node_modules.tar.zst ]]; then
    echo "Extracting ~/.kibana/node_modules.tar.zst"
    tar -xf ~/.kibana/node_modules.tar.zst -I "zstd -T0" -C ./
  fi
  if [[ -d ~/.cache/kibana/pnpm/.pnpm-store ]]; then
    echo "Using ~/.cache/kibana/pnpm/.pnpm-store as pnpm store"
    export pnpm_config_store_dir="$HOME/.cache/kibana/pnpm/.pnpm-store"
  fi
fi

# Quick Checks / Checks run bootstrap with DISABLE_BOOTSTRAP_VALIDATION=false and
# verify pnpm-lock.yaml against supply-chain policies; other CI VMs skip re-querying
# registry.npmjs.org for all lockfile entries on every VM boot.
run_bootstrap() {
  if [[ "${DISABLE_BOOTSTRAP_VALIDATION:-}" == "true" ]]; then
    pnpm_config_trust_lockfile=true pnpm kbn bootstrap "$@"
  else
    pnpm kbn bootstrap "$@"
  fi
}

if ! (run_bootstrap "${BOOTSTRAP_PARAMS[@]}"); then
  echo "bootstrap failed, trying again in 15 seconds"
  sleep 15

  # Delete node_modules in between attempts to prompt a clean install
  rm -rf node_modules

  echo "--- pnpm install and bootstrap, attempt 2"
  BOOTSTRAP_PARAMS+=(--force-install)
  run_bootstrap "${BOOTSTRAP_PARAMS[@]}"
fi

if [[ "$DISABLE_BOOTSTRAP_VALIDATION" != "true" ]]; then
  check_for_changed_files 'pnpm kbn bootstrap'
fi

echo "--- Disk usage after bootstrap"
df -h .
