#!/bin/bash

set -euo pipefail

# build:   build the image while the tests run, without promoting it
# promote: promote the image once the tests passed, reusing the one that was already built
STAGE="${1:?Usage: docker_image_trigger.sh <build|promote>}"

if [[ "$BUILDKITE_BRANCH" == "main" ]]; then
  echo "--- Trigger artifacts container image pipeline ($STAGE)"
  node .buildkite/scripts/steps/trigger_pipeline.ts kibana-artifacts-container-image "$BUILDKITE_BRANCH" "$BUILDKITE_COMMIT" "" "KIBANA_IMAGE_STAGE=$STAGE"
fi
