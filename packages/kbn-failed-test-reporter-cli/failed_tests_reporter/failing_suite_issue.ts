/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'path';
import {
  verdictOf,
  type BuildRun,
  type BuildVerdict,
  type TestFramework,
} from '@kbn/scout-reporting';
import {
  FLAKY_TEST_SUITE_METADATA_PREFIX,
  readFlakySuiteIssueMetadata,
  suiteIssueTitle,
  summaryLine,
  type FlakySuiteIssueMetadata,
} from '../flaky_test_issues/issue_body';
import {
  andList,
  buildkiteJobUrl,
  codeBlock,
  collapsed,
  dashboardButton,
  formatDay,
  formatFullFailureMessage,
  formatPercent,
  inlineCode,
  issueList,
  KIBANA_BLOB_URL,
  NBSP,
  pipelinePlace,
  plural,
  scopeEnvironment,
  table,
  targetEnvironment,
  targetKind,
  type PreviousIssues,
} from '../flaky_test_issues/markdown';
import { getIssueMetadata, updateIssueMetadata } from './issue_metadata';

const KIBANA_COMPARE_URL = 'https://github.com/elastic/kibana/compare';

/** A Scout target a test failed on, as the test events record it. */
export interface FailingTarget {
  mode: string;
  type: string;
}

/** A test of a failing suite: what the issue lists it as and matches it on. */
export interface FailingTest {
  testId: string;
  /** The describe blocks and the title, as the framework names the test. */
  title: string;
}

/** The builds the suite's tests failed in on one Scout target. */
export interface TargetFailures {
  /** Absent for a framework that records no target (Jest, FTR, Cypress). */
  target?: FailingTarget;
  /**
   * A run per failing build, oldest first: what the test that did worst in the build did, with
   * the job it failed in.
   */
  builds: BuildRun[];
}

/** An error the suite's tests failed with in the failing builds. */
export interface FailingError {
  /** The message of the newest failure with it. */
  message: string;
  /** Failed runs with the error; a run is a test in a build on a target. */
  runs: number;
  /** The tests that hit it. */
  testIds: string[];
  /** Modes of the Scout targets it was seen on; none for a framework that records no target. */
  targetModes: string[];
  /** The newest failure with it: when, and the build and job it was in. */
  latest: Pick<BuildRun, 'build' | 'buildUrl' | 'jobId' | 'lastAt'>;
}

/**
 * A test file whose tests broke on one pipeline and branch: after passing they failed every
 * attempt of one build and failed in another close by, a break rather than flakiness.
 */
export interface FailingSuite {
  filePath: string;
  framework: TestFramework;
  /**
   * Title of the describe block every failing test is in; absent when they span several or the
   * framework reports none, the issue is then about the whole file.
   */
  suiteTitle?: string;
  configPath?: string;
  /** What the config runs (`ui-test`, `api-test`, ...), when the events record it. */
  configCategory?: string;
  owners: string[];
  tests: FailingTest[];
  /** The builds the test that broke first failed in since the break began, oldest first. */
  failingBuilds: BuildRun[];
  /** The last build the tests passed in before those, when it is on record. */
  lastPassingBuild?: BuildRun;
  /** The Scout target the test that broke first ran on. */
  leadTarget?: FailingTarget;
  /** The failing builds of every broken test, per Scout target, the targets in order of mode. */
  failures: TargetFailures[];
  /** The errors of those failures, the one with the most failed runs first. */
  errors: FailingError[];
  /** Failed runs with an error on record, what the share of an error is out of. */
  erroredRuns: number;
}

export interface FailingSuiteIssueContext {
  pipeline: string;
  branch: string;
  /** The run scope the failing builds share, when the history was read for one. */
  runScope?: string;
  /** Numbers of issues that mention the suite's file or are about some of its tests. */
  relatedIssues?: number[];
  /** The per-test issues of its tests closed as its duplicates once it is filed. */
  previousIssues?: PreviousIssues;
  /** When the issue is filed, recorded as the break's first post for its `postedAtKey`. */
  postedAt?: Date;
  /** When the break was last posted on the issue a comment is for. */
  previousPostAt?: Date;
}

/**
 * When a break of the suite was last posted on the issue, by `<pipeline> <branch> <run scope>`: the
 * body that filed it, then each comment of the consistent failure check. Kept in the
 * `flaky-test-suite` metadata, which the daily flaky report merges into rather than replaces.
 */
