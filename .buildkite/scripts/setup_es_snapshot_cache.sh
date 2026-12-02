#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

# If cached snapshots are baked into the agent, move them into our workspace first
# We are doing this rather than simply changing the ES base path because many workers
#   run with the workspace mounted in memory or on a local ssd
cacheDir="$ES_CACHE_DIR/cache"
if [[ -d "$cacheDir" ]]; then
  mkdir -p .es/cache
  echo "--- Move ES snapshot cache"
  echo "Moving cached snapshots from $cacheDir to .es/cache"
  mv "$cacheDir"/* .es/cache/
fi

# Swap in the ES archive built earlier in this build, under the name kbn-es looks up for a cached snapshot
if [[ "${ES_SNAPSHOT_CUSTOM_BUILD:-}" =~ ^(1|true)$ ]]; then
  if [[ "${KBN_ES_SNAPSHOT_USE_CACHED:-}" != "true" ]]; then
    echo "ES_SNAPSHOT_CUSTOM_BUILD requires KBN_ES_SNAPSHOT_USE_CACHED=true, otherwise kbn-es downloads the default snapshot"
    exit 1
  fi

  echo "--- Use custom ES snapshot from this build"
  mkdir -p .es/cache
  download_tmp_artifact es-custom-snapshot.tar.gz .es/cache "$BUILDKITE_BUILD_ID"
  mv .es/cache/es-custom-snapshot.tar.gz ".es/cache/elasticsearch-$(jq -r .version package.json)-SNAPSHOT-linux-x86_64.tar.gz"
fi
