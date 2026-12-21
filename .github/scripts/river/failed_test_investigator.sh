#!/usr/bin/env bash
# Starts a River session that investigates one failed-test issue and tries to reproduce the
# failure, waits for it, and writes the outcome to the job summary.
#
# Shadow mode: the session can only read from GitHub and nothing is posted to the issue.
#
# The job summary and the log of a run in this repository are public, so they get only the
# classification, the confidence and the reproduction counts. The rest of the verdict (the
# comment, the labels, the notes and what the sandbox blocked) stays in the River session.
#
# In GitHub Actions the job signs in to River with its own OIDC token as the `kibana-ci` service
# account (the job needs `id-token: write`); River holds no secret for it. Outside Actions the
# script sends no token, which works for a person on the tailnet:
#
#   RIVER_URL=https://river.ts.kibana.dev ISSUE_NUMBER=123456 .github/scripts/river/failed_test_investigator.sh
#
# Environment: ISSUE_NUMBER (required), RIVER_URL, RIVER_MODEL, RIVER_REASONING_EFFORT,
# RUN_TIMEOUT_MINUTES, POLL_SECONDS, and RESULT_FILE, a path to also write the full verdict to
# when you run this on your own machine.

set -euo pipefail

: "${ISSUE_NUMBER:?ISSUE_NUMBER is required}"
if [[ ! "$ISSUE_NUMBER" =~ ^[1-9][0-9]*$ ]]; then
  echo "ISSUE_NUMBER must be a number, got '$ISSUE_NUMBER'." >&2
  exit 1
fi

RIVER_URL="${RIVER_URL:-https://river.kibana.dev}"
SERVICE_ACCOUNT="kibana-ci"
REPO="elastic/kibana"
# The model and effort the Failed Test Investigator workflow runs on, so that the verdicts compare.
RIVER_MODEL="${RIVER_MODEL:-anthropic/claude-opus-5.5}"
RIVER_REASONING_EFFORT="${RIVER_REASONING_EFFORT:-high}"
RUN_TIMEOUT_MINUTES="${RUN_TIMEOUT_MINUTES:-75}"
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

# Read-only GitHub access: the session reports what it would do instead of doing it.
request="$(jq -n --arg repo "$REPO" --arg prompt "$prompt" --arg model "$RIVER_MODEL" \
  --arg effort "$RIVER_REASONING_EFFORT" \
  --slurpfile schema "$here/failed_test_investigator_output_schema.json" '{
    repo: $repo,
    initialPrompt: $prompt,
    outputSchema: $schema[0],
    model: $model,
    reasoningEffort: $effort,
    github: {
      primary: {
        repository: $repo,
        contents: {access: "read"},
        issues: {access: "read"},
        pullRequests: "read"
      }
    }
  }')"

sign_in
# A retried job gets its own session.
idempotency_key="failed-test-investigator-$ISSUE_NUMBER-${GITHUB_RUN_ID:-local-$(date +%s)}-${GITHUB_RUN_ATTEMPT:-1}"
created="$(river POST /api/v1/sandboxes -H "Idempotency-Key: $idempotency_key" -d "$request")" || {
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
    # the error code only: the message is free text, which stays in the River session
    failed | cancelled) problem="The run ended in state \`$state\`$(jq -r '.run.result.error.code // empty | " (`\(.)`)"' <<<"$run")." ;;
    waitingForUser) problem="The agent stopped to ask a question, which nobody can answer here." ;;
    *) problem="The run was still \`$state\` after $RUN_TIMEOUT_MINUTES minutes." ;;
  esac
  {
    echo "### River investigation of [#$ISSUE_NUMBER]($issue_url) (shadow run)"
    echo
    echo "No verdict. $problem $session_link"
  } >>"$summary"
  echo "No verdict. $problem" >&2
  exit 1
fi

# Only the fields that the output schema limits to fixed values or numbers are public. The
# agent writes the others as free text, which stays in the River session.
jq -r --arg issue "$ISSUE_NUMBER" --arg issue_url "$issue_url" --arg session_link "$session_link" \
  --arg model "$RIVER_MODEL" --arg effort "$RIVER_REASONING_EFFORT" '
  .run.result.output
  | "### River investigation of [#\($issue)](\($issue_url)) (shadow run)",
    "",
    "Nothing was posted to the issue. The comment and the labels it would have posted are in the \($session_link). Ran on \($model) at \($effort) effort.",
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
