#!/usr/bin/env bash

set -euo pipefail

echo "--- Setup pnpm"

PNPM_DIR="$KIBANA_DIR/src/dev/kbn_pm/pnpm"

(cd "$PNPM_DIR" && retry 5 15 npm ci)

export PATH="$PNPM_DIR/node_modules/.bin:$PATH"

echo "pnpm: $(pnpm --version)"
