#!/usr/bin/env bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

echo "--- Workflow Step Schema Code Generation"

SCHEMA_CONFIG="src/platform/packages/private/kbn-workflow-step-schema-cli/integration_tests/jest.integration.config.js"
GENERATED_DIR="src/platform/packages/private/kbn-workflow-step-schema-cli/generated"
STEP_CONTRACTS_DIR="x-pack/platform/plugins/shared/workflows_extensions/contracts/steps"
SYNC_BRANCH_PREFIX="workflow_step_schema_sync"
SYNC_PIPELINE="kibana-workflow-step-schema-sync"
# The agent image's oasdiff (1.11.10) reports a change once per path through a recursive schema
# and classifies some breaking changes as warnings. The step contract check was built with this
# release, as connector_vendor_api_drift.sh pins its own. OASDIFF_BIN overrides it.
OASDIFF_RELEASE="1.39.0"
OASDIFF_SHA256="71a85930728f367a2086077b7ae1411319421549d18473a3e8258b6451520433"

# Only the sync PR (and the on-merge trigger that starts it) writes GENERATED_DIR;
# feature PRs never commit it, so concurrent PRs cannot conflict on it. Feature PRs
# do commit STEP_CONTRACTS_DIR: it has one file per step, so two PRs conflict when
# they change the same steps. A schema that several steps share is copied into each of
# their files (about 30 cases.* steps embed the case schema), so changing it touches
# all of them. The files are generated, so a conflict is resolved by taking either
# side: CI rewrites them. The merge queue keeps STEP_CONTRACTS_DIR in sync with the code;
# if it ever drifts on the target branch, the sync PR updates it too.
if [[ -n "${MERGE_QUEUE_TARGET_BRANCH:-}" ]]; then
  MODE="merge-queue"
elif [[ "${GITHUB_PR_OWNER:-}" == "elastic" && "${GITHUB_PR_BRANCH:-}" == "${SYNC_BRANCH_PREFIX}"* ]]; then
  MODE="sync-pr"
elif [[ "${BUILDKITE_PULL_REQUEST:-false}" != "false" ]]; then
  MODE="feature-pr"
else
  MODE="on-merge"
fi
echo "Mode: $MODE"

run_check() {
  node scripts/jest_integration --config "$SCHEMA_CONFIG"
}

has_changes() {
  [[ -n "$(git status --porcelain --untracked-files=all -- "$1")" ]]
}

discard_changes() {
  if git ls-files --error-unmatch -- "$1" >/dev/null 2>&1; then
    git checkout -- "$1"
  fi
  git clean -fdq -- "$1"
}

ensure_merge_base() {
  if ! git cat-file -e "${GITHUB_PR_MERGE_BASE}^{commit}" 2>/dev/null; then
    git fetch --quiet origin "$GITHUB_PR_MERGE_BASE"
  fi
}

# The check only runs oasdiff on the contracts of existing steps that changed, so most builds
# skip the download. The Checks step runs on amd64 agents.
install_oasdiff() {
  if [[ -n "${OASDIFF_BIN:-}" ]] ||
    git diff --quiet --diff-filter=M "$GITHUB_PR_MERGE_BASE" -- "$STEP_CONTRACTS_DIR"; then
    return 0
  fi
  echo "--- Install oasdiff $OASDIFF_RELEASE"
  local dir
  dir="$(mktemp -d)"
  curl --retry 8 -fsSL -o "$dir/oasdiff.tar.gz" \
    "https://github.com/oasdiff/oasdiff/releases/download/v${OASDIFF_RELEASE}/oasdiff_${OASDIFF_RELEASE}_linux_amd64.tar.gz" &&
    echo "$OASDIFF_SHA256  $dir/oasdiff.tar.gz" | sha256sum -c - &&
    tar -xzf "$dir/oasdiff.tar.gz" -C "$dir" oasdiff || return 1
  export OASDIFF_BIN="$dir/oasdiff"
}

# Compares the step contracts the jest test wrote with the ones at the merge base, and
# annotates the build with what changed. Fails on breaking changes the allowlist doesn't
# accept, unless called with `report-only`.
check_step_contracts() {
  local mode="${1:-enforce}" report status=0
  # Otherwise the check would use the agent image's oasdiff.
  if ! install_oasdiff; then
    echo "Could not install oasdiff $OASDIFF_RELEASE, so the step contracts weren't checked"
    [[ "$mode" == "report-only" ]] && return 0
    return 1
  fi
  echo "--- Check workflow step contracts for breaking changes"
  report="$(mktemp)"
  node scripts/check_workflow_step_contracts --base "$GITHUB_PR_MERGE_BASE" --report "$report" || status=$?
  if [[ -s "$report" ]]; then
    local style=info
    if [[ "$status" -ne 0 && "$mode" == "report-only" ]]; then
      style=warning
    elif [[ "$status" -ne 0 ]]; then
      style=error
    fi
    buildkite-agent annotate "$(cat "$report")" --style "$style" --context workflow-step-contracts || true
  fi
  if [[ "$mode" == "report-only" ]]; then
    return 0
  fi
  return "$status"
}