export type FailingPostedAt = Record<string, string>;

/** The suite metadata a failing suite issue records, the fields a break knows. */
export type FailingSuiteIssueMetadata = Pick<
  FlakySuiteIssueMetadata,
  | 'suite.filePath'
  | 'suite.title'
  | 'suite.framework'
  | 'suite.testIds'
  | 'suite.branches'
  | 'suite.pipelines'
> & { 'failing.postedAt'?: FailingPostedAt };

/** The key of a pipeline, branch and run scope, when the build has one, in `failing.postedAt`. */
export const postedAtKey = ({
  pipeline,
  branch,
  runScope,
}: Pick<FailingSuiteIssueContext, 'pipeline' | 'branch' | 'runScope'>): string =>
  runScope ? `${pipeline} ${branch} ${runScope}` : `${pipeline} ${branch}`;

/** `failing.postedAt` of an issue body, empty when it records none. */
export const failingPostedAt = (body: string): FailingPostedAt => {
  const value: unknown = getIssueMetadata(
    body,
    'failing.postedAt',
    undefined,
    FLAKY_TEST_SUITE_METADATA_PREFIX
  );
  if (typeof value !== 'object' || value === null) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  );
};

/** `Failing Scout UI suite: Discover ES|QL mode`, or the file name without a suite title. */
export const failingSuiteIssueTitle = (suite: FailingSuite): string =>
  suiteIssueTitle('Failing', suite);

/**
 * The same `flaky-test-suite` metadata as a flaky suite issue carries, so ci-stats, the failed
 * test reporter and `/skip` treat the issue as tracking the suite's tests on this branch.
 */
export const failingSuiteIssueMetadata = (
  suite: FailingSuite,
  { pipeline, branch, runScope, postedAt }: FailingSuiteIssueContext
): FailingSuiteIssueMetadata => ({
  'suite.filePath': suite.filePath,
  ...(suite.suiteTitle ? { 'suite.title': suite.suiteTitle } : {}),
  'suite.framework': suite.framework,
  'suite.testIds': suite.tests.map((test) => test.testId),
  'suite.branches': [branch],
  'suite.pipelines': [pipeline],
  ...(postedAt
    ? {
        'failing.postedAt': {
          [postedAtKey({ pipeline, branch, runScope })]: postedAt.toISOString(),
        },
      }
    : {}),
});

/**
 * The suite metadata of an issue a break is posted on, with the break's tests, branch and pipeline
 * added to what it recorded: `/skip` skips the suite on every recorded branch, so a suite filed for
 * `main` that breaks on `9.6` gets skipped there too. The pipeline moves last, as the failed-test
 * alerts read the latest failure last.
 */
export const breakSuiteMetadata = (
  body: string,
  suite: FailingSuite,
  { pipeline, branch }: Pick<FailingSuiteIssueContext, 'pipeline' | 'branch'>
): Pick<FailingSuiteIssueMetadata, 'suite.testIds' | 'suite.branches' | 'suite.pipelines'> => {
  const recorded = readFlakySuiteIssueMetadata(body);
  const pipelines = recorded?.['suite.pipelines'] ?? [];
  return {
    'suite.testIds': [
      ...new Set([
        ...(recorded?.['suite.testIds'] ?? []),
        ...suite.tests.map(({ testId }) => testId),
      ]),
    ],
    'suite.branches': [...new Set([...(recorded?.['suite.branches'] ?? []), branch])],
    'suite.pipelines': [
      ...pipelines.filter((recordedPipeline) => recordedPipeline !== pipeline),
      pipeline,
    ],
  };
};

/** What the attempts of a failing build did, as the failures table says it before the build. */
const FAILURE_CELLS: Partial<Record<BuildVerdict, string>> = {
  failed: '🟥 Failed in',
  recovered: '🟨 Passed on retry in',
  pending: '⏳ Retry pending in',
};

/** What the failures table says before the last build the tests passed in. */
const PASSED_CELL = '🟩 Passed in';

/** The commits from one build's to another's, when both are known. */
const compareUrl = (from: BuildRun, to: BuildRun): string | undefined =>
  from.commit && to.commit ? `${KIBANA_COMPARE_URL}/${from.commit}...${to.commit}` : undefined;

