#!/usr/bin/env bash
set -euo pipefail

# Compares the connectors' committed vendor_api artifacts with the vendors' latest specs, and with
# the newer versions their vendors name (`node scripts/connector_vendor_api --drift`), files or
# updates a GitHub issue per connector that needs one and closes those of connectors healthy
# again (`--surface`), and refreshes the artifacts of connectors with only non-breaking changes in
# a single bot PR, which also moves sources to a newer version the connector passes against,
# unless the connector sends that version itself (such as Azure's api-version): those get an
# issue, as moving them changes what the connector calls.
#
# It also reads how spec connectors fail in production (`--runtime-signal`), from the metrics on
# the Overview cluster, and `--surface` judges both reports: an issue opens on either one's
# findings and closes only when both are healthy. The runtime check needs OVERVIEW_CLOUD_ID and
# OVERVIEW_CLUSTER_API_KEY (a read-only key); without them, or when checking one connector, the
# step surfaces drift alone. A runtime check that fails never fails the step: an unavailable report
# leaves the issues as they are. The report is uploaded either way, so the thresholds can be tuned
# against it, but it only reaches the issues when CONNECTOR_VENDOR_API_SURFACE_RUNTIME is "true".
#
# It also uploads a coverage report (`--coverage`) describing every connector in the repo, so
# what the drift check covers can be read against what exists.
#
# CONNECTOR_VENDOR_API_CONNECTOR checks one connector (a metadata.id) instead of all of them.
# CONNECTOR_VENDOR_API_GITHUB_REPO selects the mode:
#   - empty: dry run against elastic/kibana, the issues are read and the would-be writes logged,
#     nothing is written and no PR is opened;
#   - a sandbox repository: issues are filed there, no PR is opened;
#   - elastic/kibana: live, issues and the refresh PR.
# CONNECTOR_VENDOR_API_SURFACE_RUNTIME=true lets the runtime findings open and close issues; off by
# default, so none reach a public issue before the thresholds are tuned.
# GITHUB_TOKEN (kibanamachine) comes from Vault via .buildkite/scripts/common/setup_job_env.sh.

source .buildkite/scripts/common/util.sh

cd "${KIBANA_DIR:-$(pwd)}"

CONNECTOR="${CONNECTOR_VENDOR_API_CONNECTOR:-}"
TARGET_REPO="${CONNECTOR_VENDOR_API_GITHUB_REPO:-}"
SURFACE_RUNTIME="${CONNECTOR_VENDOR_API_SURFACE_RUNTIME:-false}"

REPORT_DIR="target/connector_vendor_api"
REPORT_PATH="$REPORT_DIR/drift.json"
SUMMARY_PATH="$REPORT_DIR/drift_summary.json"
COVERAGE_PATH="$REPORT_DIR/coverage.json"
RUNTIME_PATH="$REPORT_DIR/runtime.json"
SPECS_DIR="src/platform/packages/shared/kbn-connector-specs/src/specs"
REFRESH_BRANCH="connector-vendor-api-refresh"
REFRESH_TITLE="[Connector validation] Refresh vendor API artifacts"
ISSUE_LABEL="connector-validation"

if [[ -z "$TARGET_REPO" ]]; then
  MODE="dry run"
  GITHUB_REPO="elastic/kibana"
  DRY_RUN_ARGS=(--dry-run)
elif [[ "$TARGET_REPO" == "elastic/kibana" ]]; then
  MODE="live"
  GITHUB_REPO="$TARGET_REPO"
  DRY_RUN_ARGS=()
else
  MODE="sandbox"
  GITHUB_REPO="$TARGET_REPO"
  DRY_RUN_ARGS=()
fi

# The agent image's oasdiff (1.11.10, also used by @kbn/api-contracts) reports a change once per
# path through a recursive schema, which runs to over 50 MB for PostHog and SharePoint Online, and
# it classifies some changes more leniently (a new response enum value is only a warning). The
# check was built with 1.37.0, so the step installs that release. OASDIFF_BIN overrides it.
OASDIFF_RELEASE="1.37.0"
OASDIFF_SHA256="eac87307d31d08c36800c58a409c247f1c5db37fbb72e2544402f22a87cbca3c"
if [[ -z "${OASDIFF_BIN:-}" ]]; then
  echo "--- Install oasdiff $OASDIFF_RELEASE"
  oasdiff_dir="$(mktemp -d)"
  # The step runs on amd64 agents (n2-standard-4)
  curl --retry 8 -fsSL -o "$oasdiff_dir/oasdiff.tar.gz" \
    "https://github.com/oasdiff/oasdiff/releases/download/v${OASDIFF_RELEASE}/oasdiff_${OASDIFF_RELEASE}_linux_amd64.tar.gz"
  echo "$OASDIFF_SHA256  $oasdiff_dir/oasdiff.tar.gz" | sha256sum -c -
  tar -xzf "$oasdiff_dir/oasdiff.tar.gz" -C "$oasdiff_dir" oasdiff
  OASDIFF_BIN="$oasdiff_dir/oasdiff"
