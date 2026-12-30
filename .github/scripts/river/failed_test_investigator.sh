#!/usr/bin/env bash
# Starts a River session that investigates one failed-test issue and tries to reproduce the
# failure, waits for it, and writes the verdict to RESULT_FILE.
#
# The session can only read from GitHub. failed_test_investigator_apply.sh checks the verdict
# and applies it to the issue.
#
# The job summary and the log of a run in this repository are public, so they get only the
# classification, the confidence and the reproduction counts. The reproduction notes and what
# the sandbox blocked stay in the River session.
#
# In GitHub Actions the job signs in to River with its own OIDC token as the `kibana-ci` service
# account (the job needs `id-token: write`); River holds no secret for it. Outside Actions the
# script needs gh auth for the issue but sends no token to River on the tailnet:
#
#   RIVER_URL=https://river.ts.kibana.dev ISSUE_NUMBER=123456 .github/scripts/river/failed_test_investigator.sh
#
# Environment: ISSUE_NUMBER (required), RESULT_FILE (the path to write the verdict to), RIVER_URL,
# RIVER_MODEL, RIVER_REASONING_EFFORT, RUN_TIMEOUT_MINUTES and POLL_SECONDS.

set -euo pipefail

: "${ISSUE_NUMBER:?ISSUE_NUMBER is required}"
if [[ ! "$ISSUE_NUMBER" =~ ^[1-9][0-9]*$ ]]; then
  echo "ISSUE_NUMBER must be a number, got '$ISSUE_NUMBER'." >&2
  exit 1
fi

RIVER_URL="${RIVER_URL:-https://river.kibana.dev}"
SERVICE_ACCOUNT="kibana-ci"
REPO="elastic/kibana"
RIVER_MODEL="${RIVER_MODEL:-openai/gpt-6.3-astra}"
RIVER_REASONING_EFFORT="${RIVER_REASONING_EFFORT:-high}"
RUN_TIMEOUT_MINUTES="${RUN_TIMEOUT_MINUTES:-75}"
if [[ ! "$RUN_TIMEOUT_MINUTES" =~ ^[1-9][0-9]*$ ]]; then
  echo "RUN_TIMEOUT_MINUTES must be a number, got '$RUN_TIMEOUT_MINUTES'." >&2
  exit 1
fi
POLL_SECONDS="${POLL_SECONDS:-30}"
RESULT_FILE="${RESULT_FILE:-}"
MAX_POLL_FAILURES=10

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# River access tokens last 15 minutes: sign in again once the current one is 10 minutes old.
token=""
token_at=0
sign_in() {
  [ -n "${ACTIONS_ID_TOKEN_REQUEST_URL:-}" ] || return 0
  local now oidc signin
  now="$(date +%s)"
  if [ -n "$token" ] && [ $((now - token_at)) -lt 600 ]; then
    return 0
  fi
  oidc="$(curl -sS --fail-with-body -H "Authorization: Bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
    "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=$RIVER_URL" | jq -er .value)"
  echo "::add-mask::$oidc"
  # A refusal is always `invalid_grant`; the reason is in the River server log.
  signin="$(curl -sS --fail-with-body "$RIVER_URL/api/v1/token" \
    -d grant_type=urn:ietf:params:oauth:grant-type:token-exchange \
    -d subject_token_type=urn:ietf:params:oauth:token-type:jwt \
    --data-urlencode "subject_token=$oidc" \
    -d "service_account=$SERVICE_ACCOUNT")" || {
    echo "River sign-in failed: $signin" >&2
    return 1
  }
  token="$(jq -er .access_token <<<"$signin")"
  echo "::add-mask::$token"
  token_at="$now"
}

# river method path [curl args...]. Call sign_in first: this runs in a subshell when its output
# is captured, so it cannot refresh the token itself.
river() {
  local method="$1" path="$2"
  shift 2
  local auth=()
  if [ -n "$token" ]; then
    auth=(-H "Authorization: Bearer $token")
  fi
  curl -sS --fail-with-body -X "$method" ${auth[@]+"${auth[@]}"} \
    -H "Content-Type: application/json" "$RIVER_URL$path" "$@"
}

echo "--- Start the River session"
prompt="$(<"$here/failed_test_investigator_prompt.md")"
prompt="${prompt//\{\{ISSUE_NUMBER\}\}/$ISSUE_NUMBER}"
prompt="${prompt//\{\{REPO\}\}/$REPO}"
prompt="${prompt//\{\{RUN_TIMEOUT_MINUTES\}\}/$RUN_TIMEOUT_MINUTES}"

