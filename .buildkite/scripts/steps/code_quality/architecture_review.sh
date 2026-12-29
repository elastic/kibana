#!/usr/bin/env bash
# Starts a River session that reviews the code owned by @elastic/search-ml-ux, waits for it,
# then posts its report to the tracking issue and a summary to Slack.
# Signs in to River with this build's own OIDC token; River holds no secret for it.

set -euo pipefail

RIVER="https://river.kibana.dev"
SERVICE_ACCOUNT="kibana-search-ml-ux-architecture-review"
REPO="elastic/kibana"
TRACKING_REPO="elastic/kibana-team"
TRACKING_ISSUE="4720"
PR_LABELS="Team:Search & ML UX,release_note:skip,backport:skip"
PROMPT_FILE="$(dirname "${BASH_SOURCE[0]}")/architecture_review_prompt.md"
RUN_TIMEOUT_MINUTES="${ARCHITECTURE_REVIEW_TIMEOUT_MINUTES:-150}"
POLL_SECONDS=30
MAX_POLL_FAILURES=10
MAX_EARLIER_COMMENTS=8
MAX_EARLIER_CHARS=60000
TODAY="$(date -u +%Y-%m-%d)"

# River access tokens last 15 minutes, so each call signs in again.
river_token() {
  local oidc signin
  oidc="$(buildkite-agent oidc request-token --audience "$RIVER")"
  signin="$(curl -sS --fail-with-body "$RIVER/api/v1/token" \
    -d grant_type=urn:ietf:params:oauth:grant-type:token-exchange \
    -d subject_token_type=urn:ietf:params:oauth:token-type:jwt \
    --data-urlencode "subject_token=$oidc" \
    -d "service_account=$SERVICE_ACCOUNT")" || {
    echo "River sign-in failed: $signin" >&2
    return 1
  }
  jq -er .access_token <<<"$signin"
}

# river method path [curl args...]
river() {
  local method="$1" path="$2" token
  shift 2
  token="$(river_token)" || return
  curl -sS --fail-with-body -X "$method" \
    -H "Authorization: Bearer $token" \
    -H "Content-Type: application/json" \
    "$RIVER$path" "$@"
}

earlier_reports() {
  local comments reports
  comments="$(gh api --paginate "repos/$TRACKING_REPO/issues/$TRACKING_ISSUE/comments?per_page=100" --jq '.[]')" || return
  reports="$(jq -rs --argjson max "$MAX_EARLIER_COMMENTS" \
    '.[-$max:] | map("#### \(.created_at) by \(.user.login)\n\n\(.body)") | join("\n\n")' <<<"$comments")" || return
  if [ -z "$reports" ]; then
    echo "None yet: this is the first run."
    return
  fi
  # Keep the most recent text when the reports are too long for the prompt.
  if [ "${#reports}" -gt "$MAX_EARLIER_CHARS" ]; then
    reports="${reports: -$MAX_EARLIER_CHARS}"
  fi
  printf '%s' "$reports"
}

# build_prompt earlier_reports
build_prompt() {
  local template
  template="$(<"$PROMPT_FILE")"
  template="${template//\{\{DATE\}\}/$TODAY}"
  printf '%s\n%s\n' "$template" "$1"
}

# The message goes into generated pipeline YAML, where Buildkite also expands `$`.
slack_safe() {
  sed -e 's/[<>]//g' -e 's/\$/$$/g' -e '/^[[:space:]]*$/d' | head -n 8 | cut -c 1-300
}

