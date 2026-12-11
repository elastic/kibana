# Writing the title and description

Write for a reviewer with no context who has a minute: the problem, the solution at a high level, the change shown, how to test it. Reviewer-only detail goes in collapsed blocks.

## Title

`[Area] Sentence`, read as a release note (Kibana uses the title without the prefix when there's no `## Release note`).

- **Area:** the feature or product name people know, matching the `Feature:*` label where one exists (`[Lens]`, `[Dashboard]`, `[ES|QL]`, `[Fleet]`, `[Alerting]`, `[SLO]`, `[ML]`); `[Core]`, `[Saved Objects]` or `[Chrome]` for platform work. Not a team name. Chain two only when it narrows the scope (`[Lens][Datatable]`).
- **Sentence:** an action verb (Add, Fix, Improve, Show, Prevent), where the change is, present tense, sentence case, no trailing period, under 80 characters including the area.
- **Fixes** describe the symptom the user saw, not the code fix (`Fix missing city dots on the Dark basemap`). **Features** describe what users can now do.
- No issue numbers, Conventional Commit prefixes or file and function names.
- When rewriting, propose a new title only if the current one breaks these rules, and show both.

## Body

In this order, with every collapsed section keeping a visible `##` heading and a one-line plain-text `<summary>` that is useful unopened:

1. `## Summary`: `Fixes <full issue url>` (any repo; `Part of` for partial work; omit with no issue), the problem, the solution, the change shown.
2. `## How to test`
3. `## Impact` and `## Action`, for breaking changes and deprecations only
4. `## Release note`, for new features and enhancements
5. `## Review notes`, collapsed
6. `## Checklist`, collapsed
7. `## Identify risks`, collapsed

```markdown
## Summary

Fixes https://github.com/elastic/kibana/issues/N

<problem in the terms of whoever is affected, 1-3 sentences>

<solution at a high level, 1-3 sentences>

| Before | After |
| --- | --- |
| <!-- screenshot --> | <!-- screenshot --> |

## How to test

1. ...

## Review notes

<details>
<summary>Where to start, intent, extra changes, open items</summary>

#### Start here
#### Intent and decisions
#### Also in this PR
#### Open

</details>

## Checklist

<details>
<summary>N of M checked. The others don't apply: ...</summary>

...template items, verbatim...

</details>

## Identify risks

<details>
<summary>Low|Medium|High: main risk</summary>

...risk, severity, mitigation...

</details>
```

## Writing

- **Problem:** in the terms of whoever is affected. UI names (panel, control, setting) for UI changes; routes, parameters and status codes for API changes. Internal function and file names belong in Review notes.
- **Solution:** high level, at most one sentence of root cause, and only if it helps.
- **Show the change.** UI: Before and After screenshots or videos, in a two-column table when there's one of each; with no media, HTML-comment placeholders describing the shot, and ask for it. API: a table with a row per route, field or behavior and its before and after; when the diff shows only the after state, describe the before in words (`no limit`), not an invented status code. Nothing observable (helper, refactor, test-only): no table, one sentence on who is affected.
- **Never invent evidence:** no screenshots, responses or results nobody produced. Say what wasn't run.
- **Release note:** a one-paragraph `## Release note` for new features and enhancements saying what users can now do; the tooling keeps only the first paragraph. Otherwise only when the title isn't enough.
- **Length:** the Summary prose stays around 150 words. Tables, How to test, Impact and Action, and the collapsed blocks don't count.
- **Style:** plain sentences whose subject is what the reader sees ("The legend keeps...", "A request over the limit now gets a 400"). "This PR introduces...", bold-labelled bullet lists, and file trees or diffs in the summary are tells to rewrite.
- CI already reports types, Jest and lint: leave their results out. Checks CI doesn't run (manual testing, evals, a live cluster) get a line in Open.

## How to test

Required when someone can observe the change with something other than the CI suite: a UI flow, an API call, a rendered docs page, agent behavior in chat. Omit it for an internal helper with no caller or a refactor.

- **Reproduce (bugs):** link the issue's own steps (or the comment permalink) instead of copying them; if it has none and the bug isn't obvious, write short steps that reproduce it on `main`.
- **Verify:** three to six numbered steps with concrete setup: the sample data, setting or flag for a UI; the method, route, a minimal body, the user or role, and the expected status for an API; the file or page for docs. End with the result in the reader's terms ("the legend keeps the same color", "the request gets a 403").
- Copy routes, parameters and labels from the diff or the running app, never from memory. If a step can't be inferred (data, license, flag), ask. List the steps you inferred but didn't run in chat, not in the body.

## Review notes

Intent the diff can't show, for human reviewers and Libra, which read only the diff and the description. The only place for internal code names and small snippets. List the groups it contains in the `<summary>`, use these `####` groups, and drop empty ones:

- **Start here:** one sentence naming the one or two files to read first.
- **Intent and decisions:** from the agent session: what the user asked for and why; decisions and the alternatives rejected, with the reason; constraints and assumptions; deliberate behavior that would otherwise look like a bug; what was verified and what wasn't. Facts from the session only: no transcript, no secrets or internal links, no guesses. If you didn't work on the change in this session, or don't know the why, draft from the diff, leave this group out, and ask the user.
- **Also in this PR:** unrelated fixes bundled in, and text owned by other teams that changed.
- **Open:** known gaps, and manual checks nobody ran.

One fact per bullet, about 20 words at most, starting with the fact. Keep a line only if a reviewer would otherwise ask about it or need over a minute to work it out. State intent, not inventory: renames and file-by-file changes are in the diff.

## Checklist and risks

- Read `.github/PULL_REQUEST_TEMPLATE.md` on every run and copy every item under `### Checklist` verbatim, links included, as `- [ ]` / `- [x]`. For `### Identify risks`, replace the template's checkboxes with prose: severity, what could go wrong, how it's mitigated (or "none found"). Drop the template's comments and instruction sentences.
- Tick only what you verified, the user confirmed, the author already ticked, or the diff makes evident. A test file in the diff counts as tests added, not passing. Tick the `release_note:*` and `backport:*` items only once the PR carries those labels, otherwise say "labels still to apply".
- Never tick the breaking-change item for a change to an existing HTTP contract without asking the user; an approval mentioned in an issue comment isn't theirs. With no HTTP contract change it can be ticked.
- Checklist summary: the count, then why the rest don't apply ("4 of 8 checked. The others don't apply: no UI text, docs or config keys changed"); name any unchecked item that does apply ("Flaky Test Runner still to run").
- Risks summary: the level and the main risk ("Medium: agent tool contract changes with no fallback").

## Breaking changes and deprecations

For a breaking HTTP API or contract change, or a deprecation, add `## Impact` and `## Action` after How to test and suggest `release_note:breaking` or `release_note:deprecation`. For breaking changes, ask whether the breaking-change committee approved; it must before merge. Never mention or link the committee's internal issue in the PR: remind the user in chat to add the PR link there.

A fix that makes previously valid requests fail (200 to 403, or an over-limit value now 400) is potentially breaking even when it closes a security gap: say which you chose and ask.

## Labels

Suggest them in chat, never in the body: one `release_note:*` (`fix`, `feature`, `enhancement`, `breaking`, `deprecation`, or `skip` if users won't notice; add `plugin_api_changes` next to it for plugin API changes), one `backport:*` (`skip`, or `version` with the target versions, which you ask for), and `Team:*` / `Feature:*` from the issue or the owners of the touched files (`kibana.jsonc`, CODEOWNERS); with no owner, say so. With `backport:skip` the PR still carries the version label of its base branch.

## Update mode

The old body holds things the diff can't recreate. Keep every image and video (placed in Before/After when you can tell), the author's checklist ticks unless the diff contradicts one, `## Release note`, `## Impact` and `## Action` (tightened, not dropped), contract tables (move them under Review notes if they bloat the Summary), and concrete setup in the old test steps. Rewrite the rest, and list what you dropped and why. When labels change, remove the stale `release_note:*` and `backport:*` ones in the same command with `--remove-label`; a PR carries exactly one of each.
