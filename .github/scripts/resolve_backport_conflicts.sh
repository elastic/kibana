#!/usr/bin/env bash
# Resolves the merge conflicts of failed backports with one River session per branch.

set -euo pipefail

RIVER="https://river.kibana.dev"
PROMPT="$(dirname "${BASH_SOURCE[0]}")/resolve_backport_conflicts_prompt.md"

# river path [curl args...]
river() {
  local path="$1" oidc token
  shift
  oidc="$(curl -fsS -H "Authorization: Bearer $ACTIONS_ID_TOKEN_REQUEST_TOKEN" \
    "$ACTIONS_ID_TOKEN_REQUEST_URL&audience=$RIVER" | jq -er .value)" || return
  echo "::add-mask::$oidc" >&2
  token="$(curl -fsS "$RIVER/api/v1/token" \
    -d grant_type=urn:ietf:params:oauth:grant-type:token-exchange \
    -d subject_token_type=urn:ietf:params:oauth:token-type:jwt \
    --data-urlencode "subject_token=$oidc" \
    -d service_account=kibana-backport | jq -er .access_token)" || return
  echo "::add-mask::$token" >&2
  curl -sS --fail-with-body \
    -H "Authorization: Bearer $token" -H "Content-Type: application/json" "$RIVER$path" "$@"
}

# backport_pr branch
backport_pr() {
  gh api -X GET "repos/$GITHUB_REPOSITORY/pulls" -f state=open -f base="$1" \
    -f head="$GITHUB_REPOSITORY_OWNER:backport/$1/pr-$PR_NUMBER" --jq '.[0].number // empty'
}

# request branch
request() {
  jq -n --arg target "$1" --arg backport "backport/$1/pr-$PR_NUMBER" --rawfile instructions "$PROMPT" '
    {
      sourcePullRequest: {
        number: (env.PR_NUMBER | tonumber),
        title: env.PR_TITLE,
        url: "https://github.com/\(env.GITHUB_REPOSITORY)/pull/\(env.PR_NUMBER)"
      },
      sourceBranch: env.SOURCE_BRANCH,
      mergeCommit: env.MERGE_COMMIT_SHA,
      targetBranch: $target,
      backportBranch: $backport
    } as $inputs
    | {
      repo: env.GITHUB_REPOSITORY,
      initialPrompt: ($instructions + ($inputs | tojson)),
      github: {
        primary: {
          repository: env.GITHUB_REPOSITORY,
          contents: {access: "write", branches: [$backport], forks: "none"},
          issues: {access: "read"},
          pullRequests: "write"
        }
      }
    }'
}

declare -A sandboxes runs
trap 'for id in "${sandboxes[@]}"; do river "/api/v1/sandboxes/$id" -X DELETE >/dev/null || true; done' EXIT

failed=0
sessions=""
mapfile -t branches < <(jq -r '.[]' <<<"$CONFLICTED_BRANCHES")
for branch in "${branches[@]}"; do
  if [[ ! "$branch" =~ ^[0-9A-Za-z._-]+$ ]]; then
    echo "Skipping '$branch': not a plain branch name." >&2
    failed=1
    continue
  fi
  if [ -n "$(backport_pr "$branch")" ]; then
    echo "Skipping $branch: an open backport pull request already exists."
    continue
  fi
  created="$(river /api/v1/sandboxes -d "$(request "$branch")")" || {
    echo "Could not start the River session for $branch: $(jq -r '.error | "\(.code): \(.message)"' <<<"$created" 2>/dev/null)" >&2
    sessions+=$'\n'"- \`$branch\`: could not start a session. A manual backport is needed."
    failed=1
    continue
  }
  sandboxes[$branch]="$(jq -er .sandbox.id <<<"$created")"
  runs[$branch]="$(jq -er .sandbox.runId <<<"$created")"
  sessions+=$'\n'"- \`$branch\`: $RIVER/session/${sandboxes[$branch]}"
done

if [ -n "$sessions" ]; then
  gh api "repos/$GITHUB_REPOSITORY/issues/$PR_NUMBER/comments" --silent \
    -f body="Resolving backport conflicts. Sessions (Elastic employees only):$sessions" || true
fi

# The sessions run in parallel, so one deadline covers them all.
deadline=$((SECONDS + 60 * 60))
for branch in "${!sandboxes[@]}"; do
  while :; do
    state="$(river "/api/v1/sandboxes/${sandboxes[$branch]}/runs/${runs[$branch]}" | jq -r '.run.state // empty')" || true
    echo "$branch: $state"
    case "$state" in
      succeeded | failed | cancelled | waitingForUser) break ;;
    esac
    [ "$SECONDS" -lt "$deadline" ] || break
    sleep 30
  done

  pr="$(backport_pr "$branch")" || true
  if [ "$state" = "succeeded" ] && [ -n "$pr" ]; then
    gh api "repos/$GITHUB_REPOSITORY/issues/$pr/labels" -f 'labels[]=backport' --silent || true
    gh api "repos/$GITHUB_REPOSITORY/issues/$pr/assignees" -f "assignees[]=$PR_AUTHOR" --silent || true
    echo "Resolved the backport conflicts for $branch: #$pr"
  else
    echo "::error::Could not resolve the backport conflicts for $branch (run state: ${state:-unknown}). A manual backport is needed."
    failed=1
  fi
done

exit "$failed"
