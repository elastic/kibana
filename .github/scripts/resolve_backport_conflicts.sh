#!/usr/bin/env bash
# Resolves the merge conflicts of failed backports with one River session.

set -euo pipefail

RIVER="https://river.kibana.dev"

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

permission="$(gh api "repos/$GITHUB_REPOSITORY/collaborators/$PR_AUTHOR/permission" --jq '.permission, .role_name' || true)"
if ! grep -qxE 'admin|maintain|write' <<<"$permission"; then
  echo "::error::Could not confirm that $PR_AUTHOR has write access to $GITHUB_REPOSITORY."
  exit 1
fi

failed=0
branches=()
while read -r branch; do
  if [[ ! "$branch" =~ ^[0-9A-Za-z][0-9A-Za-z._-]*$ ]]; then
    echo "Skipping '$branch': not a plain branch name." >&2
    failed=1
  elif [ -n "$(backport_pr "$branch")" ]; then
    echo "Skipping $branch: an open backport pull request already exists."
  else
    branches+=("$branch")
  fi
done < <(jq -r '.[]' <<<"$CONFLICTED_BRANCHES")
[ "${#branches[@]}" -gt 0 ] || exit "$failed"

request="$(jq -n --rawfile instructions "$(dirname "${BASH_SOURCE[0]}")/resolve_backport_conflicts_prompt.md" '
  ($ARGS.positional | map({targetBranch: ., backportBranch: "backport/\(.)/pr-\(env.PR_NUMBER)"})) as $backports
  | {
    sourcePullRequest: {
      number: (env.PR_NUMBER | tonumber),
      title: env.PR_TITLE,
      url: "https://github.com/\(env.GITHUB_REPOSITORY)/pull/\(env.PR_NUMBER)"
    },
    sourceBranch: env.SOURCE_BRANCH,
    mergeCommit: env.MERGE_COMMIT_SHA,
    backports: $backports
  } as $inputs
  | {
    repo: env.GITHUB_REPOSITORY,
    initialPrompt: ($instructions + ($inputs | tojson)),
    github: {
      primary: {
        repository: env.GITHUB_REPOSITORY,
        contents: {access: "write", branches: ($backports | map(.backportBranch)), forks: "none"},
        issues: {access: "read"},
        pullRequests: "write"
      }
    }
  }' --args "${branches[@]}")"
created="$(river /api/v1/sandboxes -d "$request")" || {
  echo "::error::Could not start the River session: $(jq -r '.error | "\(.code): \(.message)"' <<<"$created" 2>/dev/null)"
  exit 1
}
sandbox_id="$(jq -er .sandbox.id <<<"$created")"
trap 'river "/api/v1/sandboxes/$sandbox_id" -X DELETE >/dev/null || true' EXIT
run_id="$(jq -er .sandbox.runId <<<"$created")"
gh api "repos/$GITHUB_REPOSITORY/issues/$PR_NUMBER/comments" --silent \
  -f body="Resolving backport conflicts for ${branches[*]}. Check progress here: $RIVER/session/$sandbox_id (Elastic employees only)" || true

while [ "$SECONDS" -lt 3600 ]; do
  state="$(river "/api/v1/sandboxes/$sandbox_id/runs/$run_id" | jq -r '.run.state // empty')" || true
  echo "run state: $state"
  case "$state" in
    succeeded | failed | cancelled | waitingForUser) break ;;
  esac
  sleep 30
done

for branch in "${branches[@]}"; do
  pr="$(backport_pr "$branch")" || true
  if [ -n "$pr" ]; then
    gh api "repos/$GITHUB_REPOSITORY/issues/$pr/labels" -f 'labels[]=backport' --silent || true
    gh api "repos/$GITHUB_REPOSITORY/issues/$pr/assignees" -f "assignees[]=$PR_AUTHOR" --silent || true
    gh api "repos/$GITHUB_REPOSITORY/pulls/$pr/requested_reviewers" -f "reviewers[]=$PR_AUTHOR" --silent || true
    echo "Resolved the backport conflicts for $branch: #$pr"
  else
    echo "::error::Could not resolve the backport conflicts for $branch (run state: ${state:-unknown}). A manual backport is needed."
    failed=1
  fi
done

exit "$failed"
