#!/usr/bin/env bash
set -euo pipefail
set +x

# Regenerates the serverless project roles in @kbn/es from the role definitions in
# elasticsearch-controller and opens a pull request when they differ. Kibana's copies have to match
# what real projects get, otherwise tests pass locally and then fail against MKI.
#
# CONTROLLER_COMMIT pins the commit to sync from, and defaults to the controller's main. Set
# DRY_RUN to report the diff without opening anything.

CONTROLLER_REPO="elastic/elasticsearch-controller"
CONTROLLER_DIR="elasticsearch-controller"
CONTROLLER_COMMIT="${CONTROLLER_COMMIT:-main}"
ROLES_DIR="src/platform/packages/shared/kbn-es/src/serverless_resources/project_roles"
KIBANA_MACHINE_USERNAME="kibanamachine"
PR_TITLE="[kbn-es] Sync serverless project roles from elasticsearch-controller"

report_main_step() {
  echo "--- $1"
}

clone_controller_repository() {
  report_main_step "Cloning ${CONTROLLER_REPO} at ${CONTROLLER_COMMIT}"
  rm -rf "$CONTROLLER_DIR"

  # The roles are six files in a 1GB repository, so fetch only that directory.
  git clone "https://github.com/${CONTROLLER_REPO}.git" "$CONTROLLER_DIR" \
    --filter=blob:none --sparse --no-checkout
  git -C "$CONTROLLER_DIR" sparse-checkout set internal/config/roles
  git -C "$CONTROLLER_DIR" checkout "$CONTROLLER_COMMIT"

  echo "Using role definitions from commit: $(git -C "$CONTROLLER_DIR" rev-parse HEAD)"
}

regenerate_roles() {
  report_main_step "Regenerating role files"
  node scripts/sync_serverless_roles --controller-path "$CONTROLLER_DIR"
}

create_pull_request() {
  if git diff --quiet -- "$ROLES_DIR"; then
    echo "Serverless project roles are already up to date."
    return 0
  fi

  report_main_step "Roles changed in:"
  git diff --stat -- "$ROLES_DIR"

  if [[ -n "${DRY_RUN:-}" ]]; then
    report_main_step "DRY_RUN is set, printing the diff instead of opening a pull request"
    git --no-pager diff -- "$ROLES_DIR"
    return 0
  fi

  git config --global user.name "$KIBANA_MACHINE_USERNAME"
  git config --global user.email '42973632+kibanamachine@users.noreply.github.com'

  local existing_pr
  existing_pr=$(gh pr list \
    --search "$PR_TITLE (author:$KIBANA_MACHINE_USERNAME OR author:app/elastic-vault-github-plugin-prod)" \
    --state open --limit 1 --json title -q ".[].title")

  if [ "$existing_pr" == "$PR_TITLE" ]; then
    echo "PR already exists. Exiting."
    return 0
  fi

  local branch_name="sync_serverless_roles_$(date +%s)"
  report_main_step "Opening a pull request from ${branch_name}"

  git checkout -b "$branch_name"
  git add "$ROLES_DIR"
  git commit -m "$(printf '%s\n\nGenerated from elasticsearch-controller %s.' \
    "$PR_TITLE" "$(git -C "$CONTROLLER_DIR" rev-parse --short HEAD)")"
  git push origin "$branch_name"

  gh pr create \
    --title "$PR_TITLE" \
    --body "$(printf 'Role definitions changed in elasticsearch-controller at %s, so the copies under `%s` are regenerated here.\n\nOpened automatically by the kibana-serverless-roles-sync pipeline.' \
      "$(git -C "$CONTROLLER_DIR" rev-parse --short HEAD)" "$ROLES_DIR")" \
    --base main \
    --head "$branch_name" \
    --label 'Team:Operations' \
    --label 'release_note:skip' \
    --label 'backport:skip'
}

main() {
  clone_controller_repository
  .buildkite/scripts/bootstrap.sh
  regenerate_roles
  create_pull_request
}

main
