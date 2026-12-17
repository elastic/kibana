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
  buildkiteJobUrl,
  codeBlock,
  dashboardButton,
  formatFullFailureMessage,
  inlineCode,
  issueList,
  KIBANA_BLOB_URL,
  NBSP,
  pipelinePlace,
  plural,
  scopeEnvironment,
  smallText,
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
  /** What the test failed with in the job that found the break. */
  errorMessage?: string;
  /** The Scout targets it broke on; none for a framework that records no target. */
  targets: FailingTarget[];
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
  /** The builds the tests failed in since the break began, oldest first. */
  failingBuilds: BuildRun[];
  /** The last build the tests passed in before those, when it is on record. */
  lastPassingBuild?: BuildRun;
}

/** A job of a build, by the URL of the build and the job's id. */
export interface BuildkiteJob {
  buildUrl: string;
  id: string;
}

export interface FailingSuiteIssueContext {
  pipeline: string;
  branch: string;
  /** The run scope the failing builds share, when the history was read for one. */
  runScope?: string;
  /** The job that found the break, whose failures the tests' errors are. */
  job?: BuildkiteJob;
  /** Numbers of issues that mention the suite's file or are about some of its tests. */
  relatedIssues?: number[];
  /** The per-test issues of its tests closed as its duplicates once it is filed. */
  previousIssues?: PreviousIssues;
  /** When the issue is filed, recorded as the break's first post for its `postedAtKey`. */
  postedAt?: Date;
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

const buildLink = ({ build, buildUrl }: BuildRun, text = `#${build}`): string =>
  buildUrl ? `[${text}](${buildUrl})` : text;

/** `` `a` ``, `` `a` and `b` `` or `` `a`, `b` and `c` ``. */
const listOf = (items: readonly string[]): string =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0];

/**
 * What the attempts of a failing build did, in the order the comment names them, and the mark the
 * issue shows such a build with.
 */
const FAILING_VERDICTS: ReadonlyArray<{ verdict: BuildVerdict; text: string; mark: string }> = [
  { verdict: 'failed', text: 'failed every attempt', mark: '🟥' },
  { verdict: 'recovered', text: 'passed on retry', mark: '🟨' },
  { verdict: 'pending', text: 'failed with the retry pending', mark: '⏳' },
];

/** Failing builds named one by one; more are counted. */
const MAX_NAMED_BUILDS = 5;

/**
 * `[#123](…) failed every attempt, [#124](…) passed on retry`, or, for more builds,
 * `7 builds from [#121](…) to [#130](…) (5 failed every attempt, 2 passed on retry)`.
 */
const describeBuilds = (builds: readonly BuildRun[]): string => {
  const groups = FAILING_VERDICTS.map(({ verdict, text }) => ({
    text,
    links: builds.filter((run) => verdictOf(run) === verdict).map((run) => buildLink(run)),
  })).filter(({ links }) => links.length > 0);
  if (builds.length > MAX_NAMED_BUILDS) {
    const counts = groups.map(({ text, links }) => `${links.length} ${text}`).join(', ');
    const last = builds[builds.length - 1];
    return `${builds.length} builds from ${buildLink(builds[0])} to ${buildLink(last)} (${counts})`;
  }
  return groups.map(({ text, links }) => `${listOf(links)} ${text}`).join(', ');
};

/** The commits from one build's to another's, when both are known. */
const compareUrl = (from: BuildRun, to: BuildRun): string | undefined =>
  from.commit && to.commit ? `${KIBANA_COMPARE_URL}/${from.commit}...${to.commit}` : undefined;

/** `[abc1234...def5678](…/compare/abc1234…...def5678…)`, when both commits are known. */
const compareLink = (from: BuildRun, to: BuildRun): string | undefined =>
  from.commit && to.commit
    ? `[${inlineCode(`${from.commit.slice(0, 7)}...${to.commit.slice(0, 7)}`)}]` +
      `(${compareUrl(from, to)})`
    : undefined;

/**
 * Where the tests are failing (`` on `main` in `kibana-on-merge` ``), the last build they passed
 * in, what the failing builds' attempts did and the commits in between.
 * A run scope with its own environment is named: `… with Elasticsearch 9.7`.
 */
const breakDetails = (suite: FailingSuite, ctx: FailingSuiteIssueContext) => {
  const { failingBuilds, lastPassingBuild } = suite;
  const environment = scopeEnvironment(ctx.runScope);
  return {
    where:
      `on ${inlineCode(ctx.branch)} in ${inlineCode(ctx.pipeline)}` +
      (environment ? ` with ${environment}` : ''),
    builds: describeBuilds(failingBuilds),
    before: lastPassingBuild
      ? `after passing in ${buildLink(lastPassingBuild)}`
      : 'with no earlier passing run on record',
    compare: lastPassingBuild ? compareLink(lastPassingBuild, failingBuilds[0]) : undefined,
  };
};

