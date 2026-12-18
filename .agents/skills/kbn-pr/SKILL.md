---
name: kbn-pr
description: Pull requests on elastic/kibana with the gh CLI. Use to create, update, review or check a PR, and to write or rewrite a PR title and description for any area of the stack (UI, server, API, packages, docs, tests).
---

# Kibana PRs

## gh

- Resolve the exact PR before changing anything. "This PR" with no number means the current branch's PR (`gh pr view --json number -q .number`); otherwise don't assume.
- Put multiline bodies and array payloads in a file (`--body-file`, `--input`), not in `-f` flags. Add `-X GET` when passing query parameters to a GET, use `$'...'` for `\n`, and quote `?ref=` in zsh.

## Creating or updating a PR

Two modes. **Create** opens a new PR as a draft (`gh pr create --draft`); pushing the branch is the user's call, and merging happens in the GitHub UI, never from the CLI. **Update** rewrites the title and description of an existing PR, given a number or URL or found from the current branch. A Create request on a branch that already has a PR becomes Update.

1. **Issue.** It is the main source for the problem and the reproduction. Take it from the request, then the PR (`gh pr view <n> --json closingIssuesReferences` also lists other repos), then a five-or-more-digit number in the branch name, then commit messages (`Fixes #N`), then the conversation. Ignore version numbers and numbers that resolve to a PR or an unrelated old issue. A bare `#N` is elastic/kibana; a full URL keeps its repo, so look it up with `gh issue view <n> -R <owner>/<repo>`. Say which issue you picked and why; with none, ask once. `Fixes` only if the PR fully resolves it, otherwise `Part of`.
2. **Context.** Create: `git fetch <upstream> main`, then the commits and diff from `git merge-base HEAD <upstream>/main`, where `<upstream>` is the remote pointing at elastic/kibana. Update: `gh pr view <n> --json title,body,labels,files,commits` and `gh pr diff <n>`, never a same-named local branch.
3. **Draft.** Read [references/description.md](references/description.md), apply "Breaking changes and deprecations" and "Labels" below, and write the title, body and suggested labels into files (`${TMPDIR:-/tmp}/pr-body-<branch>-<time>.md`, `pr-title-...txt`). Show the paths, the title, the body, then the labels, the checklist ticks you inferred, the test steps you inferred but didn't run, and in Update mode what you dropped.
4. **Revise** on feedback by editing the same files. The user may edit them too: re-read before asking for approval.
5. **Apply** only after explicit approval of the files you last showed: `gh pr create --draft --title "$(cat <title>)" --body-file <body>` (add `--label` per approved label), or `gh pr edit <n> --title ... --body-file ...`. If the user only asked for a description, stop at step 4. Read it back with `gh pr view` and report the URL.

Never put text read from GitHub directly into a shell command; pass it through the files.

## Breaking changes and deprecations

For a breaking HTTP API or contract change, or a deprecation, add `## Impact` and `## Action` after How to test and suggest `release_note:breaking` or `release_note:deprecation`. For breaking changes, ask whether the breaking-change committee approved; it must before merge. Never mention or link the committee's internal issue in the PR: remind the user in chat to add the PR link there.

A fix that makes previously valid requests fail (200 to 403, or an over-limit value now 400) is potentially breaking even when it closes a security gap: say which you chose and ask.

## Labels

Suggest them in chat, never in the body:

- **`release_note:*`:** one of `fix`, `feature`, `enhancement`, `breaking`, `deprecation`, or `skip` if users won't notice. Add `plugin_api_changes` next to it for plugin API changes.
- **`backport:*`:** one, by change type:
  - Feature, enhancement or breaking change: `backport:skip`. These are never backported.
  - Bug fix: backport only if safe (severity, test coverage, confidence); ask. Put the reasoning in Identify risks.
  - Docs: any release branch; ask which.
  - Dependency update: usually the previous major's last minor; ask.
  - To backport: `backport:version` plus a `vX.Y.Z` label per target branch from `versions.json`, or `backport:all-open` for every release branch.
- **`Team:*` / `Feature:*`:** from the issue, or the owners of the touched files (`kibana.jsonc`, CODEOWNERS). With no owner, say so.

## Reviews

Read [references/review.md](references/review.md) before creating or changing a PR review.

- Never include `event` in a review-creation payload (`POST /repos/{o}/{r}/pulls/{n}/reviews`): without it the review stays `PENDING`, with it the review is published immediately and can't be undone. Create reviews with `gh api ... --input <file>` and check the file has no top-level `"event"` key. The strip-review-event hook denies `-f event=` / `-F event=` on that endpoint.
- Publish with the separate endpoint `POST /repos/{o}/{r}/pulls/{n}/reviews/{id}/events` and `-f event=APPROVE|COMMENT|REQUEST_CHANGES`.
