---
name: preflight-connector
description: Runs every check a connector spec PR must pass, locally, before the branch is pushed or CI is requested. Use before pushing a new or changed connector, before asking a maintainer to start CI, and after a maintainer reports a failed CI step. Works without access to Buildkite or to GitHub Actions approvals.
allowed-tools: Read, Grep, Glob, Edit, Bash
argument-hint: [connector-folder]
---

# Preflight a Connector PR

We're going to run, on this machine, the checks that CI will run on the **$0** connector's branch, so
that CI only confirms what you already saw pass.

## Who this is for, and how it differs from `pr-babysit`

The repo-wide [`pr-babysit`](../../../../../../../../.agents/skills/pr-babysit/SKILL.md) skill works **after**
a push. It waits for Libra and for the `kibana-ci` build, reads their results and the Buildkite logs, and
pushes fixes in rounds. That needs an author who can start CI and read its logs.

This skill works **before** a push and needs neither. Use it when you contribute from a fork without
write access to `elastic/kibana`: the GitHub Actions workflows on your PR wait for a maintainer to
approve each run, Kibana CI starts only when a maintainer asks for it, and the Buildkite logs aren't
readable to you. A failed round then costs a day, so the checks have to pass locally first.

If you can start CI and read its logs yourself, run this skill once before the first push and use
`pr-babysit` from then on.

## Rules

- Run everything from the repository root.
- Run the steps in order. When one fails, fix the cause and start again from step 1: a fix can break an
  earlier step.
- Some steps rewrite files. Commit what they change.
- Never delete, skip or weaken a test, and never add a lint-disable comment, `@ts-ignore`,
  `@ts-expect-error` or `any` to make a step pass.
- A step whose failure you can't explain is reported to the user with its output. Don't guess a fix.

## Definitions

```bash
SPECS=src/platform/packages/shared/kbn-connector-specs
FOLDER=$0                      # the folder under $SPECS/src/specs, for example cisa_kev
TYPE_ID=.$FOLDER               # the connector id from the spec's metadata, for example .cisa_kev
FILES=$(git diff --name-only --diff-filter=d origin/main...HEAD | grep -E '\.(ts|tsx)$')
```

Read `metadata.id` in the spec to confirm `TYPE_ID`: it isn't always the folder name with a dot.

If `FILES` is empty, skip step 1: without paths, `scripts/lint` and `scripts/oxfmt` process the whole
repository.

## Steps

### 0. Bring the branch up to date

```bash
git fetch origin main && git merge origin/main
node scripts/kbn bootstrap
```

Pass: both exit with 0.

If it fails: conflicts are almost always in the lists every connector appends to
(`$SPECS/src/all_specs.ts`, `$SPECS/src/connector_icons_map.ts`, `.github/CODEOWNERS`,
`docs/reference/toc.yml`, `docs/reference/connectors-kibana/_snippets/data-context-sources-connectors-list.md`).
Keep both sides, and check that every entry is still a complete block.

### 1. Lint and format

```bash
node scripts/lint --fix $FILES
node scripts/oxfmt $FILES
node scripts/oxfmt --check $FILES
```

Pass: all exit with 0.

If it fails: what `--fix` leaves behind needs a code change.

### 2. Types

```bash
node scripts/type_check --project $SPECS/tsconfig.json
```

Pass: exit code 0. If the PR changes files in another package, run it for that package's `tsconfig.json`
too.

### 3. The connector's tests

```bash
node scripts/jest $SPECS/src/specs/$FOLDER
```

Pass: no failed test.

If it fails: when you changed a schema limit, a default or an error message on purpose, update the test
that asserts the old value.

### 4. The shared contract tests

```bash
node scripts/jest $SPECS/src/connector_spec_quality_contract.test.ts
node scripts/jest $SPECS/src/connector_spec_input_formats.test.ts
```

Pass: no failed test. A failure names the connector, the action and the rule.

### 5. Vendor API artifacts

```bash
node scripts/connector_vendor_api --connector $TYPE_ID --check
```

Pass: the output says the artifacts are up to date.

If it fails: a request changed after the last recording. Run the command without `--check` and commit
the whole `vendor_api/` folder.

### 6. Vendor API contract

```bash
node scripts/jest src/platform/packages/shared/kbn-connector-vendor-api-tooling/src/record_connectors/connector_spec_vendor_api_contract.test.ts -t $FOLDER
```

Pass: at least one test ran and none failed. If the summary shows every test skipped, the `-t` filter
matched nothing: that isn't a pass. Use a part of the connector's name that appears in the test titles.

If it fails: an action sends a request the recorded vendor spec doesn't describe. Fix the request. See
"Record the vendor API contract" in `create-connector` for overlays and exemptions.

### 7. Quick checks

