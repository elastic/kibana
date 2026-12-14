#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

echo --- Vitest Runner Negative Testing
# Feeds deliberately-failing canary configs to scripts/vitest_all and inverts the result:
# the runner must strictly fail across all 8 failure modes. Exits non-zero if any canary fails.
node scripts/vitest_negative
