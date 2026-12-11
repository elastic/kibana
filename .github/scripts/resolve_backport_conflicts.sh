#!/usr/bin/env bash
# Resolves the merge conflicts of one failed backport with a River session.

set -euo pipefail

RIVER="https://river.kibana.dev"

if [[ ! "$TARGET_BRANCH" =~ ^[0-9A-Za-z._-]+$ ]]; then
  echo "Refusing to backport: '$TARGET_BRANCH' is not a plain branch name." >&2
  exit 1
fi
export BACKPORT_BRANCH="backport/$TARGET_BRANCH/pr-$PR_NUMBER"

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

backport_pr() {
  gh api -X GET "repos/$GITHUB_REPOSITORY/pulls" -f state=open -f base="$TARGET_BRANCH" \
    -f head="$GITHUB_REPOSITORY_OWNER:$BACKPORT_BRANCH" --jq '.[0].number // empty'
}

comment() {
  gh api "repos/$GITHUB_REPOSITORY/issues/$PR_NUMBER/comments" -f body="$1" --silent || true
}

if [ -n "$(backport_pr)" ]; then
  echo "An open backport to $TARGET_BRANCH already exists."
  exit 0
fi

# The inputs are appended as JSON to keep the title as data.
request="$(jq -n --rawfile instructions "$(dirname "${BASH_SOURCE[0]}")/resolve_backport_conflicts_prompt.md" '
  {
    sourcePullRequest: {
      number: (env.PR_NUMBER | tonumber),
      title: env.PR_TITLE,
      url: "https://github.com/\(env.GITHUB_REPOSITORY)/pull/\(env.PR_NUMBER)"
    },
    sourceBranch: env.SOURCE_BRANCH,
    mergeCommit: env.MERGE_COMMIT_SHA,
    targetBranch: env.TARGET_BRANCH,
    backportBranch: env.BACKPORT_BRANCH
  } as $inputs
  | {
    repo: env.GITHUB_REPOSITORY,
    initialPrompt: ($instructions + ($inputs | tojson)),
    github: {
      primary: {
        repository: env.GITHUB_REPOSITORY,
        contents: {access: "write", branches: [env.BACKPORT_BRANCH], forks: "none"},
        issues: {access: "write", create: false},
        pullRequests: "write"
      }
    }
  }')"
created="$(river /api/v1/sandboxes -d "$request")" || {
  echo "River refused the session: $(jq -r '.error | "\(.code): \(.message)"' <<<"$created" 2>/dev/null)" >&2
  comment "Could not start resolving the backport conflicts for \`$TARGET_BRANCH\`. A manual backport is needed."
  exit 1
}
sandbox_id="$(jq -er .sandbox.id <<<"$created")"
run_id="$(jq -er .sandbox.runId <<<"$created")"
session_url="$RIVER/session/$sandbox_id"
trap 'river "/api/v1/sandboxes/$sandbox_id" -X DELETE >/dev/null || true' EXIT
comment "Resolving backport conflicts for \`$TARGET_BRANCH\`. Check progress here: $session_url (Elastic employees only)"

deadline=$((SECONDS + 60 * 60))
while [ "$SECONDS" -lt "$deadline" ]; do
  state="$(river "/api/v1/sandboxes/$sandbox_id/runs/$run_id" | jq -r .run.state)" || true
  echo "run state: $state"
  case "$state" in
    succeeded | failed | cancelled | waitingForUser) break ;;
  esac
  sleep 30
done

pr="$(backport_pr)" || true
if [ "$state" = "succeeded" ] && [ -n "$pr" ]; then
  gh api "repos/$GITHUB_REPOSITORY/issues/$pr/labels" -f 'labels[]=backport' --silent || true
  gh api "repos/$GITHUB_REPOSITORY/issues/$pr/assignees" -f "assignees[]=$PR_AUTHOR" --silent || true
  comment "Resolved the backport conflicts for \`$TARGET_BRANCH\`: #$pr

An agent resolved the conflicts. Review the pull request carefully before merging."
  exit 0
fi

comment "Could not resolve the backport conflicts for \`$TARGET_BRANCH\`. A manual backport is needed.${pr:+ The agent opened #$pr, which may be incomplete.}

$session_url"
exit 1