/**
 * `` on `main` ``, with what sets the builds apart when no target says it: `` on `main` with
 * FIPS ``, `` on `8.19` with Elasticsearch 9.7 ``, and `` on `main` on Elastic Cloud (MKI) `` for
 * a framework that records no target. A target on Elastic Cloud already says where it ran. The
 * pipeline is not named: the builds link to it.
 */
const whereItFails = (suite: FailingSuite, ctx: FailingSuiteIssueContext): string => {
  const environment = scopeEnvironment(ctx.runScope);
  const place = environment ? `with ${environment}` : pipelinePlace(ctx.pipeline);
  const onCloud = suite.failures.some(({ target }) => target?.type === 'cloud');
  return `on ${inlineCode(ctx.branch)}${place && !onCloud ? ` ${place}` : ''}`;
};

/** `` **2 failing tests in [`Discover ES|QL mode`](…) on `main`** ``: how many tests of which suite, where. */
const opening = (suite: FailingSuite, ctx: FailingSuiteIssueContext): string => {
  const subject = suite.suiteTitle ?? Path.basename(suite.filePath);
  return (
    `**${plural(suite.tests.length, 'failing test')} in ` +
    `[${inlineCode(subject)}](${KIBANA_BLOB_URL}/${suite.filePath}) ${whereItFails(suite, ctx)}**`
  );
};

/** The test's title without the suite's, which the opening names. */
const titleInSuite = ({ suiteTitle }: FailingSuite, { title }: FailingTest): string =>
  suiteTitle && title.startsWith(`${suiteTitle} `) ? title.slice(suiteTitle.length + 1) : title;

/**
 * The suite's failing tests, a row each, as in a flaky suite issue: a button to the test's
 * history dashboard and its title.
 */
const testsTable = (suite: FailingSuite): string =>
  table(
    ['', 'Test'],
    suite.tests.map((test) => [dashboardButton(test.testId), inlineCode(titleInSuite(suite, test))])
  );

/** The issues the suite issue replaces, of every test, in the order of its tests. */
const previousIssueNumbers = (
  suite: FailingSuite,
  { previousIssues }: FailingSuiteIssueContext
): number[] => [...new Set(suite.tests.flatMap(({ testId }) => previousIssues?.get(testId) ?? []))];

/** The link to a build that opens the job the tests failed in, when the events record it. */
const jobLink = (
  { build, buildUrl, jobId }: Pick<BuildRun, 'build' | 'buildUrl' | 'jobId'>,
  text = `#${build}`
): string => (buildUrl ? `[${text}](${buildkiteJobUrl(buildUrl, jobId)})` : text);

/** Keeps a table cell on one line, so the columns stay as wide as what they say. */
const noWrap = (text: string): string => text.replace(/ /g, NBSP);

/** Builds the failures table names: the first failing one and the latest ones. */
const MAX_BUILD_ROWS = 5;

/**
 * The suite's failing builds, oldest first, from the targets' failures; when there are more than
 * `MAX_BUILD_ROWS`, the first one, where the break began, and the latest ones.
 */
const failingBuildRows = (
  suite: FailingSuite
): { builds: BuildRun[]; firstOnly: boolean; leftOut: number } => {
  const byBuild = new Map<number, BuildRun>();
  for (const run of suite.failures.flatMap(({ builds }) => builds)) {
    const current = byBuild.get(run.build);
    if (!current || run.lastAt < current.lastAt) {
      byBuild.set(run.build, run);
    }
  }
  const all = [...byBuild.values()].sort((a, b) => a.build - b.build);
  const leftOut = Math.max(all.length - MAX_BUILD_ROWS, 0);
  return {
    builds: leftOut > 0 ? [all[0], ...all.slice(1 - MAX_BUILD_ROWS)] : all,
    firstOnly: leftOut > 0,
    leftOut,
  };
};

/**
 * `🟥 Failed in [#123](…#job)`: what a target's runs did in a build, the link opening the job they
 * failed in; `-` for a build the tests did not fail in on the target.
 */
const failureCell = (run: BuildRun | undefined): string => {
  const outcome = run && FAILURE_CELLS[verdictOf(run)];
  return run && outcome ? `${noWrap(`${outcome} `)}${jobLink(run)}` : '-';
};

/**
 * When and where the tests failed: a row per failing build with its date, newest first and marked
 * `(latest)`, and a column per Scout target (`Stateful · ECH`), whose cells say what the build's
 * runs did there. A framework that records no target has one column, named after the pipeline.
 * `lastPass` adds the last build the tests passed in as the last row, on the target they broke
 * first on.
 */
