#!/bin/bash
# Start Elasticsearch for the EA vision prototype on :9200, with a trial license.
# Data persists in .es/persistent-data-ea-vision; delete that folder when the trial expires,
# then reload the mock data with `node x-pack/solutions/security/plugins/security_solution/scripts/load_ea_vision_data.js`.
cd "$(dirname "$0")/.."
eval "$(fnm env)"
fnm use --silent-if-unchanged "$(cat .nvmrc)"
exec node scripts/es snapshot --license trial \
  -E "path.data=$(pwd)/.es/persistent-data-ea-vision"
