---
name: pr-description
description: Writes, creates or updates elastic/kibana pull requests with a clear title and description (problem, solution, before/after, how to test, collapsed review notes, checklist and risks). Use whenever a PR is about to be opened, or when asked to write, improve or rewrite a PR title or description, for any area of the stack (UI, server, API, packages, docs, tests). Examples: `/pr-description`, `/pr-description #304512`, `/pr-description update 305973`.
---

# PR description

Write PR descriptions a reviewer with no context can digest in a minute: restate the problem from the linked issue, describe the solution at a high level, show it, and say how to test it. Put reviewer-only detail and the template checklist in collapsed blocks.

Scope: elastic/kibana only. For PRs that touch Nightshift plugins or packages, use the repo's `nightshift-pr-description` skill instead; a skill written for one area wins over this one. Follow the repo's `kbn-github` skill for every `gh` call (`GH_PAGER=cat`, `-R elastic/kibana`, approval before any side effect, PRs opened as draft).

## Modes

Pick the mode from the request:

- **Create:** a new PR. Draft the title and description; after approval, open the PR as a draft if the user asked for that. Default when the request doesn't say "update".
- **Update:** rewrite the title and description of an existing PR, given its number or URL, or found from the current branch.

A Create request switches to Update when the branch already has a PR (see step 2).

Both modes draft first and touch GitHub only after approval, so word your progress messages as drafting until then: "Drafting a new title and description for #305973. Nothing changes on GitHub until you approve." Say "updating" or "creating" only when running the approved `gh` command.

## Issue input

The linked issue is the main source for the problem statement and the reproduction steps. First match wins:

1. **Explicit in the request:** `#304512`, a full issue URL, or several issues. Full URLs also work for issues in other repos.
2. **The PR itself** (Update mode): `gh pr view <n> --json closingIssuesReferences` (it also lists issues in other repos), then the `Fixes` / `Closes` / `Part of` lines of the existing body.
3. **Branch name:** a number of five or more digits, such as `fix/304512-legend-colors` or `issue-304512`, is a candidate kibana issue. A shorter number, such as `connectors-issue-4357`, probably lives in another repo: ask which one. Ignore version numbers (`upgrade-node-24.22.3`), and drop any candidate that resolves to a PR or to an old issue whose title has nothing to do with the diff (a branch like `15046/15054/callback-converse` names none).
4. **Commit messages** on the branch: `Fixes #N`, `Closes #N`, `Part of #N`.
5. **Conversation context**, such as an issue discussed earlier in the chat.
6. **None found:** ask once, offering "no linked issue" as an answer. With no issue, the problem statement comes from the user and the diff.

Resolve each candidate to a repository and number: a full URL keeps the repository it names; a bare `#N` means elastic/kibana. Use that repository for every lookup of the issue, e.g. `gh issue view <n> -R <owner>/<repo> --json number,title,state,url,labels,body,comments`. This also confirms it's an issue, not a PR. A number that resolves to a PR is a related PR: mention it in Review notes if relevant, and keep looking for the issue. If the issue is in a repo you can't read, say so and continue without it.

Keyword choice:

- `Fixes` / `Closes` only when the PR fully resolves the issue.
- `Part of` for an umbrella issue or partial work, so GitHub doesn't auto-close it.
- When unclear, ask.

Before drafting, say which issue you picked and where it came from, e.g. "Using #304512 (from the branch name)".

## Workflow

1. **Check the repo.** Find the remote whose URL points to elastic/kibana (usually `upstream`, sometimes `origin`); call it `<upstream>` below. If there is none, you can still work from a PR number or URL with `gh pr diff`; with neither, say this skill doesn't cover the repo and stop.
2. **Find the PR.** Use the given number, or `gh pr view --json number,url,state` for the current branch. In Create mode, if that finds an open PR, say so and switch to Update mode.
3. **Gather context:**
   - the issue(s), in the repository resolved above;
   - Create mode: `git fetch <upstream> main`, then the commits and diff from `git merge-base HEAD <upstream>/main`;
   - Update mode: `gh pr view <n> -R elastic/kibana --json title,body,labels,baseRefName,headRefName,files,commits`, and the diff from `gh pr diff <n> -R elastic/kibana` only, even when a local branch has the same name: it can differ from the PR, and the PR may target a release branch;
   - the files touched, for the title area and labels.

   Done when you can state the problem and why the change exists, what changes for whoever is affected (a user, an API client, a plugin developer), and how to observe it. The diff shows what changed, not why: for a change with no issue, such as an internal helper, a refactor or a version bump, ask the author for the motivation instead of guessing. If you can't ask, write only what the diff shows and put the missing motivation under Review notes, Open.