# notify_slack message
notify_slack() {
  local message="$1" channel="${SLACK_NOTIFICATIONS_CHANNEL:-}"

  if [[ ! ("${ELASTIC_SLACK_NOTIFICATIONS_ENABLED:-}" =~ ^(1|true)$ || "${KIBANA_SLACK_NOTIFICATIONS_ENABLED:-}" =~ ^(1|true)$) || -z "$channel" ]]; then
    echo "Slack notifications disabled or no channel set, not posting:"
    echo "$message"
    return 0
  fi

  if [[ ! "$channel" =~ ^#[A-Za-z0-9_-]+$ ]]; then
    echo "Refusing to post: SLACK_NOTIFICATIONS_CHANNEL is not a plain channel name." >&2
    return 1
  fi

  # Build level notifications only fire for failed builds, so a no-op step posts this one.
  local notify_file
  notify_file="$(mktemp -t architecture-review-notify.XXXXXX.yml)"
  {
    echo 'steps:'
    echo '  - key: "architecture_review_notify"'
    echo '    label: ":slack: Architecture review summary"'
    echo "    command: \"echo 'Posted to Slack'\""
    echo '    agents:'
    echo '      image: family/kibana-minimal-ubuntu-2604'
    echo '      imageProject: elastic-images-prod'
    echo '      provider: gcp'
    echo '      machineType: n2-standard-2'
    echo '      preemptible: true'
    echo '      spotZones: asia-south2-a,asia-south2-b,asia-south2-c,northamerica-northeast2-a,northamerica-northeast2-b,northamerica-northeast2-c'
    echo '    notify:'
    echo '      - slack:'
    echo '          channels:'
    echo "            - \"$channel\""
    echo '          message: |'
    while IFS= read -r line; do
      echo "            ${line}"
    done <<<"$message"
    echo '        if: step.outcome == "passed"'
  } >"$notify_file"

  buildkite-agent pipeline upload "$notify_file"
  rm -f "$notify_file"
}

echo "--- Read the earlier reports"
# The agent's only memory, so a run without them would repeat rejected findings.
earlier="$(earlier_reports)" || {
  echo "Could not read the earlier reports from $TRACKING_REPO#$TRACKING_ISSUE." >&2
  exit 1
}

echo "--- Start the River session"
output_schema='{
  "type": "object",
  "properties": {
    "report": {"type": "string", "description": "The report, in Markdown."},
    "slackSummary": {"type": "string", "description": "Plain text, at most eight lines."}
  },
  "required": ["report", "slackSummary"],
  "additionalProperties": false
}'
request="$(jq -n --arg repo "$REPO" --arg prompt "$(build_prompt "$earlier")" --argjson schema "$output_schema" \
  '{repo: $repo, initialPrompt: $prompt, outputSchema: $schema, lifecycle: {idleTimeoutMinutes: 60}}')"
# The session is deleted when this job exits, so a retried job needs its own.
created="$(river POST /api/v1/sandboxes -H "Idempotency-Key: $BUILDKITE_JOB_ID" -d "$request")" || {
  echo "River refused the session: $created" >&2
  exit 1
}
sandbox_id="$(jq -er .sandbox.id <<<"$created")"
run_id="$(jq -er .sandbox.runId <<<"$created")"
echo "River session $sandbox_id, run $run_id"
buildkite-agent annotate --style info --context architecture-review \
  "River session \`$sandbox_id\` is reviewing the code owned by @elastic/search-ml-ux."

cleanup() {
  river DELETE "/api/v1/sandboxes/$sandbox_id" >/dev/null || echo "Could not delete River session $sandbox_id" >&2
}
trap cleanup EXIT

echo "--- Wait for the review"
deadline=$((SECONDS + RUN_TIMEOUT_MINUTES * 60))
state="queued"
run='{}'
poll_failures=0
while [ "$SECONDS" -lt "$deadline" ]; do
  if response="$(river GET "/api/v1/sandboxes/$sandbox_id/runs/$run_id")"; then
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
      echo "Could not read the run state $poll_failures times in a row, giving up: $response" >&2
      exit 1
    fi
    echo "Could not read the run state, trying again: $response" >&2
  fi
  sleep "$POLL_SECONDS"
done

case "$state" in
  succeeded | failed | cancelled) ;;
  *)
    echo "The run did not finish (state: $state); cancelling it."
    river POST "/api/v1/sandboxes/$sandbox_id/runs/$run_id/cancel" >/dev/null || true
    ;;
esac

echo "--- Publish the report"
report="$(jq -r '.run.result.output.report // empty' <<<"$run")"
if [ -z "$report" ]; then
  echo "The run ended in state '$state' without a report." >&2
  jq -r '.run.result.error // empty' <<<"$run" >&2
  exit 1
fi
summary="$(jq -r '.run.result.output.slackSummary // empty' <<<"$run" | slack_safe)"

pr_url="$(jq -r '.run.result.pullRequests[0].url // empty' <<<"$run")"
if [ -n "$pr_url" ]; then
  pr_line="$pr_url"
  gh pr edit "$pr_url" --add-label "$PR_LABELS" || echo "Could not label $pr_url" >&2
else
  pr_line="none this week"
fi

comment_file="$(mktemp -t architecture-review-comment.XXXXXX.md)"
{
  echo "## Weekly architecture review: $TODAY"
  echo
  echo "- **Draft PR:** $pr_line"
  echo "- **Build:** ${BUILDKITE_BUILD_URL:-unknown}"
  echo
  printf '%s\n' "$report"
} >"$comment_file"
comment_url="$(gh api "repos/$TRACKING_REPO/issues/$TRACKING_ISSUE/comments" -F "body=@$comment_file" --jq .html_url)"
rm -f "$comment_file"
echo "Report posted: $comment_url"
buildkite-agent annotate --style success --context architecture-review \
  "Report: $comment_url<br>Draft PR: $pr_line"

echo "--- Notify Slack"
slack_pr_line="Draft PR: none this week"
if [ -n "$pr_url" ]; then
  slack_pr_line="Draft PR: <$pr_url>"
fi
notify_slack "*Search & ML UX weekly architecture review*
${summary:-The run left no summary.}
Report: <$comment_url>
$slack_pr_line"

if [ "$state" != "succeeded" ]; then
  echo "The report was published, but the run ended in state '$state'." >&2
  exit 1
fi
