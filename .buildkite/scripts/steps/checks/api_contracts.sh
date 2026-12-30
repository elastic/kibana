#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

.buildkite/scripts/bootstrap.sh

echo --- Check API Contracts

# Pin branch matching semantics independently of the oasdiff version on the agent image.
if [[ -z "${OASDIFF_BIN:-}" ]]; then
  OASDIFF_RELEASE="1.46.0"
  OASDIFF_SHA256="f426537c8798109d096d2b72e63b02bfcc1de03f3b732c215032b872f76b39c9"
  oasdiff_dir="$(mktemp -d)"
  trap 'rm -rf "$oasdiff_dir"' EXIT
  curl --retry 8 -fsSL -o "$oasdiff_dir/oasdiff.tar.gz" \
    "https://github.com/oasdiff/oasdiff/releases/download/v${OASDIFF_RELEASE}/oasdiff_${OASDIFF_RELEASE}_linux_amd64.tar.gz"
  echo "$OASDIFF_SHA256  $oasdiff_dir/oasdiff.tar.gz" | sha256sum -c -
  tar -xzf "$oasdiff_dir/oasdiff.tar.gz" -C "$oasdiff_dir" oasdiff
  OASDIFF_BIN="$oasdiff_dir/oasdiff"
fi
export OASDIFF_BIN
"$OASDIFF_BIN" --version

BASE_BRANCH="${BUILDKITE_PULL_REQUEST_BASE_BRANCH:-main}"
MERGE_BASE_ARGS=()
if [[ -n "${GITHUB_PR_MERGE_BASE:-}" ]]; then
  MERGE_BASE_ARGS=(--mergeBase "$GITHUB_PR_MERGE_BASE")
fi

REPORT_DIR="packages/kbn-api-contracts/target/reports"
STACK_REPORT="$REPORT_DIR/stack-impact.json"
SERVERLESS_REPORT="$REPORT_DIR/serverless-impact.json"
rm -f "$STACK_REPORT" "$SERVERLESS_REPORT"

echo "Checking stack API contracts..."
node scripts/check_api_contracts.js \
  --distribution stack \
  --specPath oas_docs/output/kibana.yaml \
  --baseBranch "$BASE_BRANCH" \
  --reportPath "$STACK_REPORT" \
  "${MERGE_BASE_ARGS[@]+"${MERGE_BASE_ARGS[@]}"}" &
STACK_PID=$!

echo "Checking serverless API contracts..."
node scripts/check_api_contracts.js \
  --distribution serverless \
  --specPath oas_docs/output/kibana.serverless.yaml \
  --baseBranch "$BASE_BRANCH" \
  --reportPath "$SERVERLESS_REPORT" \
  "${MERGE_BASE_ARGS[@]+"${MERGE_BASE_ARGS[@]}"}" &
SERVERLESS_PID=$!

STACK_EXIT=0
SERVERLESS_EXIT=0
wait $STACK_PID || STACK_EXIT=$?
wait $SERVERLESS_PID || SERVERLESS_EXIT=$?

# Post the PR comment whenever there is a pull request, regardless of exit code.
# When both reports are empty, the notifier only updates an earlier comment and never
# posts a new one, so running it is always safe and decoupled from whether the check failed.
if [[ "${BUILDKITE_PULL_REQUEST:-false}" != "false" ]]; then
  echo --- Notify API owners
  node .buildkite/scripts/steps/checks/notify_api_contract_owners.ts \
    "$STACK_REPORT" "$SERVERLESS_REPORT" || echo "Warning: failed to post PR notification"
fi

# Fail the step if either distribution's check failed. Kept separate from the
# comment step above so a genuine failure no longer gates whether the comment runs.
if [ $STACK_EXIT -ne 0 ] || [ $SERVERLESS_EXIT -ne 0 ]; then
  exit 1
fi
