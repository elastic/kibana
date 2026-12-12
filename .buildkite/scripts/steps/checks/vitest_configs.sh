#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

echo --- Check Vitest Configs
node scripts/check_vitest_configs
