#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

echo '--- Default Saved Object Field Metrics'
node scripts/scout run-tests \
  --location local --arch stateful --domain classic \
  --kibanaInstallDir "$KIBANA_BUILD_LOCATION" \
  --testFiles src/core/packages/core/test/scout/api/tests/saved_objects_field_count.spec.ts