const failuresTable = (
  suite: FailingSuite,
  ctx: FailingSuiteIssueContext,
  { lastPass = false }: { lastPass?: boolean } = {}
): string | undefined => {
  if (suite.failures.length === 0) {
    return undefined;
  }
  const { builds, firstOnly, leftOut } = failingBuildRows(suite);
  const columns = suite.failures.map(({ target, builds: runs }) => ({
    header: target
      ? noWrap(`${targetKind(target.mode)} · ${targetEnvironment(target)}`)
      : inlineCode(ctx.pipeline),
    mode: target?.mode,
    runs: new Map(runs.map((run) => [run.build, run])),
  }));
  const rows = [...builds]
    .reverse()
    .map((build, index) => [
      noWrap(`${formatDay(build.lastAt)}${index === 0 ? ' (latest)' : ''}`),
      ...columns.map(({ runs }) => failureCell(runs.get(build.build))),
    ]);
  if (firstOnly) {
    rows.splice(rows.length - 1, 0, [
      '…',
      noWrap(`${plural(leftOut, 'more failing build')} in between`),
      ...columns.slice(1).map(() => ''),
    ]);
  }
  const { lastPassingBuild, leadTarget } = suite;
  if (lastPass && lastPassingBuild) {
    const passedOn = Math.max(
      columns.findIndex(({ mode }) => mode === leadTarget?.mode),
      0
    );
    rows.push([
      noWrap(formatDay(lastPassingBuild.lastAt)),
      ...columns.map((_, index) =>
        index === passedOn ? `${noWrap(`${PASSED_CELL} `)}${jobLink(lastPassingBuild)}` : '-'
      ),
    ]);
  }
  return table(['', ...columns.map(({ header }) => header)], rows);
};

/** Errors shown: the most common in full, the next ones collapsed, as in a flaky suite issue. */
const MAX_ERRORS = 4;

/**
 * `**67% of failed runs** (4 / 6) · Latest: [#3050](…#job), 9 Dec.`, then the tests that hit the
 * error and the targets it was seen on, when it is not all of the suite's, and the full message.
 */
const errorText = (suite: FailingSuite, error: FailingError): string => {
  const share = formatPercent(suite.erroredRuns > 0 ? error.runs / suite.erroredRuns : 0);
  const tests = suite.tests.filter(({ testId }) => error.testIds.includes(testId));
  const hitBy =
    tests.length > 0 && tests.length < suite.tests.length
      ? ` Hit by ${andList(tests.map((test) => inlineCode(titleInSuite(suite, test))))}.`
      : '';
  const targets = suite.failures.filter(({ target }) => target !== undefined).length;
  const seenOn =
    error.targetModes.length > 0 && error.targetModes.length < targets
      ? ` Seen on ${andList(error.targetModes.map((mode) => targetKind(mode)))}.`
      : '';
  return (
    `**${share} of failed runs** (${error.runs} / ${suite.erroredRuns}) · ` +
    `Latest: ${jobLink(error.latest)}, ${formatDay(error.latest.lastAt)}.${hitBy}${seenOn}\n\n` +
    codeBlock(formatFullFailureMessage(error.message))
  );
};

/**
 * What the failing builds failed with, under the heading of a flaky suite issue: each error with
 * its share of the failed runs, so it shows whether every failure is the same one.
 */
const errorsSection = (suite: FailingSuite): string => {
  const [first, ...next] = suite.errors.slice(0, MAX_ERRORS);
  const rest = suite.errors.length - MAX_ERRORS;
  return [
    '### Errors',
    ...(first ? [errorText(suite, first)] : ['No failure messages were recorded for this suite.']),
    ...(next.length > 0
      ? [
          collapsed(
            plural(next.length, 'more error'),
            [
              ...next.map((error) => errorText(suite, error)),
              ...(rest > 0 ? [`and ${plural(rest, 'more error')}.`] : []),
            ].join('\n\n')
          ),
        ]
      : []),
  ].join('\n\n');
};

/**
 * What the owners are asked to do right away, in a callout: skip the tests so CI stays stable,
 * and look into the latest failing build to tell a product bug from a problem with the test. The
 * link opens the job the tests failed in. The commits between the last build the tests passed in
 * and the first failing one follow when both are known.
 */