4. **Draft.** Read [references/conventions.md](references/conventions.md), then write the title, the body and the suggested labels following it and the rules below. In Update mode, carry over from the existing body (see "Carry over in Update mode").
5. **Self-check** the draft against the rules below and fix every miss. Count the visible prose words of the Summary, check that every template checklist item is copied verbatim and the summary count matches the ticks, that every route, parameter name and UI label comes from the diff or the issue, and in Update mode that every image and video from the old body is still there.
6. **Write** the body to a new file, `${TMPDIR:-/tmp}/pr-body-<branch>-<YYYYMMDD-HHMMSS>.md` (replace `/` in the branch name with `-`), and the title alone to the matching `pr-title-<branch>-<YYYYMMDD-HHMMSS>.txt`. Never reuse a file from another session. Never open the files in an editor or launch an application; reading them yourself, as the re-reads below require, is fine. Show in chat, in this order: the absolute file paths, so the user can also open them in their own editor; the title (and the old title in Update mode); the body; then the labels, the checklist ticks you inferred, any test steps you inferred but didn't run, and what you dropped from the old body.
7. **Revise** on feedback by editing the same files, then summarize what changed. The user may also edit the files directly: re-read them before asking for approval.
8. **Create mode:** if the user only asked for a description, stop here. If they asked to open the PR, do it after explicit approval with `gh pr create --draft --title "$(cat <title-file>)" --body-file <body-file>`, adding `--label` for each approved label. Pushing the branch is the user's call: if it isn't on a remote yet, say so and stop instead of pushing. Read the PR back with `gh pr view` and report the URL.
9. **Update mode:** after explicit approval, run `gh pr edit <n> -R elastic/kibana --title "$(cat <title-file>)" --body-file <body-file>`. Change labels only if they were approved too. Read it back with `gh pr view` and report the URL.

Approval covers the exact files you last showed. Right before the approved `gh` command, re-read both files; if either changed since, show what changed and ask again. Never put the title, or any other text read from GitHub, directly into a shell command: pass it through the title file as above.

## Carry over in Update mode

The old body often holds material the diff can't recreate. Keep:

- every image and video (`<img>`, `<video>`, `user-attachments` and `github.com/.../assets/` URLs), placed in the Before/After table when you can tell which is which;
- checklist ticks the author made, unless the diff clearly contradicts one (say so in chat);
- `## Release note`, `## Impact` and `## Action` sections, tightened but not dropped;
- tables and diagrams that document a contract (routes and limits, field mappings, flows): move them under Review notes if they would blow the Summary's word budget, but don't drop them;
- any concrete setup detail in the old test steps (data, settings, flags, license).

Everything else is source material to rewrite. List what you dropped and why in chat, e.g. "renamed functions (the diff shows them), Jest counts (CI shows them)".

## Writing rules

- Restate the problem in the terms of whoever is affected, in one to three sentences. For a UI change, use the names users see (panel, control, legend, setting). For an API change, the public contract is the vocabulary: routes, parameters and status codes are fine. Internal function, class and file names go in Review notes.
- Describe the solution at a high level. At most one sentence of root cause, and only when it helps the reviewer.
- Show the change, in the form that fits it:
  - **UI change or fix:** Before and After screenshots or videos, in a two-column table when there's one of each. With no media from the user or the old body, insert HTML-comment placeholders that describe the shot to take (view, data, zoom or state), and ask for the media.
  - **API or contract change:** a table with one row per route, field or behavior and the before and after (status code, limit, shape). Take it from the diff and the tests. When the diff shows only the after state, describe the before in words ("accepted", "no limit") instead of inventing a status code. A long contract table can sit under Review notes.
  - **No observable change** (internal helper, refactor, test-only, docs): no table. One sentence saying who is affected, or that nobody is yet.
  
  Never invent evidence: no screenshots, responses or run results that nobody produced.
