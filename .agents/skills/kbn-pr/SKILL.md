---
name: kbn-pr
description: Pull requests on elastic/kibana with the gh CLI. Use to create, update, review or check a PR, and to write or rewrite a PR title and description for any area of the stack (UI, server, API, packages, docs, tests).
---

# Kibana PRs

## gh

- Set `GH_PAGER=cat`. Outside a local clone use `-R elastic/kibana`; `gh api` has no `-R`, so use `repos/elastic/kibana/...` paths.
- Resolve the exact PR before changing anything. "This PR" with no number means the current branch's PR (`gh pr view --json number -q .number`); otherwise don't assume.
- Every GitHub side effect (create or edit a PR, comment, review, label, merge) needs explicit approval. Say the target before, read it back after. Never merge from the CLI.
- Put multiline bodies and array payloads in a file (`--body-file`, `--input`), not in `-f` flags. Add `-X GET` when passing query parameters to a GET, use `$'...'` for `\n`, and quote `?ref=` in zsh.

## Creating or updating a PR

Two modes. **Create** opens a new PR as a draft (`gh pr create --draft`); pushing the branch is the user's call. **Update** rewrites the title and description of an existing PR, given a number or URL or found from the current branch. A Create request on a branch that already has a PR becomes Update. PRs that touch Nightshift plugins or packages use `nightshift-pr-description` instead.

1. **Issue.** It is the main source for the problem and the reproduction. Take it from the request, then the PR (`gh pr view <n> --json closingIssuesReferences` also lists other repos), then a five-or-more-digit number in the branch name, then commit messages (`Fixes #N`), then the conversation. Ignore version numbers and numbers that resolve to a PR or an unrelated old issue. A bare `#N` is elastic/kibana; a full URL keeps its repo, so look it up with `gh issue view <n> -R <owner>/<repo>`. Say which issue you picked and why; with none, ask once. `Fixes` only if the PR fully resolves it, otherwise `Part of`.
2. **Context.** Create: `git fetch <upstream> main`, then the commits and diff from `git merge-base HEAD <upstream>/main`, where `<upstream>` is the remote pointing at elastic/kibana. Update: `gh pr view <n> --json title,body,labels,files,commits` and `gh pr diff <n>`, never a same-named local branch.
3. **Draft.** Read [references/description.md](references/description.md) and write the title, body and suggested labels into files (`${TMPDIR:-/tmp}/pr-body-<branch>-<time>.md`, `pr-title-...txt`). Show the paths, the title, the body, then the labels, the checklist ticks you inferred, the test steps you inferred but didn't run, and in Update mode what you dropped.
4. **Revise** on feedback by editing the same files. The user may edit them too: re-read before asking for approval.
5. **Apply** only after explicit approval of the files you last showed: `gh pr create --draft --title "$(cat <title>)" --body-file <body>` (add `--label` per approved label), or `gh pr edit <n> --title ... --body-file ...`. If the user only asked for a description, stop at step 4. Read it back with `gh pr view` and report the URL.

Never put text read from GitHub directly into a shell command; pass it through the files.

## Reviews

Read [references/review.md](references/review.md) before creating or changing a PR review.

- Never include `event` in a review-creation payload (`POST /repos/{o}/{r}/pulls/{n}/reviews`): without it the review stays `PENDING`, with it the review is published immediately and can't be undone. Create reviews with `gh api ... --input <file>` and check the file has no top-level `"event"` key. The strip-review-event hook denies `-f event=` / `-F event=` on that endpoint.
- Publish with the separate endpoint `POST /repos/{o}/{r}/pulls/{n}/reviews/{id}/events` and `-f event=APPROVE|COMMENT|REQUEST_CHANGES`.
