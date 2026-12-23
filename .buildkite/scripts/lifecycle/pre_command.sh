#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh
source .buildkite/scripts/common/env.sh
source .buildkite/scripts/common/setup_job_env.sh
source .buildkite/scripts/common/setup_executors.sh
source .buildkite/scripts/common/setup_ipv6_only.sh

# THROWAWAY: on a Citadel enforced-egress agent HTTPS_PROXY is set but NODE_USE_ENV_PROXY is not
# (seen in the post-command diagnostics), so Node's fetch() and http(s) connect directly and time
# out. Opt in here; a pipeline can still opt out by setting NODE_USE_ENV_PROXY=0.
if [[ -n "${HTTPS_PROXY:-}" ]]; then
  export NODE_USE_ENV_PROXY="${NODE_USE_ENV_PROXY:-1}"
fi

if [[ "${SKIP_NODE_SETUP:-}" =~ ^(1|true)$ ]]; then
  echo "Skipping node setup (SKIP_NODE_SETUP=$SKIP_NODE_SETUP)"
else
  source .buildkite/scripts/common/setup_node.sh
  source .buildkite/scripts/common/setup_buildkite_deps.sh
fi