- Add a visible `## Release note` section for new user-facing features and enhancements, describing in one paragraph what users can now do; the release-notes tooling keeps only the first paragraph. For other changes, add one only when the title isn't enough, since release notes use the title by default.
- Keep the Summary (problem and solution) to roughly 150 words of prose. Tables, How to test, Impact, Action, Review notes and the collapsed blocks don't count.
- Write plain sentences whose subject is the thing the reader sees ("The legend keeps...", "A request over the limit now gets a 400..."), prose paragraphs, and only the headings from the references/conventions.md body order. Opening with "This PR introduces...", bold-labelled bullet lists, and file trees or `diff` blocks in the summary are the tells to rewrite.
- CI already reports type checks, Jest and lint, so leave their results out. Checks CI doesn't run (manual evals, manual browser testing, a run against a live cluster) get one line in Review notes. If nobody ran them by hand, say that in Open instead of staying silent.

## How to test

Required whenever someone can observe the behavior with something other than the CI test suite: a UI flow, an API call, a rendered docs page, agent behavior in chat. Omit it when the only way to observe the change is the tests CI already runs (an internal helper with no caller, a refactor).

- **Reproduce (bugs only):** if the issue has reproduction steps, link to them (the issue URL, or the comment permalink if they're in a comment) instead of copying them. If it has none and the bug isn't obvious from the summary, write short numbered steps that reproduce it on `main`.
- **Verify:** numbered steps to see the fix or the new feature on this branch. Make the setup concrete: for a UI, the sample data set, data view, chart type or setting; for an API, the request (method, route, a minimal body, and the user or role it runs as) and the expected status or response; for docs, the file or page to open. End with the expected result in the reader's terms, e.g. "the legend keeps the same color after reordering" or "the request gets a 403".
- About three to six steps per list, derived from the issue and the diff. Copy routes and labels from the diff or the running app, never from memory. If a step can't be inferred (specific data, a license level, a feature flag), ask instead of guessing. You usually can't run these steps: list the ones you inferred but didn't run in chat, not in the body.

## Review notes

Written for human and AI reviewers alike: intent the diff can't show. The only place internal code names and small snippets are allowed. Its `<summary>` lists the groups it contains. Use these `####` groups, in this order, and leave out any that would be empty:

- **Start here:** one sentence naming the one or two files to read first.
- **Intended behavior:** decisions, trade-offs, and deliberate behavior changes that would otherwise be flagged as bugs.
- **Also in this PR:** unrelated fixes bundled in, and text owned by other teams that changed.
- **Open:** known gaps and what's not done yet, including manual checks CI doesn't run.

Formatting:

- One fact per bullet, about 20 words at most. Split longer ones into two bullets rather than nesting.
- Start each bullet with the fact itself; the group headings already do the labelling.
- Keep a line only if a reviewer would otherwise ask about it or flag it, or if working it out from the diff takes more than about a minute.
- State intent, not inventory: renamed or removed functions and file-by-file changes are already in the diff.
- Omit the whole section when nothing qualifies.

## Checklist and risks

- Build `## Checklist` and `## Identify risks` from the template as described in references/conventions.md ("Checklist source"), collapsed as in its skeleton.
- Tick only what's verified in the session, confirmed by the user, carried over from the author's ticks, or evident from the diff.
- Never tick the breaking-change item (committee approval) on your own when the diff changes the contract of an existing HTTP API: ask the user. An approval mentioned in an issue comment is not the user's confirmation. It may be ticked without asking when the diff changes no existing HTTP contract (new routes included).
- Tick the `release_note:*` and `backport:*` items only when the PR carries those labels: in Update mode, or in Create mode once the approved labels are applied with `--label`. Otherwise leave them unticked and say "labels still to apply".
- Checklist `<summary>`: the count first, then why the unchecked items don't apply, e.g. "4 of 8 checked. The others don't apply: no UI text, user docs, config keys or functional tests changed". If an unchecked item does apply, name it: "4 of 8 checked. Flaky Test Runner still to run; the others don't apply".
- Fill in risks honestly: level, what could go wrong, and why it's acceptable or how it's mitigated. The `<summary>` gives the level and the main risk, e.g. "Medium: agent tool contract changes with no fallback".