fi
export OASDIFF_BIN

# Without oasdiff every changed spec is unclassified, and gets an issue
if ! command -v "$OASDIFF_BIN" > /dev/null; then
  echo "oasdiff ($OASDIFF_BIN) is not available"
  exit 1
fi
OASDIFF_VERSION="$("$OASDIFF_BIN" --version 2>&1 | head -n 1)"
echo "Using $OASDIFF_VERSION"

echo "--- Bootstrap Kibana"
# The step only runs Node scripts; skip building the dev-mode shared webpack bundles
export KBN_BOOTSTRAP_NO_PREBUILT=true
.buildkite/scripts/bootstrap.sh

# The check loads every source's full vendor spec, and one Microsoft Graph connector alone peaks
# at about 5.5 GB, above the 4 GB CI sets for every job. The agent has 16 GB. The last
# --max-old-space-size wins, so this overrides the CI default without dropping other options.
export NODE_OPTIONS="${NODE_OPTIONS:-} --max-old-space-size=8192"

# Coverage reads the committed artifacts only: no vendor is fetched and no spec is loaded, so
# it costs seconds and cannot fail on a vendor being down. It runs before the drift check so
# the report is uploaded even when that fails, as it did in the runs that ran out of heap and
# left the build with no artifacts at all. It describes every connector in the repo, including
# the ones the drift check never looks at, which is what makes it a coverage denominator.
# A failure of its own fails the step at the end, but doesn't stop the drift check.
exit_code=0
echo "--- Report connector coverage"
if node scripts/connector_vendor_api --coverage --json --report "$COVERAGE_PATH"; then
  buildkite-agent artifact upload "$COVERAGE_PATH" || exit_code=1
else
  echo "The coverage report failed; checking drift without it"
  exit_code=1
fi

# Before the drift check, which loads every vendor spec and can run out of heap, so the runtime
# report is there for the build even then. It reads metrics only: no vendor is called.
if [[ -n "$CONNECTOR" ]]; then
  echo "Not reading runtime failures in a run of only $CONNECTOR"
elif [[ -z "${OVERVIEW_CLOUD_ID:-}" || -z "${OVERVIEW_CLUSTER_API_KEY:-}" ]]; then
  echo "OVERVIEW_CLOUD_ID or OVERVIEW_CLUSTER_API_KEY is not set; surfacing drift alone"
else
  echo "--- Read connector runtime failures"
  if node scripts/connector_vendor_api --runtime-signal --report "$RUNTIME_PATH"; then
    buildkite-agent artifact upload "$RUNTIME_PATH" ||
      echo "Uploading the runtime report failed; continuing with the drift check"
    if [[ "$SURFACE_RUNTIME" != "true" ]]; then
      # --surface reads this path by default, so set the report aside to keep it out of the issues
      echo "Runtime findings are not surfaced: CONNECTOR_VENDOR_API_SURFACE_RUNTIME is not \"true\""
      mv "$RUNTIME_PATH" "$REPORT_DIR/runtime_not_surfaced.json"
    fi
  else
    echo "The runtime check failed; surfacing drift alone"
  fi
fi

echo "+++ Detect vendor API drift"
drift_args=(--drift --report "$REPORT_PATH")
if [[ -n "$CONNECTOR" ]]; then
  drift_args+=(--connector "$CONNECTOR")
fi
node scripts/connector_vendor_api "${drift_args[@]}"
buildkite-agent artifact upload "$REPORT_PATH"

if [[ "$MODE" != "dry run" ]]; then
  # Later runs find their issues by this label (DRIFT_ISSUE_LABEL in surface_drift.ts)
  if ! gh api "repos/$GITHUB_REPO/labels/$ISSUE_LABEL" > /dev/null 2>&1; then
    gh label create "$ISSUE_LABEL" --repo "$GITHUB_REPO" --description "Filed by the connector vendor API drift pipeline"
  fi