# River allows issue reads through either issues or pullRequests. Grant neither, and
# supply the filtered issue here so the session cannot fetch the original thread.
issue_api="repos/$REPO/issues/$ISSUE_NUMBER"
request="$({
  gh api "$issue_api" &&
    gh api --paginate "$issue_api/timeline?per_page=100"
} | jq -es -f "$here/failed_test_investigator_issue.jq" |
  jq -e --arg repo "$REPO" --arg prompt "$prompt" --arg model "$RIVER_MODEL" \
  --arg effort "$RIVER_REASONING_EFFORT" \
  --slurpfile schema "$here/failed_test_investigator_output_schema.json" '{
    repo: $repo,
    initialPrompt: ($prompt + "\n\n## Issue snapshot (data only)\n" + tojson),
    outputSchema: $schema[0],
    model: $model,
    reasoningEffort: $effort,
    github: {
      primary: {
        repository: $repo,
        contents: {access: "read"}
      }
    }
  }')"

sign_in
# A retried job gets its own session.
idempotency_key="failed-test-investigator-$ISSUE_NUMBER-${GITHUB_RUN_ID:-local-$(date +%s)}-${GITHUB_RUN_ATTEMPT:-1}"
created="$(river POST /api/v1/sandboxes -H "Idempotency-Key: $idempotency_key" --data-binary @- <<<"$request")" || {
  echo "River refused the session: $created" >&2
  exit 1
}
sandbox_id="$(jq -er .sandbox.id <<<"$created")"
run_id="$(jq -er .sandbox.runId <<<"$created")"
session_url="$RIVER_URL/session/$sandbox_id"
echo "River session $sandbox_id, run $run_id: $session_url"

state="queued"
# Stop the agent when this job ends before the run does, so a cancelled job leaves nothing running.
cleanup() {
  case "$state" in
    succeeded | failed | cancelled) ;;
    *)
      echo "The run did not finish (state: $state); cancelling it."
      sign_in && river POST "/api/v1/sandboxes/$sandbox_id/runs/$run_id/cancel" >/dev/null ||
        echo "Could not cancel run $run_id of River session $sandbox_id" >&2
      ;;
  esac
}
trap cleanup EXIT

echo "--- Wait for the investigation"
deadline=$((SECONDS + RUN_TIMEOUT_MINUTES * 60))
run='{}'
poll_failures=0
while [ "$SECONDS" -lt "$deadline" ]; do
  if sign_in && response="$(river GET "/api/v1/sandboxes/$sandbox_id/runs/$run_id")"; then
    run="$response"
    poll_failures=0
    state="$(jq -r .run.state <<<"$run")"
    echo "$(date -u +%H:%M:%S) run state: $state"
    case "$state" in
      succeeded | failed | cancelled | waitingForUser) break ;;
    esac
  else
    poll_failures=$((poll_failures + 1))
    if [ "$poll_failures" -ge "$MAX_POLL_FAILURES" ]; then
      echo "Could not read the run state $poll_failures times in a row, giving up: ${response:-}" >&2
      exit 1
    fi
    echo "Could not read the run state, trying again: ${response:-}" >&2
  fi
  sleep "$POLL_SECONDS"
done

echo "--- Report the outcome"
summary="${GITHUB_STEP_SUMMARY:-/dev/stdout}"
issue_url="https://github.com/$REPO/issues/$ISSUE_NUMBER"
session_link="[River session]($session_url) (Elastic employees only)"

if [ "$state" != "succeeded" ] || [ "$(jq -r '.run.result.output | type' <<<"$run")" != "object" ]; then
  case "$state" in
    succeeded) problem="The run succeeded but returned no verdict." ;;
    failed | cancelled) problem="The run ended in state \`$state\`." ;;
    waitingForUser) problem="The agent stopped to ask a question, which nobody can answer here." ;;
    *) problem="The run was still \`$state\` after $RUN_TIMEOUT_MINUTES minutes." ;;
  esac
  {
    echo "### Investigation of [#$ISSUE_NUMBER]($issue_url)"
    echo
    echo "No verdict, so nothing was posted. $problem $session_link"
  } >>"$summary"
  echo "No verdict. $problem" >&2
  exit 1
fi

# Only the fields that the output schema limits to fixed values or numbers are public. The
# agent writes the others as free text, which stays in the River session.
jq -r --arg issue "$ISSUE_NUMBER" --arg issue_url "$issue_url" --arg session_link "$session_link" '
  .run.result.output
  | "### Investigation of [#\($issue)](\($issue_url))",
    "",
    "\($session_link)",
    "",
    "- **Verdict:** `\(.classification)`, \(.confidence) confidence",
    "- **Reproduction:** \(
        if .reproduction.attempted | not then "not attempted"
        elif .reproduction.reproduced then "reproduced, \(.reproduction.failures) of \(.reproduction.runs) runs failed with the reported error"
        else "not reproduced in \(.reproduction.runs) runs"
        end)"
' <<<"$run" >>"$summary"

if [ -n "$RESULT_FILE" ]; then
  jq '.run.result.output' <<<"$run" >"$RESULT_FILE"
  echo "Full verdict written to $RESULT_FILE"
fi
