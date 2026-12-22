#!/usr/bin/env bash
# Downloads the pinned overlay tool into oas_docs/.tools/clio and checks its sha256.
# Does nothing when the pinned version is already there.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."
source overlay-tool.env

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) platform=linux-x64 ;;
  Linux-aarch64 | Linux-arm64) platform=linux-arm64 ;;
  Darwin-arm64) platform=osx-arm64 ;;
  *) echo "No overlay tool build for $(uname -s)-$(uname -m). Install it with dotnet and run make with CLIO=<path>." >&2; exit 1 ;;
esac

hash_var="OVERLAY_TOOL_SHA256_${platform//-/_}"
expected="${!hash_var}"
if [[ -z "$expected" || "$expected" == "TODO" ]]; then
  echo "oas_docs/overlay-tool.env has no sha256 for clio-${platform} ${OVERLAY_TOOL_VERSION}." >&2
  exit 1
fi

target=".tools/clio"
stamp=".tools/clio.version"
if [[ -x "$target" && "$(cat "$stamp" 2>/dev/null)" == "${OVERLAY_TOOL_VERSION} ${expected}" ]]; then
  exit 0
fi

mkdir -p .tools
tmp="$(mktemp .tools/clio.XXXXXX)"
trap 'rm -f "$tmp"' EXIT
curl -fsSL -o "$tmp" "https://github.com/BinkyLabs/openapi-overlays-dotnet/releases/download/v${OVERLAY_TOOL_VERSION}/clio-${platform}"

if command -v sha256sum > /dev/null; then actual="$(sha256sum "$tmp" | cut -d' ' -f1)"; else actual="$(shasum -a 256 "$tmp" | cut -d' ' -f1)"; fi
if [[ "$actual" != "$expected" ]]; then
  echo "sha256 mismatch for clio-${platform} ${OVERLAY_TOOL_VERSION}: expected ${expected}, got ${actual}" >&2
  exit 1
fi

chmod +x "$tmp"
mv "$tmp" "$target"
echo "${OVERLAY_TOOL_VERSION} ${expected}" > "$stamp"