```bash
C=.buildkite/scripts/steps/checks
node scripts/quick_checks --checks "$C/file_casing.sh,$C/i18n.sh,$C/licenses.sh,$C/ts_projects.sh,$C/jest_configs.sh,$C/test_files_missing_owner.sh,$C/oxfmt.sh"
node scripts/generate codeowners
node .buildkite/scripts/steps/checks/verify_codeowners_teams.ts
```

Pass: all exit with 0, and `git status` shows no new change. This takes about a minute.

These are the checks of CI's `Quick Checks` step that a connector PR can break: file names, i18n,
licence headers, project and Jest configs, test file owners, formatting and CODEOWNERS.

Don't run `node scripts/quick_checks` without `--checks` as a gate. The full list takes about half an
hour, and it includes checks of the CI system itself that can fail on a developer machine while they
pass in CI. Its CODEOWNERS check also skips itself outside CI, which is why the two commands above run
it directly.

If it fails on the teams check: every team named in `.github/CODEOWNERS` must be in
`src/platform/packages/private/kbn-code-owners/teams.jsonc`. Don't add a team yourself; report it.
For other failures, commit the files the check rewrote and run it again.

### 8. The branch check

```bash
node scripts/check --scope branch --base-ref origin/main
```

Pass: exit code 0. This is the `Local Check` step in CI: lint, Jest for what the branch touches, and
types. Expect about ten minutes: it runs the Jest configs of every package the branch touches, not only
the connector's tests.

If a step passed alone but fails here, the failure is in a file outside the connector's folder, usually
a shared test or fixture.

### 9. Docs

```bash
docs-builder build --strict
```

Pass: the summary line reads `0 Errors / 0 Warnings`. Install the tool from
https://github.com/elastic/docs-builder#installation.

If it fails with "Substitution key is undefined": use a key that other pages under `docs/` use. If the
error names a page this PR doesn't change, merge `origin/main` and run it again.

This is the `docs-build` check in GitHub Actions. It isn't required for merging, so a page that fails
it can land, and then it fails for every later PR that changes docs.

### 10. Workflow graph fixture

Only when the spec's `supportedFeatureIds` include `workflows`: check that
`x-pack/platform/plugins/shared/workflows_management/test/scout/ui/fixtures/graph_rebuild/` has a
connector entry in `fixtures.ts` and one step in `workflows/connectors.yaml` for this connector. The
step's `with` must list every input that has a schema default, with the default's value, because the
visual builder writes defaults when it inserts a step.

The Scout test that uses the fixture runs in CI only.

## What you can't run locally

The FTR and Scout lanes of `kibana-ci`. A connector PR rarely breaks them, apart from the fixture in
step 10.

## What to hand to a maintainer

Report these to the user instead of trying them:

- starting Kibana CI, and approving the GitHub Actions workflow runs on a fork PR
- the `release_note:*` and `backport:*` labels
- the code owner's approval

## When CI fails after all this

- Ask for the name of the failed step exactly as the PR shows it, and for the log excerpt. Find the
  step in the table below, run its local equivalent, and fix what it reports.
- A failed test in a file this PR doesn't touch, in an FTR or Scout lane, is usually a flaky test.
  Search the repository's issues for the test's title with the `failed-test` label. If an open issue
  exists, change nothing and ask for the build to be run again.
- A `release-notes` check that failed right after the PR was opened ran before the labels were added.
  It can't be fixed by running it again. Ignore it once a later run of the same check passes.
- Checks that show "waiting for approval", or never start, need a maintainer. Don't push empty commits
  to trigger them.

## Where CI defines each step

The steps of a PR build are listed in `.buildkite/pipeline-utils/step-library/steps/pull_request_base.ts`
and `local_check.ts` in the same folder.

| Step on the PR | Script | Local equivalent |
| --- | --- | --- |
| Quick Checks | `.buildkite/scripts/steps/quick_checks.sh`, which runs the list in `.buildkite/scripts/steps/checks/quick_checks.json` | step 7, a subset |
| Local Check | `.buildkite/scripts/steps/checks/local_check.sh` | step 8 |
| Linting | `.buildkite/scripts/steps/lint.sh` | step 1 |
| Linting (with types) | `.buildkite/scripts/steps/lint_with_types.sh` | `node scripts/lint_with_types` |
| Check Types | `.buildkite/scripts/steps/typecheck/check_types.sh` | step 2 |
| Jest Tests | the connector's tests and the contract tests | steps 3, 4 and 6 |
| CODEOWNERS, inside Quick Checks | `.buildkite/scripts/steps/checks/verify_codeowners.sh` and `verify_codeowners_teams.ts` | step 7 |
| `docs-build` | `.github/workflows/docs-build.yml` | step 9 |
| `release-notes` | `.github/workflows/release-notes.yml` | none: it reads the PR's labels |

`src/dev/run_check.ts` has what `node scripts/check` runs and in which order.