fi

echo "+++ Surface drift in $GITHUB_REPO ($MODE)"
surface_args=(--surface --report "$REPORT_PATH" --summary "$SUMMARY_PATH" --github-repo "$GITHUB_REPO")
# Only when this run wrote one and runtime findings are opted in; without it surfacing judges
# drift alone
if [[ -f "$RUNTIME_PATH" ]]; then
  surface_args+=(--runtime-report "$RUNTIME_PATH")
fi
if [[ ${#DRY_RUN_ARGS[@]} -gt 0 ]]; then
  surface_args+=("${DRY_RUN_ARGS[@]}")
fi
# Fails after handling every connector when the check or a GitHub write failed for one;
# annotate first, then fail the step
node scripts/connector_vendor_api "${surface_args[@]}" || exit_code=$?
if [[ ! -f "$SUMMARY_PATH" ]]; then
  echo "No summary was written, surfacing failed before handling any connector"
  exit "$exit_code"
fi
buildkite-agent artifact upload "$SUMMARY_PATH"

refresh_pr=""
mapfile -t refresh_connectors < <(jq -r '.refresh[]' "$SUMMARY_PATH")
if [[ ${#refresh_connectors[@]} -gt 0 ]]; then
  echo "+++ Refresh the artifacts of ${refresh_connectors[*]}"
  # The PR description is rendered from how each refresh went
  body_args=(--refresh-pr-body "$REPORT_DIR/refresh_pr_body.md" --report "$REPORT_PATH")
  # Each refresh is staged, so a failing one is undone without undoing the others
  for connector in "${refresh_connectors[@]}"; do
    # `--source name=url` for each source moving to a newer version the connector passes against
    mapfile -t move_args < <(jq -r --arg connector "$connector" \
      '.adopt[$connector] // {} | to_entries[] | "--source", "\(.key)=\(.value)"' "$SUMMARY_PATH")
    if node scripts/connector_vendor_api --connector "$connector" --refresh ${move_args[@]+"${move_args[@]}"}; then
      git add -- "$SPECS_DIR"
    else
      git checkout -- "$SPECS_DIR"
      git clean -fdq -- "$SPECS_DIR"
      exit_code=1
      # A connector that failed to move to a newer version still refreshes the version it has
      if [[ ${#move_args[@]} -gt 0 ]] && node scripts/connector_vendor_api --connector "$connector" --refresh; then
        echo "Moving $connector to the newer version failed; the PR refreshes its current version"
        git add -- "$SPECS_DIR"
        body_args+=(--not-moved "$connector")
      else
        echo "Refreshing $connector failed, leaving it out of the PR"
        git checkout -- "$SPECS_DIR"
        git clean -fdq -- "$SPECS_DIR"
        body_args+=(--left-out "$connector")
      fi
    fi
  done

  if git diff --cached --quiet -- "$SPECS_DIR"; then
    echo "The refresh changed no artifacts"
  elif [[ "$MODE" != "live" ]]; then
    echo "Not opening the refresh PR in a $MODE; it would change:"
    git diff --cached --stat -- "$SPECS_DIR"
  elif [[ -n "$CONNECTOR" ]]; then
    # The PR covers every connector; rebuilding it from one would drop the others
    echo "Not updating the refresh PR from a run of only $CONNECTOR; it would change:"
    git diff --cached --stat -- "$SPECS_DIR"
  else
    git config --global user.name kibanamachine
    git config --global user.email '42973632+kibanamachine@users.noreply.github.com'
    node scripts/connector_vendor_api "${body_args[@]}"

    # The update-connector fixer's firewall allowlist is generated from the manifests' spec URLs, and
    # gh-aw compiles it into the lock file. A new or moved spec URL changes it, and the PR's lock
    # validation fails until both are regenerated, so regenerate them here, with the pinned gh-aw.
    FIXER_WORKFLOW=".github/workflows/update-connector-fixer.md"
    FIXER_FILES=("$FIXER_WORKFLOW" .github/workflows/update-connector-fixer.lock.yml .github/aw/actions-lock.json)
    fixer_staged="false"
    if [[ -f "$FIXER_WORKFLOW" ]]; then
      node .github/scripts/connector_spec_hosts.js --write "$FIXER_WORKFLOW"
    fi
    if [[ -f "$FIXER_WORKFLOW" ]] && ! git diff --quiet -- "$FIXER_WORKFLOW"; then
      echo "--- Recompile the update-connector fixer workflow, its allowed hosts changed"
      if node scripts/ensure_gh_aw_version.js && gh aw compile update-connector-fixer --no-check-update; then
        git add -- "${FIXER_FILES[@]}"
        fixer_staged="true"
      else
        # Leave both out so they stay in sync with each other; the PR's lock validation reports the
        # stale hosts, and the build is marked failed
        echo "Recompiling the update-connector fixer failed, leaving its allowed hosts out of the PR"
        git checkout -- "${FIXER_FILES[@]}"
        exit_code=1
      fi
    fi

    # One bot PR, rebuilt from main on every run
    git checkout -B "$REFRESH_BRANCH"
    git commit -m "$REFRESH_TITLE" -m "Generated by the connector vendor API drift pipeline: $BUILDKITE_BUILD_URL"
    if ! git push --force origin "$REFRESH_BRANCH"; then
      if [[ "$fixer_staged" != "true" ]]; then
        exit 1
      fi
      # GitHub rejects a push that changes .github/workflows/ from a token without the `workflow`
      # scope, which would otherwise lose the artifacts too: push them without the fixer's files.
      echo "Pushing with the update-connector fixer's files failed; pushing the artifacts without them"
      git reset --soft HEAD~1
      git reset -q -- "${FIXER_FILES[@]}"
      git checkout -- "${FIXER_FILES[@]}"
      git commit -m "$REFRESH_TITLE" -m "Generated by the connector vendor API drift pipeline: $BUILDKITE_BUILD_URL"
      git push --force origin "$REFRESH_BRANCH"
      exit_code=1
    fi

    open_pr_number="$(gh pr list --repo "$GITHUB_REPO" --head "$REFRESH_BRANCH" --state open --json number -q '.[0].number')"
    if [[ -n "$open_pr_number" ]]; then
      # Through the REST API: `gh pr edit` also queries the token's org membership, which needs
      # the read:org scope the kibanamachine token doesn't have
      refresh_pr="$(gh api --method PATCH "repos/$GITHUB_REPO/pulls/$open_pr_number" \
        -F "body=@$REPORT_DIR/refresh_pr_body.md" -q '.html_url')"
    else
      refresh_pr="$(gh pr create \
        --repo "$GITHUB_REPO" \
        --base main \
        --head "$REFRESH_BRANCH" \
        --title "$REFRESH_TITLE" \
        --body-file "$REPORT_DIR/refresh_pr_body.md" \
        --label 'release_note:skip' \
        --label 'backport:skip')"
    fi
  fi
fi

# With nothing to refresh, an earlier PR's artifacts are outdated and shouldn't be merged. A run of
# one connector or a run with failures doesn't know that about every connector.
if [[ "$MODE" == "live" && -z "$CONNECTOR" && "$exit_code" == "0" && -z "$refresh_pr" ]]; then
  stale_pr="$(gh pr list --repo "$GITHUB_REPO" --head "$REFRESH_BRANCH" --state open --json url -q '.[0].url')"
  if [[ -n "$stale_pr" ]]; then
    echo "Closing the outdated refresh PR $stale_pr"
    gh pr close "$stale_pr" --comment "The drift check found nothing left to refresh: $BUILDKITE_BUILD_URL"
  fi
fi

echo "--- Annotate build"
style="success"
if [[ "$MODE" == "dry run" ]]; then
  style="info"
fi
if [[ "$exit_code" != "0" ]]; then
  style="error"
fi
{
  echo "Vendor API drift in \`${GITHUB_REPO}\` (${MODE}, ${OASDIFF_VERSION}):"
  echo
  jq -r '.actions[]
    | "- `\(.connector)`: \(.action)"
      + (if .issue then " [#\(.issue.number)](\(.issue.url))" else "" end)
      + (if .error then ": \(.error)" else "" end)' "$SUMMARY_PATH"
  if [[ -n "$refresh_pr" ]]; then
    echo
    echo "Refresh PR: $refresh_pr"
  fi
  # Recorded, exempt and unrecorded connectors, and tracked and total actions per connector
  jq -r '.coverageAnnotation // empty | "\n" + .' "$SUMMARY_PATH"
  echo
  echo "Report: <a href=\"artifact://${REPORT_PATH}\">${REPORT_PATH}</a>"
} | buildkite-agent annotate --style "$style" --context connector-vendor-api-drift

exit "$exit_code"
