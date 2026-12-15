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
  SKIP_TIP,
  suiteIssueTitle,
  type FlakySuiteIssueMetadata,
} from '../flaky_test_issues/issue_body';
import {
  CATEGORY_LABELS,
  codeBlock,
  formatFullFailureMessage,
  FRAMEWORK_LABELS,
  inlineCode,
  issueList,
  kibanaFileUrl,
  plural,
  scopeEnvironment,
  table,
  targetEnvironment,
  type PreviousIssues,
} from '../flaky_test_issues/markdown';
import { getIssueMetadata, updateIssueMetadata } from './issue_metadata';
import { testHistoryUrl } from './test_history_dashboard';

const KIBANA_COMPARE_URL = 'https://github.com/elastic/kibana/compare';

/** A test of a failing suite: what the issue lists it as and matches it on. */
export interface FailingTest {
  testId: string;
  /** The describe blocks and the title, as the framework names the test. */
  title: string;
  /** What the test failed with in the job that found the break. */
  errorMessage?: string;
}

/** A Scout target the suite failed on, as the test events record it. */
export interface FailingTarget {
  mode: string;
  type: string;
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
  targets: FailingTarget[];
  owners: string[];
  tests: FailingTest[];
  /** The builds the tests failed in since the break began, oldest first. */
  failingBuilds: BuildRun[];
  /** The last build the tests passed in before those, when it is on record. */
  lastPassingBuild?: BuildRun;
}

export interface FailingSuiteIssueContext {
  pipeline: string;
  branch: string;
  /** The run scope the failing builds share, when the history was read for one. */
  runScope?: string;
  /**
   * The Kibana branch to link the suite's files on, `main` when absent: the builds of another
   * repository run on a branch Kibana doesn't have.
   */
  fileBranch?: string;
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

const fileLink = (repoRelativePath: string, branch?: string): string =>
  `[${inlineCode(repoRelativePath)}](${kibanaFileUrl(repoRelativePath, branch)})`;

const buildLink = ({ build, buildUrl }: BuildRun): string =>
  buildUrl ? `[#${build}](${buildUrl})` : `#${build}`;

/** `` `a` ``, `` `a` and `b` `` or `` `a`, `b` and `c` ``. */
const listOf = (items: readonly string[]): string =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0];

/** What the attempts of a failing build did, in the order the issue names them. */
const FAILING_VERDICTS: ReadonlyArray<[BuildVerdict, string]> = [
  ['failed', 'failed every attempt'],
  ['recovered', 'passed on retry'],
  ['pending', 'failed with the retry pending'],
];

/** Failing builds the issue names one by one; more are counted. */
const MAX_NAMED_BUILDS = 5;

/**
 * `[#123](…) failed every attempt, [#124](…) passed on retry`, or, for more builds,
 * `7 builds from [#121](…) to [#130](…) (5 failed every attempt, 2 passed on retry)`.
 */
const describeBuilds = (builds: readonly BuildRun[]): string => {
  const groups = FAILING_VERDICTS.map(([verdict, text]) => ({
    text,
    links: builds.filter((run) => verdictOf(run) === verdict).map(buildLink),
  })).filter(({ links }) => links.length > 0);
  if (builds.length > MAX_NAMED_BUILDS) {
    const counts = groups.map(({ text, links }) => `${links.length} ${text}`).join(', ');
    const last = builds[builds.length - 1];
    return `${builds.length} builds from ${buildLink(builds[0])} to ${buildLink(last)} (${counts})`;
  }
  return groups.map(({ text, links }) => `${listOf(links)} ${text}`).join(', ');
};

/** `[abc1234...def5678](…/compare/abc1234…...def5678…)`, when both commits are known. */
const compareLink = (from: BuildRun, to: BuildRun): string | undefined =>
  from.commit && to.commit
    ? `[${inlineCode(`${from.commit.slice(0, 7)}...${to.commit.slice(0, 7)}`)}]` +
      `(${KIBANA_COMPARE_URL}/${from.commit}...${to.commit})`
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

/**
 * What happened, in one callout: how many tests, where, since when, what the failing builds'
 * attempts did, and the commits between the last pass and the first failure when both are known.
 */
const opening = (suite: FailingSuite, ctx: FailingSuiteIssueContext): string => {
  const file = `[${inlineCode(Path.basename(suite.filePath))}](${kibanaFileUrl(
    suite.filePath,
    ctx.fileBranch
  )})`;
  const { where, before, builds, compare } = breakDetails(suite, ctx);
  const cause = compare
    ? `; the changes between the last passing and the first failing build are ${compare}.`
    : '.';
  const count = suite.tests.length;
  return (
    '> [!IMPORTANT]\n' +
    `> ${plural(count, 'test')} in ${file} ${count === 1 ? 'is' : 'are'} failing ` +
    `${where}, ${before}: ${builds}. This looks like a break rather than a flaky test${cause}`
  );
};

/** One line per test, with the issues it was tracked in before, if any. */
const testsList = (suite: FailingSuite, { previousIssues }: FailingSuiteIssueContext): string =>
  [
    'Failing tests:',
    ...suite.tests.map((test) => {
      const previous = previousIssues?.get(test.testId) ?? [];
      return (
        `- ${inlineCode(test.title)} · [history](${testHistoryUrl(test.testId)})` +
        (previous.length > 0 ? ` · previously tracked in ${issueList(previous)}` : '')
      );
    }),
  ].join('\n');

const suiteDetails = (suite: FailingSuite, { fileBranch }: FailingSuiteIssueContext): string => {
  const category = suite.configCategory ? CATEGORY_LABELS[suite.configCategory] : undefined;
  const targets = suite.targets.map(
    (target) => `${inlineCode(target.mode)} · ${targetEnvironment(target)}`
  );
  const rows: string[][] = [
    ['**Framework**', FRAMEWORK_LABELS[suite.framework].long],
    ...(category ? [['**Category**', `${category} test`]] : []),
    ['**File**', fileLink(suite.filePath, fileBranch)],
    ...(suite.configPath ? [['**Config**', fileLink(suite.configPath, fileBranch)]] : []),
    ...(targets.length > 0
      ? [[`**${targets.length > 1 ? 'Targets' : 'Target'}**`, targets.join(', ')]]
      : []),
    ['**Owners**', suite.owners.length > 0 ? suite.owners.map(inlineCode).join(', ') : '-'],
  ];
  return table(['Field', 'Value'], rows);
};

/** The error of the first test that has one, from the job that found the break. */
const lastFailure = (suite: FailingSuite): string | undefined => {
  const test = suite.tests.find(({ errorMessage }) => errorMessage?.trim());
  if (!test?.errorMessage) {
    return undefined;
  }
  const lead =
    suite.tests.length > 1 ? `Last failure of ${inlineCode(test.title)}:` : 'Last failure:';
  return `${lead}\n\n${codeBlock(formatFullFailureMessage(test.errorMessage))}`;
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

/** Full issue body for a new failing suite issue, including the hidden metadata. */
export const renderFailingSuiteIssueBody = (
  suite: FailingSuite,
  ctx: FailingSuiteIssueContext
): string =>
  updateIssueMetadata(
    [
      opening(suite, ctx),
      testsList(suite, ctx),
      suiteDetails(suite, ctx),
      lastFailure(suite),
      relatedIssues(ctx),
      SKIP_TIP,
    ]
      .filter((section) => section !== undefined)
      .join('\n\n'),
    failingSuiteIssueMetadata(suite, ctx),
    FLAKY_TEST_SUITE_METADATA_PREFIX
  );