# Booting ES + Kibana is the flakiest part of this check; mirror
# capture_oas_snapshot.sh and retry before failing the lane.
retry 5 15 run_check

case "$MODE" in
  sync-pr)
    # The sync PR is the one place the artifact is meant to change. When it also updates
    # the step contracts, their changes are already on the target branch: report them, so
    # the build shows any breaking change that landed unchecked, but don't fail.
    ensure_merge_base
    check_step_contracts report-only
    check_for_changed_files "node scripts/jest_integration --config $SCHEMA_CONFIG" true
    ;;

  feature-pr)
    ensure_merge_base

    # Checked before the contracts are committed but enforced after, so the PR shows the
    # contract changes that the annotation lists.
    STEP_CONTRACTS_STATUS=0
    check_step_contracts || STEP_CONTRACTS_STATUS=$?

    if has_changes "$GENERATED_DIR"; then
      buildkite-agent annotate \
        "This PR changes the published workflow step schema. The schema is not committed here: the sync PR (\`[One Workflow] Update workflow step schema\`) updates it after merge." \
        --style info --context workflow-step-schema || true
    fi

    COMMIT_MESSAGE="Reset generated workflow step schema to the target branch (updated by the sync PR)"
    if has_changes "$STEP_CONTRACTS_DIR"; then
      COMMIT_MESSAGE="Update workflow step contracts"
    fi

    # Keep the PR's copy equal to its merge-base so only the target branch changes
    # the file and a later sync cannot conflict with this PR. This also undoes old
    # auto-commits and hand edits, once.
    git rm -rfq --ignore-unmatch -- "$GENERATED_DIR"
    git clean -fdq -- "$GENERATED_DIR"
    if git cat-file -e "${GITHUB_PR_MERGE_BASE}:${GENERATED_DIR}" 2>/dev/null; then
      git checkout "$GITHUB_PR_MERGE_BASE" -- "$GENERATED_DIR"
    fi
    check_for_changed_files "node scripts/jest_integration --config $SCHEMA_CONFIG" true "$COMMIT_MESSAGE"

    if [[ "$STEP_CONTRACTS_STATUS" -ne 0 ]]; then
      exit 1
    fi
    ;;

  merge-queue)
    # The queue branch is read-only and lands as tested: only run the guards. PRs compare
    # their step contracts with the target branch's, so those must match the code.
    if has_changes "$STEP_CONTRACTS_DIR"; then
      git status --porcelain --untracked-files=all -- "$STEP_CONTRACTS_DIR"
      buildkite-agent annotate \
        "The committed workflow step contracts don't match the registered steps, probably because another PR changed the same steps or a schema they share. Merge the target branch into the PR so its CI updates them." \
        --style error --context workflow-step-contracts || true
      exit 1
    fi
    discard_changes "$GENERATED_DIR"
    ;;

  on-merge)
    # The merge queue keeps the step contracts in sync with the code, so they only drift
    # when a merge skips it. Left as is, every PR would then commit the drift, and its check
    # would report those changes as the PR's own, so the sync PR updates them too.
    CONTRACTS_DRIFTED=false
    if has_changes "$STEP_CONTRACTS_DIR"; then
      CONTRACTS_DRIFTED=true
      echo "The workflow step contracts differ from the committed ones:"
      git status --porcelain --untracked-files=all -- "$STEP_CONTRACTS_DIR"
      buildkite-agent annotate \
        "The committed workflow step contracts don't match the registered steps, although the merge queue checks them. The sync PR (\`[One Workflow] Update workflow step schema\`) updates them, and its build lists the changes, in case a breaking one landed unchecked." \
        --style warning --context workflow-step-contracts || true
    fi

    if has_changes "$GENERATED_DIR" || [[ "$CONTRACTS_DRIFTED" == "true" ]]; then
      echo "--- The workflow step schema or contracts differ from the committed ones, triggering $SYNC_PIPELINE"
      buildkite-agent pipeline upload <<EOF
steps:
  - trigger: ${SYNC_PIPELINE}
    label: ':arrows_counterclockwise: Sync workflow step schema'
    async: true
    build:
      branch: ${BUILDKITE_BRANCH}
      commit: HEAD
      message: 'Workflow step schema drift detected on ${BUILDKITE_COMMIT}'
EOF
      discard_changes "$GENERATED_DIR"
      discard_changes "$STEP_CONTRACTS_DIR"
    fi
    ;;
esac
