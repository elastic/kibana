#!/bin/bash
# Start Kibana for the EA vision prototype (run after Elasticsearch is healthy).
export NODE_OPTIONS="--max_old_space_size=8192"
export REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"
eval "$(fnm env)"
fnm use --silent-if-unchanged "$(cat .nvmrc)"
exec node scripts/kibana --dev --mockIdpPlugin.enabled=false
