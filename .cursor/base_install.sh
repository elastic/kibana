#!/usr/bin/env bash
# System setup for Cursor cloud agents, run as `baseInstall` after checkout.
# Provides what River's base image supplies (locale, Docker, Chrome, Xvfb)
# plus mise, which then owns Node and pnpm through .mise.toml and .nvmrc.
# Must stay idempotent: Builds can run it on previously prepared disk state.

set -euo pipefail

KIBANA_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$KIBANA_ROOT"

SUDO=""
if [[ "$(id -u)" -ne 0 ]]; then
  SUDO="sudo"
fi

export DEBIAN_FRONTEND=noninteractive

echo "=== System packages ==="
$SUDO apt-get update
$SUDO apt-get install -y --no-install-recommends \
  build-essential ca-certificates curl git gnupg locales unzip xvfb docker.io

$SUDO locale-gen en_US.UTF-8

# Ubuntu's apt chromium is a snap stub that doesn't run in these VMs, so use
# Google Chrome. It is published for amd64 only.
if [[ "$(dpkg --print-architecture)" == "amd64" ]] && ! command -v google-chrome-stable >/dev/null; then
  echo "=== Google Chrome ==="
  curl -fsSL https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb -o /tmp/google-chrome.deb
  $SUDO apt-get install -y /tmp/google-chrome.deb
  rm -f /tmp/google-chrome.deb
fi

$SUDO usermod -aG docker "$(id -un)" || true

echo "=== mise ==="
if ! command -v mise >/dev/null; then
  curl -fsSL https://mise.run | $SUDO env MISE_INSTALL_PATH=/usr/local/bin/mise sh
fi

mise trust --yes "$KIBANA_ROOT/.mise.toml"
mise install

# Non-interactive shells (install, start, terminals, agent commands) don't
# read shell rc files, so expose the mise shims on the default PATH. Shims
# resolve versions from the working directory, so .nvmrc still wins.
mise reshim
MISE_SHIMS="${MISE_DATA_DIR:-$HOME/.local/share/mise}/shims"
for tool in node npm npx pnpm; do
  $SUDO ln -sf "$MISE_SHIMS/$tool" "/usr/local/bin/$tool"
done

# Optional: pre-pull the serverless stack images listed in .river/config.yaml
# so `pnpm es serverless` works without a registry login at runtime. Needs
# team or environment secrets DOCKER_ELASTIC_USERNAME and
# DOCKER_ELASTIC_PASSWORD. The credential is removed before the snapshot.
if [[ -n "${DOCKER_ELASTIC_USERNAME:-}" && -n "${DOCKER_ELASTIC_PASSWORD:-}" ]]; then
  echo "=== Pre-pulling serverless images ==="
  $SUDO service docker start || true
  printf '%s' "$DOCKER_ELASTIC_PASSWORD" |
    $SUDO docker login docker.elastic.co -u "$DOCKER_ELASTIC_USERNAME" --password-stdin
  awk '/^images:/{in_images=1; next} /^[^ #]/{in_images=0} in_images && $1 == "-" {print $2}' \
    .river/config.yaml | while read -r image; do
    $SUDO docker pull "$image"
  done
  $SUDO docker logout docker.elastic.co
fi
