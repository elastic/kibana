# @kbn/failed-test-reporter-cli

CLIs that turn CI test results into GitHub issues on `elastic/kibana`.

## `node scripts/report_failed_tests`

Reads the JUnit and Scout reports of a CI job and files or updates one `failed-test` issue per
failing test. Run by `.buildkite/scripts/lifecycle/post_command.sh` after every job. With
`--report-failing-suites` it also files one `Failing … suite` issue per test file whose tests
broke, by the Scout test events, in `elastic/kibana` or the `--failing-suites-repo owner/name`
given: after 20 passing builds, they failed every attempt of one build and failed in another
within 5 builds, whether that one passed on retry or not.
A suite that already has an issue of its own, flaky
or failing, gets a comment on it instead: at most once a day for each pipeline, branch and run scope
while the break lasts (`failing.postedAt` in the issue's metadata), and right away when the issue is
closed and was updated in the last 30 days, which reopens it. The comment opens with how many tests
are failing, where and for how long ("🔴 **2 tests still failing on `main`** for 3 days (4 builds)
since 20 Dec", "still" once the break was posted on the issue before), then has the failures table
of the issue (below), with the last build the tests passed in as its last row, and the tests. Each
post also adds the break's tests, branch and pipeline to the issue's `flaky-test-suite` metadata, so
`/skip` skips the suite on that branch too.
A build has failed every attempt once the job's retry reported the test too, and counts as the
other failing build until then; on a pipeline whose jobs aren't retried, like the Elastic Cloud
ones, `FAILING_SUITES_JOB_RETRIES=0` counts it on its one attempt.
A build that declares a run scope (`SCOUT_TEST_RUN_SCOPE`) is only compared with the builds of
that scope: an ES forward compatibility build with those of the same Elasticsearch minor.
Builds of another repository than `elastic/kibana` get no link to the commits in between.

A `Failing … suite` issue reads top to bottom as a flaky suite issue does (below):

- one bold line with the number of failing tests, the suite and the branch. What sets the builds
  apart follows the branch when no target says it: "with FIPS", "with Elasticsearch 9.7";
- the failing tests, a row each: a button to the test's history dashboard and its title;
- the owners and the issues it replaces ("Previously tracked in #N"), on one line;
- the failures, in a table with a row per failing build, dated and newest first, the first marked
  "(latest)", and a column per Scout target ("Serverless Search · MKI"). A cell says what the
  build's runs did on the target, "🟥 Failed in #N", "🟨 Passed on retry in #N" or "⏳ Retry pending
  in #N", and links to the job they failed in. A framework that records no target has one column,
  named after the pipeline. Of more than 5 failing builds, the latest 4 and the first are named,
  with the number of those in between;
- the errors of those failures under "Errors", as in a flaky suite issue: each with its share of
  the failed runs and its latest job, the most common in full and the rest collapsed, so it shows
  whether every failure is the same one. An error names the tests that hit it and the targets it
  was seen on when that is not all of them;
- a warning that asks the owners to skip the tests, so CI stays stable, and to look into the
  latest failing build to tell a product bug from a problem with the test: the link opens the job
  the tests failed in. The changes since the tests last passed follow, when both commits are known.

`REPORT_FAILED_TESTS_PER_TEST_ISSUES=false` keeps it from opening or updating per-test issues: a
failure that a suite issue tracks still bumps it, and one that none tracks is indexed and written
to the failure report but touches no issue, not even a per-test issue about the test. Its suite
issue comes from `report_flaky_test_issues` below once it qualifies as flaky, or from
`--report-failing-suites` once it breaks. Both replace the per-test issues with the
suite issue (see "Which issues count as tracking a test"): the consistent failure check of such a
job, and the flaky report with `--replace-per-test-issues`. Unset or `true` (the default) is the
legacy behaviour, where every failure opens or updates a per-test issue. It only disables the
per-test issues: `--report-failing-suites` still files `Failing … suite` issues. Set it in the pipeline env
next to `REPORT_FAILED_TESTS_TO_GITHUB`, only on pipelines the flaky report reads
(`FLAKY_TESTS_PIPELINES` of `kibana-report-flaky-tests`) and together with `REPORT_FAILING_SUITES`,
anywhere else a new failure would never get an issue. Flip it back to fall back to the legacy
reporting at any time.

Issues for FTR, Jest (unit and integration), Cypress and Scout tests link to the
[Single test history](https://ops.kibana.dev/s/ci/app/dashboards#/view/test-failure-history)
dashboard in the CI space, which shows the test's daily passed and failed attempts, its daily
failure percentage and its recent failed attempts with their Buildkite jobs. Existing issues get
the link the next time the reporter updates them; failure comments on `main` include it too.
Tests without an exact file path get no link.

For every failure the reporter asks ci-stats which `failed-test` issue tracks the test, by name,
file or Scout test id, and links it from the failure's HTML report, the Buildkite annotation and
the Slack message. If that issue is a suite issue, flaky or failing (see below), only its count
goes up, without a comment or a reopen: the flaky report posts where the suite is still flaky and
reopens it, and `--report-failing-suites` posts breaks. A job that doesn't run that check on the
same repository, `elastic/kibana`, reopens the issue and comments on it as on a per-test issue,
naming the test, as nothing else would post its breaks. The count is kept in the issue's
`failed-test` metadata; the flaky report's body and `flaky-test-suite` metadata are left alone.

## `node scripts/report_flaky_test_issues`

Files one `failed-test` issue per flaky test suite, from the report written by
`node scripts/scout discover-flaky-tests`, and keeps those issues up to date while the suite stays
flaky. The `kibana-report-flaky-tests` pipeline runs it every 2 hours, after the report is
generated.

```bash
node scripts/scout discover-flaky-tests --pipelines kibana-on-merge --lookbackDays 7 --classifications flaky
GITHUB_TOKEN=... node scripts/report_flaky_test_issues --input .scout/flaky_tests.json --dry-run
GITHUB_TOKEN=... node scripts/report_flaky_test_issues --input .scout/flaky_tests.json --github-repo elastic/appex-qa-ai
```

`--dry-run` reads the real issues and logs what would be filed or updated without writing
anything. `--github-repo owner/name` files the issues in another repository, e.g. a sandbox. What
was done for each suite is logged and written as JSON to `--summary-path`. A GitHub write that
fails is logged, the run goes on with the next suite and exits non-zero at the end.

### Failures across pull requests

The scheduled report files or updates a suite issue when all three conditions hold:

- The suite failed in **at least 7 distinct PRs in the last 5 days**.
- In at least 2 of those PRs, the merge base was at most 24 hours old when the suite failed.
- At least one qualifying failure occurred in the last 24 hours. It can be on any of those PRs.

Scout compares `buildkite.merge_base_timestamp` with the failure time. A PR with a missing
timestamp can count toward the total of 7 but cannot be one of the 2 required for the age check.
This check helps avoid filing issues for failures already fixed on the target branch.

Branch rules still use 7 days. A suite that qualifies both ways gets one issue. The same issue
cap, skip checks, comment cooldown and reopen grace period apply.

Scout counts distinct `buildkite.branch` values (usually `owner:branch`) on `kibana-pull-request`
per framework, file and describe block. Commits, retries and different tests on the same branch
count once. This can undercount PRs when a branch is reused, for example by Renovate.

Each contributing test must pass or recover in the same setup and target branch. Scout excludes
infrastructure-only failures and breakages before rechecking all three conditions.
Branch filters refer to PR targets.

Run `node scripts/scout discover-flaky-tests --classifications flaky --minFailedPRs 7 --prLookbackDays 5 --prRecentHours 24`
to generate the report locally. The CLI defaults to branch rules only. Set
`FLAKY_TESTS_MIN_FAILED_PRS=0` to turn off this rule in CI. The scheduled job uses
`FLAKY_TESTS_PR_LOOKBACK_DAYS` for the PR window (capped at the report window) and
`FLAKY_TESTS_RECENT_FAILURE_HOURS` for recency.

In `flaky_tests.json`, each contributing test in `flaky` records its head refs, the subset
that passed the merge base age check (`freshHeadRefs`), target branches and latest qualifying
failure in `pullRequestFailures`. Tests that qualify only through PRs use PR build counts and
have no qualifying branch. The reporter rechecks all three conditions after the report cap
and skip checks.

If PR discovery fails, Scout logs a warning and continues with branch results.

### What counts as flaky

A test is flaky when, on a single branch within the report window, it ran in at least `minBuilds`
builds (default 10), failed in at least `minFailedBuilds` of them (default 2) and in at least
`minFailRate` of them (default 3%), and passed at least once or recovered on a retry anywhere in
the window. Thresholds are checked per branch, so a clean branch cannot hide a flaky one; the
branch a test qualified on is recorded as `flakiestBranch`. Tests that never passed in the window
are consistently failing, not flaky, and are not reported.

A test is also flaky on a branch when it failed in at least `minRecentFailedBuilds` (default 3) of
its newest `recentBuilds` builds there (default 15), whatever its rate over the window: a test that
just started failing often is reported before its failures add up to `minFailRate`. The branch
still needs `minBuilds` builds, and the issue shows "**3** of the last 15" for such a test.

With `--judgedTogether` (`FLAKY_TESTS_JUDGED_TOGETHER` in the pipeline: `kibana-on-merge`,
`kibana-security-solution-on-merge` and `kibana-batch-testing`, which run the same tests in the
same local environment), only those pipelines' builds are counted together, those the report
doesn't read ignored. Every
other pipeline is judged per branch on its own: those running the tests in another environment,
FIPS mode (`kibana-fips`), newer Elasticsearch versions
(`kibana-es-forward-compatibility-testing-9-dot-x`) and Elastic Cloud (ECH and MKI), with far fewer
builds. A test failing 4
of the 14 FIPS builds on `main` is flaky there, even with 500 clean on-merge builds of `main`.
Their branch entries carry the pipeline (`byBranch[].pipeline`), and the issue says what sets it
apart: "`main` with FIPS", "`main` on Elastic Cloud (ECH)", or "`main` in `some-pipeline`" for a
pipeline it has no words for. The issue's `suite.branches` only lists the branch, so `/skip` skips
the suite on that branch in every pipeline. A pipeline added to the report is judged on its own
unless it is added to those judged together too.

Breakages don't count as flakiness. A breakage is a run of at least 3 builds in a row in one
pipeline, run scope, config and target where the test failed every attempt, with less than a 1%
chance for a test failing every attempt at random as often. A build where a retry passed ends the
run: a test
that fails, then passes on a retry, build after build is flaky, not broken, and stays in the report.
A test in a breakage up to its latest build is broken right now and is dropped from the report, as
it's the consistently failing check's to report. A test whose breakages are over is checked against the
thresholds again without their builds: it's dropped if it no longer clears them, and otherwise
kept, counted and ranked without those builds. Each test dropped this way is logged with the
breakage that dropped it, or the longest one, and each test kept with how many builds it lost.

Infra failures don't count as flakiness either. A build where every failed attempt of the test
matches an infra failure rule (`INFRA_FAILURE_RULES` in `@kbn/scout-reporting`, the rules the failed
test reporter files no issue for: Elastic Cloud login, missing test roles, refused connections,
bundles the CDN didn't serve) doesn't count as a failed build of the test. It still counts as a
build, unlike the builds of a past breakage. The test is dropped if it no longer clears the
thresholds, and otherwise kept, counted and ranked without those failures. A build with one failure
matching no rule still counts as failed.

Tests that were fixed since are dropped too. On every branch the test qualifies on, its last failure
was at least 24 hours before the end of the window, and it has passed enough builds since then
that, failing as often as before, it would have failed at least 1.5 times on average. The failure
rate leaves out the breakage builds, but a breakage still counts as its last failure, as the test
may have changed to end it. For a test failing 8% of its builds, that's 19 builds. Only
the pipelines, configs and targets where the test failed are counted, so a test can only look less
fixed for it.

The reporter checks skips for branch builds and PR builds independently. It drops a branch
qualification when the latest run in every pipeline, config and target was a skip on every branch
the test failed on. Seven active PRs targeting `9.5` can still qualify the suite after a skip on
`main`. If every test is skipped, the suite gets no issue (`all-tests-skipped`).
Use `--no-omit-skipped-tests` to keep skipped tests.

### What gets an issue

Flaky tests are grouped into suites: one per framework, file and `describe` block. Tests without
a suite title in the report form one suite per file.

A suite gets an issue when at least one of its tests is not tracked yet (below), worst suites
first and at most `--max-new-issues` per run (default 10, a later run files the rest). The suite
must also have failed in the
last `--recent-failure-hours` of the report window (default 24, 0 disables), or it gets its issue
once it fails again (`no-recent-failure`). The issue is titled
`Flaky <Framework> [UI|API] suite: <suite title>` (`Flaky Scout API suite: …`,
`Flaky Jest integration suite: …`) and labelled `failed-test` plus the owning teams' labels (in
`elastic/kibana` only). The teams are the file's owners in CODEOWNERS on `main`, where the report
runs and where the `failed-test-label` triage script reads them from. The owners the report
recorded, on the branch each test failed on, are only used for a file without an owner on `main`.
The body leads with numbers and tables to scan, in words that need no knowledge of the pipelines.

It opens, under no heading, with a link to the suite's file and a table of its tests, a row each
with the test's own numbers:

|          | Test              | Rank on `main` | Days failed     | Failed builds on `main`                    |
| -------- | ----------------- | -------------- | --------------- | ------------------------------------------ |
| (button) | `sorts by status` | **Top 5**      | **6** of last 7 | 🔴 **49** of 509 (10%) · `kibana-on-merge` |
| (button) | `filters by tag`  | -              | **2** of last 7 | **12** of 509 (2%) · `kibana-on-merge`     |

- a button to its
  [Single test history](https://ops.kibana.dev/s/ci/app/dashboards#/view/test-failure-history);
- the number of distinct failing PRs when the suite qualifies on PRs, with the suite total above the table,
- its rank among the report's flaky tests by failed builds on `main`, when in the top 10;
- the days of the window it failed on, on a branch of the report scope. Pull requests are left
  out: the report records their days per file, not per test;
- the builds it failed on one branch: the one that makes the suite high impact (below), else one
  the test is flaky on, else any it failed on, `main` first. The branch is in the header when the
  tests share it, else in each cell ("**30** of 509 (6%) on `9.6`"). The pipelines behind those
  builds follow: the pipeline judged on its own, else those judged together the test's errors were
  seen on, the one with the most failed builds first.

A number no test has gets no column. 🔴 marks the builds that make the suite
[high impact](#high-impact-suites); the pull requests that do are marked on their row of "By
branch". At most 15 tests are listed, the rest counted. Under the table, on one line, come the
owners and the issues it replaces ("Previously tracked in #N").

Two tables follow, with the runs the suite failed in and its latest failing build on each row:

- **By branch**: a row for the pull requests, by the counts of the file on the pipeline that
  builds them (`files[].byPipeline[]`), and a row per branch of the report scope, by the counts of
  the suite's worst test (`byBranch[]`). The row of the pull requests says how many the suite's
  own tests failed in, the count 🔴 and the label go by, rather than the file's, which also covers
  its other suites. The pipelines judged together share the row of their
  branch, a pipeline judged on its own has its own ("`main` with FIPS"). The branches it ran on
  without failing are summed up in one row when there are several ("4 other branches, e.g. …"),
  and a branch every test of the suite is skipped on is marked "⏭️ skipped". Each row has a square
  per day of the window, oldest first: 🟩 for a day it only passed on, 🟨 for a day every failure
  passed on a retry, 🟥 for a day it failed on every attempt, retries included, ⬜ for one it
  didn't run on. The days come from `failedDaysAgo`, `ranDaysAgo` and `unrecoveredDaysAgo`;
  reports written before those were recorded get no squares, or no 🟨. There is no 🟨 either when
  a row that failed doesn't know its `unrecoveredDaysAgo`, as for a test the report left unchecked
  for breakages: every day it failed on is then 🟥 on all rows, and the legend under the table,
  in small text, says so.
- **By environment**: a row per Scout target (`byTarget[]`), in words that say where the servers
  under test ran ("Stateful, local with FIPS", "Serverless Security (complete), local",
  "Stateful, on Elastic Cloud (ECH)"). Those it failed on come first, marked 🟡. Those it didn't
  are marked 🟢, the ones that ran in the same places sharing a row ("Serverless Observability
  (complete, logs essentials): local, on Elastic Cloud (MKI)"). A note under the table, in small
  text, says what the marks mean and that the runs leave out the pull requests (when the suite
  has a row for them and their pipeline is outside the report scope), then what "local" means,
  once rather than on every row: Kibana and Elasticsearch run on the same machine as the tests,
  not on Elastic Cloud, and serverless is simulated there (said when a serverless target ran
  locally). A suite of a framework without Scout targets has no such table.

The pipelines outside the report scope the file failed on are under them, collapsed ("Other
pipelines it failed on"), a row each with the branches it failed on. The report leaves out the
pipelines the file only passed on.

**Errors** shows the most common error in full and collapses the rest. For suites that qualify
on PRs, it lists errors from qualifying builds first, ranked by the number of distinct PRs that
hit each error. A retry or a second test on the same PR counts once. The message and job link
come from the latest qualifying occurrence of that error.

For suites that qualify on a branch, the section also shows errors seen outside PRs, with their
share of failed runs and the latest build in the report scope when available. An error shared
with the PR rule appears once. If only a branch rule qualified the suite, the section also
lists PR-only errors seen in at least 5 distinct PRs each, after the branch errors. This display
threshold does not affect filing. A suite that qualifies on PRs can show several different
errors even when no individual error occurred in 7 PRs.

Issues that mention the same file follow, as possibly related. The body ends with a tip saying
that an AI agent reviews the failures (the `failed-test-investigator` workflow, started by the new
issue), and how to skip the test in the meantime.

### High impact suites

A suite is high impact when, within the report window:

- one of its tests failed 40 builds or more of one branch, or 20% or more of at least 50 builds,
  pull requests left out. The count is there for busy branches, where a low rate is still many
  failed builds: 9% of a week of `main` is about 40. Or
- its tests failed in 100 pull requests or more. For suites qualifying on PRs, the count uses
  distinct qualifying head refs. Otherwise it uses the head refs in test errors across pipelines.

Its issue is labelled `impact:high`, so the suites that fail the most builds stand out from the
other `failed-test` issues: when the issue is filed, or by the first report that finds the
suite high impact after that. That report comments right away, even when no comment is due, as a
label alone notifies nobody.

A refresh that adds it says why at the end of its comment, with the numbers that got it the
label: "Adding the `impact:high` label because, in the past 7 days, a test failed 42 builds on
`main` (threshold: 40) and the suite failed in 107 pull requests (threshold: 100)." A new issue
marks the numbers that make it high impact with 🔴: the builds in its tests table, the pull
requests on their row of "By branch".

The label is added once (`report.highImpactAt` in the metadata records the report that did). It is
not removed when the suite fails less, and not added again when someone removes it.

### Which issues count as tracking a test

- An open `failed-test` issue about the test (the per-test issues `report_failed_tests` files),
  about the suite, or about the whole file.
- A closed one, as long as the test has not failed since it was closed, or only within
  `--reopen-grace-hours` of the close (below). Once it fails again the closed issue stops
  counting, and the new suite issue names it in a "Previously tracked in #N" line
  (`supersedes` in the summary). Without this, a closed issue would keep the
  suite silent for up to `--closed-since-days`: once `report_failed_tests` stops writing, its per-test issues get no
  new comments and the stale sweep closes them. The suite's own issue is the exception: it is
  reopened instead (below).
- Closed issues last updated more than `--closed-since-days` ago (default 365) are not looked at.

With `--replace-per-test-issues` (`FLAKY_TESTS_REPLACE_PER_TEST_ISSUES=true` in the pipeline),
for when CI no longer updates per-test issues, an open per-test issue doesn't count: the suite gets
its issue anyway. Once that issue is filed or refreshed, the open per-test issues of its flaky
tests are closed as its duplicates (`replaced` in the summary). An issue lists them in a
"Previously tracked in #N" line at the end of its summary, on the line of its owners
(`suite.previousIssues` in its hidden data; at the end of the text of an issue filed without
sections), and the comment of the refresh names
them: one is posted for them even when `--comment-cooldown-days` isn't up. Each per-test issue
gets a comment: "Now tracked in #M, together with the other tests of its suite. New failures will
be reported there, so this issue is closed as a duplicate." It is
closed before the comment is posted, as the failed-test Slack alert and investigator skip
comments on closed issues; on an open per-test issue they would take the comment for a new
failure. An issue labelled `skipped-test` is left open and linked as possibly related, as it
tracks a skip. The consistent failure check of `report_failed_tests` replaces the per-test
issues of the tests it finds broken the same way, on a job with
`REPORT_FAILED_TESTS_PER_TEST_ISSUES=false`: a new issue names them next to each test of its list,
and an existing issue lists them in its line, named by the 🔴 comment, posted for them even when
the break was posted less than a day ago.

While issues are filed in a sandbox, the issues of `elastic/kibana` count too (`--tracking-repo`,
default `elastic/kibana`; empty disables it, and it is skipped when it names `--github-repo`
itself). That repository is only read, never written to, and its closed issues are not linked.

### Keeping suite issues up to date

When a report finds a suite flaky again, its own issue (one about that `describe` block,
flaky or consistently failing, not a per-test one) is refreshed. Without one, an open issue about
the suite's whole file is, such as a consistently failing issue for tests in several blocks: CI
failures of the suite's tests are already counted on it. The suites of a file that share such an
issue are refreshed together, their tests named after their block, and the issue stays about the
whole file. A closed one isn't reopened for a block: the block gets an issue of its own.
`--no-update-issues` turns this off.

- The body text stays as filed. Only the hidden metadata is updated (report count, history, last
  report), once a day (UTC) and whenever a comment is posted: other runs leave the issue as it
  is. The test ids and branches recorded before are kept, so `/skip` still covers a branch
  the suite stopped failing on this week.
- A short comment on where the suite is still flaky is posted when the suite failed since the
  last one, or since the issue was filed, and at least `--comment-cooldown-days` later (default
  3), or right away when it replaces per-test issues or labels the issue `impact:high` (above).
  Failures in between are covered by the next comment. It has one line per test that failed
  there, even a single one, with the test's own numbers on each branch it's flaky on ("`sorts by
  status`: 4% of builds (18 / 441), last failed […]"), and marks the tests the issue has not shown yet, in its
  body or an earlier comment, as "(newly flaky)". On an issue no report has found flaky before, a
  consistently failing one, the first comment says "Now flaky" and lists every flaky test. How to
  skip the test is at the end of the body.
- A closed issue is reopened, with a comment, when the suite failed more than
  `--reopen-grace-hours` after it was closed (default 24). It stays closed when it was closed as a
  duplicate, or when the suite has not failed since: the report window can still hold the
  failures a fix was merged for. Failures within the grace period don't count either, as they
  can come from builds without the fix: already running when it merged, testing an older Elastic
  Cloud image, or on a release branch the backport hasn't reached yet.
- An issue that already has the report, as on a retried build, is left alone.

In CI the command posts as `elastic-vault-github-plugin-prod[bot]`, the app behind the pipeline's
short-lived GitHub token. In `elastic/kibana`, its comment on an open `failed-test` issue runs the
failed-test alert of `elastic/kibana-operations` (`triage/`): a Slack message to the teams that
opted in to alerts for existing failures (none at the time of writing). The alert reads
`report.count` from the metadata, so the body is updated before the comment is posted. Editing a
body or reopening an issue runs no alert; a reopen does start the `failed-test-investigator`
workflow again.

The stale `failed-test` sweep closes the issues of suites that drop out of the report, as nothing
refreshes them any more.

### Hidden metadata

The body ends with `flaky-test-suite` metadata (`<!-- kibanaCiData = … -->`): the suite's file,
title, framework and test ids, the branches its tests failed on (`suite.branches`, including PR targets
and excluding head refs), the pipelines its file failed on (`suite.pipelines`), and the reports that found it
flaky (`report.count` and `report.history`, one entry a day and the last 30 kept,
`report.generatedAt`,
`report.commentedAt` once a comment was posted, in `report.shownTestIds` the tests the body
and the comments have shown, and `report.highImpactAt` once it was labelled `impact:high`). This
command uses it to recognise its own issues;
`elastic/kibana-operations` (`triage/`) reads it too: `/skip` for the `describe` block to skip and
the branches to skip it on, the failed-test alerts for the pipelines and the report count.

### How issues are matched

The command lists every open `failed-test` issue and the closed ones updated in the last
`--closed-since-days` through the issues API, about a hundred requests, and matches them locally.
It does not use the search API: its 30 requests a minute are shared with every CI job using the
same token, and its 1000-result cap and 256-character queries drop issues silently. Issues are
indexed by the file names they mention (JUnit's `path·ts` spelling restored), the Jest directory
in their classname and the Scout test id, so a suite is only compared with the issues that could
be about it. An issue matches a suite as:

- `suite`: its `flaky-test-suite` metadata names the file, and the suite title unless it is about
  the whole file;
- `test`: a per-test issue from `report_failed_tests` about one of the flaky tests, by Scout test
  id, or by test name together with the file (for Jest, the directory in the classname);
- `moved`: same test and file name at another location, i.e. the file moved since;
- `file`: it only mentions the file, for another test; linked as related, never counts as tracking
  the suite.