const nextSteps = (suite: FailingSuite): string => {
  const { owners, tests, failingBuilds, lastPassingBuild } = suite;
  const { builds } = failingBuildRows(suite);
  const latest = builds[builds.length - 1] ?? failingBuilds[failingBuilds.length - 1];
  const changes = lastPassingBuild ? compareUrl(lastPassingBuild, failingBuilds[0]) : undefined;
  return [
    '> [!WARNING]',
    `> **${
      owners.length > 0 ? `${owners.map(inlineCode).join(', ')} — please` : 'Please'
    } take both steps now:**`,
    '>',
    `> - **Keep CI stable.** Temporarily skip the failing ${
      tests.length === 1 ? 'test' : 'tests'
    } or ask #kibana-operations to \`/skip\` the suite.`,
    `> - **Investigate ${jobLink(latest, `build #${latest.build}`)}.** Is this a product ` +
      `bug or a problem with the test design?` +
      (changes ? ` [Changes since it last passed](${changes}).` : ''),
  ].join('\n');
};

const relatedIssues = ({ relatedIssues: numbers }: FailingSuiteIssueContext): string | undefined =>
  numbers && numbers.length > 0 ? `Possibly related: ${issueList(numbers)}.` : undefined;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The UTC day of a date, as `formatDay` shows it, to count the days between two. */
const utcDay = (date: Date): number => Math.floor(date.getTime() / DAY_MS);

/**
 * `` 🔴 **2 tests still failing on `main`** for 3 days (4 builds) since 20 Dec ``: how many tests,
 * where and for how long, counting the builds of the failures table. `still` once the break was
 * posted on the issue before; `in 2 builds since 20 Dec` for a break within a day.
 */
const commentOpening = (suite: FailingSuite, ctx: FailingSuiteIssueContext): string => {
  const { builds, leftOut } = failingBuildRows(suite);
  const failing = builds.length > 0 ? builds : suite.failingBuilds;
  const first = failing[0];
  const days = utcDay(failing[failing.length - 1].lastAt) - utcDay(first.lastAt);
  const count = plural(failing.length + leftOut, 'build');
  const still = ctx.previousPostAt !== undefined && ctx.previousPostAt >= first.lastAt;
  return (
    `🔴 **${plural(suite.tests.length, 'test')} ${still ? 'still ' : ''}failing ` +
    `${whereItFails(suite, ctx)}** ` +
    `${days > 0 ? `for ${plural(days, 'day')} (${count})` : `in ${count}`} ` +
    `since ${formatDay(first.lastAt)}`
  );
};

/** `` **Test:** `shows results` ``, or `**Tests:**` and a list of them. */
const failingTests = (suite: FailingSuite): string => {
  const titles = suite.tests.map((test) => inlineCode(titleInSuite(suite, test)));
  return titles.length === 1
    ? `**Test:** ${titles[0]}`
    : `**Tests:**\n\n${titles.map((title) => `- ${title}`).join('\n')}`;
};

/**
 * The comment on an issue that already tracks the suite, when the check finds its tests broken:
 * how many tests are failing, where and for how long, the failures table of the issue body down
 * to the last build they passed in, then the tests. The red circle tells it apart from the daily
 * report's flaky comments at a glance.
 */
export const renderFailingSuiteComment = (
  suite: FailingSuite,
  ctx: FailingSuiteIssueContext
): string =>
  [commentOpening(suite, ctx), failuresTable(suite, ctx, { lastPass: true }), failingTests(suite)]
    .filter((section) => section !== undefined)
    .join('\n\n');

/**
 * Full issue body for a new failing suite issue, including the hidden metadata: what is failing
 * and where, the suite's tests in the table of a flaky suite issue, who owns them and the issues
 * it replaces, the builds they failed in per Scout target, the errors of those failures, then
 * what the owners are asked to do.
 */
export const renderFailingSuiteIssueBody = (
  suite: FailingSuite,
  ctx: FailingSuiteIssueContext
): string =>
  updateIssueMetadata(
    [
      opening(suite, ctx),
      testsTable(suite),
      summaryLine(suite, previousIssueNumbers(suite, ctx)),
      failuresTable(suite, ctx),
      errorsSection(suite),
      relatedIssues(ctx),
      nextSteps(suite),
    ]
      .filter((section) => section !== undefined)
      .join('\n\n'),
    failingSuiteIssueMetadata(suite, ctx),
    FLAKY_TEST_SUITE_METADATA_PREFIX
  );
