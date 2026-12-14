---
name: pre-pr-self-review
description: Self-review checklist to run on your own diff before opening or updating a Kibana PR. Catches the problems reviewers and the Libra reviewer raise most often (tests that do not prove the change, unchecked Elasticsearch responses, internal-user privilege gaps, races, unbounded work, stale docs, dead code). Use before pushing, before marking a PR ready, and after addressing review comments.
---

# Pre-PR self-review

Run this on your own diff (`git diff $(git merge-base HEAD origin/main)...HEAD` plus uncommitted changes) before you open a PR or push a round of fixes. It lists what human reviewers and Libra most often found on merged PRs. For each question, either find the answer in the diff or fix the diff. Report only what you changed or could not resolve.

The rules behind these questions are in the root `AGENTS.md` ("Test quality", "Data and Privilege Safety", "Control Flow & Error Handling", "Schema validation", "Contribution Hygiene"). Skim them if a question is unclear.

## 1. Tests

- For each new branch, guard, limit, error path or multi-step write: which test fails if that line is removed or inverted? Add one if none does.
- Does the test call the registered listener, route or form, or only a helper that the wiring bypasses?
- Does each assertion check a concrete value (error `code`, exact set, real content), not a key list, count, `toBeDefined()` or message text?
- Any wall-clock time, global state or spy that is not restored, or `if` inside a test?
- Are the boundary values (at, below, above a limit) and a second space covered where data is stored per space?
- Does setup or teardown touch only data this test created, and restore shared settings to their prior value?
- Scout tests: did you load `scout-ui-testing` or `scout-api-testing` and run `scout-best-practices-reviewer`?

## 2. Identity and data

- Which identity runs this code? If it is the internal user (event, cascade, task, background handler), where is the caller's privilege and space re-checked? Does every route in a touched route file have the same `security.authz`, or a comment that says why not?
- Does any code read an Elasticsearch response without checking `timed_out`, `_shards.failed`, bulk `errors`, or `updateByQuery` / `deleteByQuery` `failures` and `version_conflicts`, especially before a destructive step?
- What happens to existing data, delete cascades, retention and multi-node startup when a stored index, stream, cursor or message ID is added or changed?
- Is raw upstream or ES error text, an internal id or a secret returned to the user, logged or echoed?

## 3. Concurrency and failure

- If two requests, tasks or nodes overlap, what happens? Is each step of a multi-step write handled when it fails, and is the handler idempotent on terminal states?
- Does a failure turn into an empty, complete or zero result, or a swallowed error (`Promise.allSettled`, empty `catch`)? Are loading, empty, error and partial states distinct in the UI?
- Do loops and tasks forward the abort signal, and does a transient error get recorded as permanent?

## 4. Bounds and cost

- Are strings, arrays, numbers, page sizes and intervals bounded, including inputs of workflow steps, connector specs, tasks and agent tools, and the combined payload?
- Are ES queries narrowed (for example by `@timestamp`), and are there per-item requests that a bulk API would replace?
- Does a lookup keyed by user input use a `Map` or `Object.hasOwn`? Is user-supplied regex run with a bounded engine?

## 5. Reuse, dead code and consistency

- Did you search for an existing helper, constant, type or component before adding one? Is each value defined once?
- Re-read the diff for unused exports, parameters and constants, branches an earlier check made unreachable, and plugin dependencies left in `kibana.jsonc`, `tsconfig.json` or `moon.yml`.
- Did you update the sibling consumers, registries, flags and generated clients that need the same change (for example `check_registered_task_types`)? If you fixed one code path, did you check the paths that do the same thing?
- Does the code add defensive checks for states the types or callers already rule out?
- Does a new restriction, validation or default still accept existing valid inputs, saved data and configurations?
- Are time windows, units, time zones and aggregations stated and tested at the boundary?

## 6. Docs and description

- Search `docs/`, READMEs, OpenAPI text, JSDoc, comments, tests and the PR description for the old behavior or wording. Do they state only what the code guarantees?
- New public route, field or parameter: is `availability` (or `x-state`) set? Docs under `docs/`: did you follow `docs/AGENTS.md`?
- UI with a modal, popover, tooltip, heading or custom button: read `.agents/skills/accessibility/SKILL.md`.

## 7. Area-specific guidance

- Connector specs: `src/platform/packages/shared/kbn-connector-specs/AGENTS.md` and its `review-connector` skill.
- Nightshift: `.agents/skills/nightshift-review/SKILL.md`.
- Agent Builder tools: `.agents/skills/agent-builder-tool-review/SKILL.md`.
- Task Manager, Saved Objects, ESO, API authz: the matching skill in `.agents/skills/`.
