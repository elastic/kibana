#!/usr/bin/env bash

echo '--- Setup environment vars'

export CI=true

KIBANA_DIR=$(pwd)
export KIBANA_DIR
export XPACK_DIR="$KIBANA_DIR/x-pack"

export CACHE_DIR="$HOME/.kibana"
export ES_CACHE_DIR="$HOME/.es-snapshot-cache"
export NODE_CACHE_DIR="${NODE_CACHE_DIR:-$HOME/.cache/node}"
# Keep the pnpm store in the workspace; the agent image cache and bootstrap.sh expect it there.
# On /dev/shm workspaces bootstrap.sh skips moving the baked store across filesystems, so point
# directly at it when present to avoid re-downloading the entire lockfile in bootstrap and build.
if [[ "$KIBANA_DIR" == "/dev/shm"* && -d "$HOME/.cache/kibana/pnpm/.pnpm-store" ]]; then
  export pnpm_config_store_dir="$HOME/.cache/kibana/pnpm/.pnpm-store"
else
  export pnpm_config_store_dir="$KIBANA_DIR/.pnpm-store"
fi
PARENT_DIR="$(cd "$KIBANA_DIR/.."; pwd)"
export PARENT_DIR
export WORKSPACE="${WORKSPACE:-$PARENT_DIR}"

export DOCS_REPO_CACHE_DIR="$HOME/.docs-repos"

# A few things, such as Chrome, respect this variable
# For many agent types, the workspace is mounted on a local ssd, so will be faster than the default tmp dir location
if [[ -d /opt/local-ssd/buildkite ]]; then
  export TMPDIR="/opt/local-ssd/buildkite/tmp"
  mkdir -p "$TMPDIR"
  # @swc/core unpacks its native addon into a cache dir and rejects group- or
  # world-writable ones without the sticky bit. $HOME/.cache (775) and this
  # TMPDIR (775, under a 777 /opt/local-ssd) both fail, so use /tmp instead.
  export SWC_NATIVE_BINDING_CACHE="/tmp"
fi

if command -v jq >/dev/null 2>&1; then
  KIBANA_PKG_BRANCH="$(jq -r .branch "$KIBANA_DIR/package.json")"
  export KIBANA_PKG_BRANCH
  export KIBANA_BASE_BRANCH="$KIBANA_PKG_BRANCH"

  KIBANA_PKG_VERSION="$(jq -r .version "$KIBANA_DIR/package.json")"
  export KIBANA_PKG_VERSION
fi