const markOf = (run: BuildRun): string =>
  FAILING_VERDICTS.find(({ verdict }) => verdict === verdictOf(run))?.mark ?? '';

/**
 * `🟥 [#123](…) 🟨 [#124](…)`: the failing builds, oldest first, each marked with what its
 * attempts did, or, for more builds, `7 builds from [#121](…) to [#130](…): 🟥 5 🟨 2`.
 */
const markedBuilds = (builds: readonly BuildRun[]): string => {
  if (builds.length > MAX_NAMED_BUILDS) {
    const counts = FAILING_VERDICTS.map(({ verdict, mark }) => ({
      mark,
      count: builds.filter((run) => verdictOf(run) === verdict).length,
    }))
      .filter(({ count }) => count > 0)
      .map(({ mark, count }) => `${mark}${NBSP}${count}`);
    const last = builds[builds.length - 1];
    return (
      `${builds.length} builds from ${buildLink(builds[0])} to ${buildLink(last)}: ` +
      counts.join(' ')
    );
  }
  return builds.map((run) => `${markOf(run)}${NBSP}${buildLink(run)}`).join(' ');
};

/**
 * What the marks mean, in small text, once a build did something else than fail every attempt:
 * red squares alone need no legend.
 */
const marksLegend = (builds: readonly BuildRun[]): string | undefined => {
  const shown = FAILING_VERDICTS.filter(({ verdict }) =>
    builds.some((run) => verdictOf(run) === verdict)
  );
  return shown.some(({ verdict }) => verdict !== 'failed')
    ? smallText(shown.map(({ mark, text }) => `${mark} ${text}`).join(' · '))
    : undefined;
};

/**
 * `` on `main` ``, with what sets the builds apart when no target says it: `` on `main` with
 * FIPS ``, `` on `8.19` with Elasticsearch 9.7 ``, and `` on `main` on Elastic Cloud (MKI) `` for
 * a framework that records no target. A target on Elastic Cloud already says where it ran. The
 * pipeline is not named: the builds link to it.
 */
const whereItFails = (suite: FailingSuite, ctx: FailingSuiteIssueContext): string => {
  const environment = scopeEnvironment(ctx.runScope);
  const place = environment ? `with ${environment}` : pipelinePlace(ctx.pipeline);
  const onCloud = suite.tests.some(({ targets }) => targets.some(({ type }) => type === 'cloud'));
  return `on ${inlineCode(ctx.branch)}${place && !onCloud ? ` ${place}` : ''}`;
};

/**
 * `` **2 failing tests in [`Discover ES|QL mode`](…) on `main`** · 🟥 [#101](…) 🟥 [#102](…) ``:
 * how many tests of which suite, where, and the builds they failed in.
 */
const opening = (suite: FailingSuite, ctx: FailingSuiteIssueContext): string => {
  const subject = suite.suiteTitle ?? Path.basename(suite.filePath);
  return (
    `**${plural(suite.tests.length, 'failing test')} in ` +
    `[${inlineCode(subject)}](${KIBANA_BLOB_URL}/${suite.filePath}) ` +
    `${whereItFails(suite, ctx)}** · ${markedBuilds(suite.failingBuilds)}`
  );
};

/** The test's title without the suite's, which the opening names. */
const titleInSuite = ({ suiteTitle }: FailingSuite, { title }: FailingTest): string =>
  suiteTitle && title.startsWith(`${suiteTitle} `) ? title.slice(suiteTitle.length + 1) : title;

/** `Stateful · ECH`, `Serverless Security (complete) · MKI`: a target and where it ran. */
const targetCell = (targets: readonly FailingTarget[]): string =>
  targets.map((target) => `${targetKind(target.mode)} · ${targetEnvironment(target)}`).join('<br>');

/**
 * The suite's failing tests, a row each, as in a flaky suite issue: a button to the test's
 * history dashboard, its title, and the Scout targets it broke on, one per line, when a test has
 * any.
 */
const testsTable = (suite: FailingSuite): string => {
  const withTargets = suite.tests.some(({ targets }) => targets.length > 0);
  return table(
    ['', 'Test', ...(withTargets ? ['Environment'] : [])],
    suite.tests.map((test) => [
      dashboardButton(test.testId),
      inlineCode(titleInSuite(suite, test)),
      ...(withTargets ? [targetCell(test.targets) || '-'] : []),
    ])
  );
};

