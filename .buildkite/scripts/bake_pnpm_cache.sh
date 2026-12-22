#!/usr/bin/env bash

set -euo pipefail

# Pre-populates the pnpm cache that the CI agent image bakes into ~/.kibana, so a
# fresh checkout on an agent bootstraps from a warm store instead of the network.
# .buildkite/scripts/bootstrap.sh consumes them, by moving them to $KIBANA_DIR

KIBANA_DIR="${KIBANA_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
PNPM_CACHE_DIR="${KBN_PNPM_CACHE_DIR:-${CACHE_DIR:-$HOME/.cache/kibana/pnpm}}"
STORE_DIR="$PNPM_CACHE_DIR/.pnpm-store"

cd "$KIBANA_DIR"

# Setup node and env similar to the CI bootstrap.
source "$KIBANA_DIR/.buildkite/scripts/common/util.sh"
source "$KIBANA_DIR/.buildkite/scripts/common/env.sh"
source "$KIBANA_DIR/.buildkite/scripts/common/setup_node.sh"

echo "--- baking pnpm cache into $PNPM_CACHE_DIR (pnpm $(pnpm --version))"

# Install dependencies. Bootstrap does not build shared frontend bundles.
CI=true pnpm kbn bootstrap

echo "--- warming Moon toolchain plugins"
# Moon fetches its toolchain WASM plugins from ghcr.io into ~/.moon/plugins on first use.
# Baking them into the agent's home avoids that fetch, and its auth failures, in CI jobs.
node_modules/.bin/moon query projects > /dev/null ||
  echo "Moon plugin warmup failed; CI jobs will download plugins on demand"
du -sh "$HOME/.moon/plugins" 2>/dev/null || true

echo "--- warming the Selenium Manager driver cache"
# Selenium Manager resolves chromedriver on the first FTR browser session and caches it under
# ~/.cache/selenium. Baking it into the agent's home keeps that download out of every CI job.
if [[ "$(uname -m)" == "aarch64" ]]; then
  selenium_manager=node_modules/selenium-webdriver/bin/linux-arm64/selenium-manager
else
  selenium_manager=node_modules/selenium-webdriver/bin/linux-x86_64/selenium-manager
fi
# env.sh exports the mirror for FTR, but the promotion to SE_DRIVER_MIRROR_URL happens in
# webdriver.ts, which does not run here, so pass it through to keep this fetch on the cache.
SE_DRIVER_MIRROR_URL="${TEST_CHROMEDRIVER_MIRROR_URL:-}" \
  "$selenium_manager" --browser chrome --avoid-browser-download --output json > /dev/null ||
  echo "Selenium Manager warmup failed; CI jobs will download the driver on demand"
du -sh "$HOME/.cache/selenium" 2>/dev/null || true

tar -cf - node_modules | zstd -T0 -o node_modules.tar.zst

echo "--- ES snapshots and endpoint agents"

# Download ES snapshots, but consider the main branch as the reference branch 
#  (older branches versions.json don't have all versions)
if [[ ! -f "$ES_CACHE_DIR/.done" || $(jq -r '.branch' package.json) == "main" ]]; then
  cd .buildkite && npm ci && cd "$KIBANA_DIR"

  for version in $(jq -r '.versions[].version' versions.json); do
    node scripts/es snapshot --download-only --base-path "$ES_CACHE_DIR" --version "$version"
  done
  for version in $(jq -r '.versions[].version' versions.json); do
    node x-pack/solutions/security/plugins/security_solution/scripts/endpoint/agent_downloader --version "$version"
  done

  touch "$ES_CACHE_DIR/.done"
fi

if [[ "$KIBANA_DIR" != "$PNPM_CACHE_DIR" ]]; then
  rm -rf "$PNPM_CACHE_DIR/node_modules"
  mv "$KIBANA_DIR/node_modules" "$PNPM_CACHE_DIR/node_modules"
else
  echo "node_modules not found @ $KIBANA_DIR/node_modules"
fi

if [[ -d "$KIBANA_DIR/.pnpm-store" ]]; then
  rm -rf "$PNPM_CACHE_DIR/.pnpm-store"
  mv "$KIBANA_DIR/.pnpm-store" "$PNPM_CACHE_DIR/.pnpm-store"
else
  echo "pnpm store not found @ $KIBANA_DIR/.pnpm-store"
fi

echo "--- pnpm cache ready"
du -sh "$PNPM_CACHE_DIR/.pnpm-store" "$PNPM_CACHE_DIR/node_modules" "$ES_CACHE_DIR" 2>/dev/null || true
echo "Bake these into the agent image so they land at:"
echo "  $PNPM_CACHE_DIR/.pnpm-store"
echo "  $PNPM_CACHE_DIR/node_modules"
echo "  $ES_CACHE_DIR"