# Detects and exports the final target branch when using a merge queue
if [[ "${BUILDKITE_BRANCH:-}" == "gh-readonly-queue"* ]]; then
  # removes gh-readonly-queue/
  BKBRANCH_WITHOUT_GH_MQ_PREFIX="${BUILDKITE_BRANCH#gh-readonly-queue/}"

  # extracts target mqueue branch
  MERGE_QUEUE_TARGET_BRANCH=${BKBRANCH_WITHOUT_GH_MQ_PREFIX%/*}
else
  MERGE_QUEUE_TARGET_BRANCH=""
fi
export MERGE_QUEUE_TARGET_BRANCH

# Exports BUILDKITE_BRANCH_MERGE_QUEUE which will use the value from MERGE_QUEUE_TARGET_BRANCH if defined otherwise
# will fallback to BUILDKITE_BRANCH.
BUILDKITE_BRANCH_MERGE_QUEUE="${MERGE_QUEUE_TARGET_BRANCH:-${BUILDKITE_BRANCH:-}}"
export BUILDKITE_BRANCH_MERGE_QUEUE

if [[ "$MERGE_QUEUE_TARGET_BRANCH" ]]; then
  set_merge_queue_git_info
fi

BUILDKITE_AGENT_GCP_REGION=""
if [[ "$(curl -is metadata.google.internal || true)" ]]; then
  # projects/1003139005402/zones/us-central1-a -> us-central1-a -> us-central1
  BUILDKITE_AGENT_GCP_REGION=$(curl -sH Metadata-Flavor:Google http://metadata.google.internal/computeMetadata/v1/instance/zone | rev | cut -d'/' -f1 | cut -c3- | rev)
fi
export BUILDKITE_AGENT_GCP_REGION

CI_PROXY_CACHE_SUFFIX=""
if [[ "$BUILDKITE_AGENT_GCP_REGION" ]]; then
  CI_PROXY_CACHE_SUFFIX="/region/$BUILDKITE_AGENT_GCP_REGION"
fi

export GECKODRIVER_CDNURL="https://us-central1-elastic-kibana-184716.cloudfunctions.net/kibana-ci-proxy-cache$CI_PROXY_CACHE_SUFFIX"
export TEST_CHROMEDRIVER_MIRROR_URL="https://us-central1-elastic-kibana-184716.cloudfunctions.net/kibana-ci-proxy-cache$CI_PROXY_CACHE_SUFFIX/chrome-for-testing"
export CYPRESS_DOWNLOAD_MIRROR="https://us-central1-elastic-kibana-184716.cloudfunctions.net/kibana-ci-proxy-cache$CI_PROXY_CACHE_SUFFIX/cypress"

# Selenium Manager resolves chromedriver at FTR session creation. Its mirror setting applies to
# whichever driver it resolves, so webdriver.ts passes the mirror above only for chrome sessions
# and leaves geckodriver and msedgedriver on their defaults. Stop Selenium Manager pulling its own
# browser so a missing Chrome on the agent fails loudly instead of silently changing what we test.
export SE_AVOID_BROWSER_DOWNLOAD=true

export NODE_OPTIONS="--max-old-space-size=4096"

export FORCE_COLOR=1
export TEST_BROWSER_HEADLESS=1

export ELASTIC_APM_ENVIRONMENT=ci
export ELASTIC_APM_TRANSACTION_SAMPLE_RATE=0.01
export ELASTIC_APM_KIBANA_FRONTEND_ACTIVE=false

if is_pr; then
  if is_pr_with_label "ci:collect-apm"; then
    export ELASTIC_APM_ACTIVE=true
    export ELASTIC_APM_TRANSACTION_SAMPLE_RATE=1.0
    export ELASTIC_APM_CONTEXT_PROPAGATION_ONLY=false
    # set higher timeouts as # of requests can temporarily overwhelm APM Server
    export ELASTIC_APM_API_REQUEST_TIME=10s
    export ELASTIC_APM_SERVER_TIMEOUT=60s
    export ELASTIC_APM_KIBANA_FRONTEND_ACTIVE=true
  else
    export ELASTIC_APM_ACTIVE=true
    export ELASTIC_APM_CONTEXT_PROPAGATION_ONLY=true
  fi

  # value for security genai prompts evals
  if is_pr_with_label "ci:security-genai-run-evals-local-prompts"; then
    export IS_SECURITY_AI_PROMPT_TEST=true
  fi

  if is_pr_with_label "ci:ingest-test-logs"; then
    export CI_STATS_INGEST_TEST_LOGS=true
  fi
  
  export BUILD_URL="$BUILDKITE_BUILD_URL"

  set_git_merge_base

  # For backwards compatibility
  export PR_MERGE_BASE="$GITHUB_PR_MERGE_BASE"
  export PR_TARGET_BRANCH="$GITHUB_PR_TARGET_BRANCH"
else
  export ELASTIC_APM_ACTIVE=true
  export ELASTIC_APM_CONTEXT_PROPAGATION_ONLY=false
fi

# These are for backwards-compatibility
export GIT_COMMIT="${BUILDKITE_COMMIT:-}"
export GIT_BRANCH="${BUILDKITE_BRANCH:-}"

export FLEET_PACKAGE_REGISTRY_PORT=6104
export TEST_CORS_SERVER_PORT=6105

export GCS_UPLOAD_PREFIX=FAKE_UPLOAD_PREFIX # TODO remove the need for this

export KIBANA_BUILD_LOCATION="$WORKSPACE/kibana-build-xpack"

export DISABLE_BOOTSTRAP_VALIDATION=true

# Prevent Browserlist from logging on CI about outdated database versions
export BROWSERSLIST_IGNORE_OLD_DATA=true

# keys used to associate test group data in ci-stats with Jest execution order
export TEST_GROUP_TYPE_UNIT="Jest Unit Tests"
export TEST_GROUP_TYPE_INTEGRATION="Jest Integration Tests"
export TEST_GROUP_TYPE_FUNCTIONAL="Functional Tests"

# tells the gh command what our default repo is
export GH_REPO=github.com/elastic/kibana

if should_enable_fips; then
  ES_SECURITY_ENABLED=true
  export ES_SECURITY_ENABLED
  # used by FIPS agents to link FIPS OpenSSL modules
  export OPENSSL_MODULES=$HOME/openssl/lib/ossl-modules
  # Declares the FIPS test target attribute to Scout, so it can honor
  # '@limit/only-fips' / '@limit/except-fips' tags when distributing and running tests
  export SCOUT_TARGET_ATTRIBUTES=fips

  if [[ -f "$KIBANA_DIR/config/node.options" ]]; then
    echo -e '\n--enable-fips' >>"$KIBANA_DIR/config/node.options"
    echo "--openssl-config=$HOME/nodejs.cnf" >>"$KIBANA_DIR/config/node.options"
  fi

  if [[ -f "$KIBANA_DIR/config/kibana.yml" ]]; then
    echo -e '\nxpack.security.fipsMode.enabled: true' >>"$KIBANA_DIR/config/kibana.yml"
  fi
fi