/** The issues the suite issue replaces, of every test, in the order of its tests. */
const previousIssueNumbers = (
  suite: FailingSuite,
  { previousIssues }: FailingSuiteIssueContext
): number[] => [...new Set(suite.tests.flatMap(({ testId }) => previousIssues?.get(testId) ?? []))];

/**
 * The error of the first test that has one, in full, from the job that found the break. The test
 * is named when the suite has several.
 */
const latestError = (suite: FailingSuite): string | undefined => {
  const test = suite.tests.find(({ errorMessage }) => errorMessage?.trim());
  if (!test?.errorMessage) {
    return undefined;
  }
  const heading = `**Latest ${suite.framework === 'playwright' ? 'Playwright ' : ''}error**`;
  const of = suite.tests.length > 1 ? ` · ${inlineCode(titleInSuite(suite, test))}` : '';
  return `${heading}${of}\n\n${codeBlock(formatFullFailureMessage(test.errorMessage))}`;
};

/**
 * What the owners are asked to do right away, in a callout: skip the tests so CI stays stable,
 * and look into the latest failing build to tell a product bug from a problem with the test: the
 * link opens the job that found the break when it is a job of that build. The last build the
 * tests passed in follows when it is on record, with the commits up to the first failing build
 * when both are known.
 */
const nextSteps = (
  { owners, tests, failingBuilds, lastPassingBuild }: FailingSuite,
  { job }: FailingSuiteIssueContext
): string => {
  const latestBuild = failingBuilds[failingBuilds.length - 1];
  const latest =
    job && job.buildUrl === latestBuild.buildUrl
      ? { ...latestBuild, buildUrl: buildkiteJobUrl(job.buildUrl, job.id) }
      : latestBuild;
  const changes = lastPassingBuild ? compareUrl(lastPassingBuild, failingBuilds[0]) : undefined;
  const lastPass = lastPassingBuild
    ? ` Last passed in ${buildLink(lastPassingBuild)}` +
      `${changes ? ` ([changes up to the first failing build](${changes}))` : ''}.`
    : '';
  return [
    '> [!WARNING]',
    `> **${
      owners.length > 0 ? `${owners.map(inlineCode).join(', ')} — please` : 'Please'
    } take both steps now:**`,
    '>',
    `> - **Keep CI stable.** Temporarily skip the failing ${
      tests.length === 1 ? 'test' : 'tests'
    } or ask #kibana-operations to \`/skip\` the suite.`,
    `> - **Investigate ${buildLink(latest, `build #${latest.build}`)}.** Is this a product ` +
      `bug or a problem with the test design?${lastPass}`,
  ].join('\n');
};

const relatedIssues = ({ relatedIssues: numbers }: FailingSuiteIssueContext): string | undefined =>
  numbers && numbers.length > 0 ? `Possibly related: ${issueList(numbers)}.` : undefined;

/**
 * The comment on an issue that already tracks the suite, when the check finds its tests broken:
 * which tests, on which pipeline and branch, since when, what the failing builds' attempts did,
 * and the commits between the last pass and the first failure. The red circle tells it apart
 * from the daily report's flaky comments at a glance.
 */
export const renderFailingSuiteComment = (
  suite: FailingSuite,
  ctx: FailingSuiteIssueContext
): string => {
  const { where, before, builds, compare } = breakDetails(suite, ctx);
  const tests = suite.tests.map((test) => inlineCode(test.title));
  const lead =
    tests.length === 1
      ? `${tests[0]} is failing ${where}, ${before}: ${builds}.`
      : `${plural(tests.length, 'test')} are failing ${where}, ${before}: ${builds}. ` +
        `Failing tests: ${listOf(tests)}.`;
  return `🔴 ${lead}${compare ? ` Changes in between: ${compare}.` : ''}`;
};

/**
 * Full issue body for a new failing suite issue, including the hidden metadata: what is failing
 * where and in which builds, what the builds' marks mean when they differ, the suite's tests in
 * the table of a flaky suite issue, who owns them and the issues it replaces, the latest error,
 * then what the owners are asked to do.
 */
export const renderFailingSuiteIssueBody = (
  suite: FailingSuite,
  ctx: FailingSuiteIssueContext
): string =>
  updateIssueMetadata(
    [
      opening(suite, ctx),
      marksLegend(suite.failingBuilds),
      testsTable(suite),
      summaryLine(suite, previousIssueNumbers(suite, ctx)),
      latestError(suite),
      relatedIssues(ctx),
      nextSteps(suite, ctx),
    ]
      .filter((section) => section !== undefined)
      .join('\n\n'),
    failingSuiteIssueMetadata(suite, ctx),
    FLAKY_TEST_SUITE_METADATA_PREFIX
  );
