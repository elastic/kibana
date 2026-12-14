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
  scopeKey,
  type FlakyTestBranchStats,
  type FlakyTestEntry,
  type FlakyTestError,
  type FlakyTestPipelineStats,
  type FlakyTestReport,
  type FlakyTestTargetStats,
  type JudgedScope,
  type TestFramework,
} from '@kbn/scout-reporting';
import { getIssueMetadata, updateIssueMetadata } from '../failed_tests_reporter/issue_metadata';
import { testHistoryUrl } from '../failed_tests_reporter/test_history_dashboard';
import {
  andList,
  buildkiteJobUrl,
  CATEGORY_LABELS,
  codeBlock,
  collapsed,
  daysOf,
  dayStrip,
  formatBuildLink,
  formatCount,
  formatDay,
  formatFailedBranches,
  formatFullFailureMessage,
  formatPercent,
  formatScope,
  FRAMEWORK_LABELS,
  inlineCode,
  isFlakyBranch,
  isPullRequestRef,
  issueList,
  KIBANA_BLOB_URL,
  NBSP,
  orList,
  pipelineBuildLink,
  plural,
  previouslyTrackedIn,
  table,
  targetLabel,
  targetPhrase,
  targetSolution,
  UNKNOWN_TARGET_MODE,
  type BranchThresholds,
  type PreviousIssues,
  type TestDays,
} from './markdown';
import { failedPullRequests, isHighImpact } from './impact';
import type { FlakySuite } from './suites';

/** Namespace of the hidden `kibanaCiData` block at the end of the issue body and comments. */
export const FLAKY_TEST_SUITE_METADATA_PREFIX = 'flaky-test-suite';

const MAX_TEST_ROWS = 15;
/** Distinct errors shown; a suite with more gets a count of the rest. */
const MAX_ERRORS = 4;
/** GitHub rejects longer issue titles with a 422. */
const MAX_TITLE_LENGTH = 256;
/** Report snapshots kept in the metadata, about a month of daily reports. */
const MAX_REPORT_HISTORY = 30;

export interface FlakySuiteIssueContext {
  report: FlakyTestReport;
  /** Numbers of issues that mention the suite's file without being about it. */
  relatedIssues?: number[];
  /**
   * Issues about the suite's tests that this issue replaces: closed before their test failed again,
   * or open per-test issues closed as its duplicates once filed.
   */
  previousIssues?: PreviousIssues;
}

export interface FlakySuiteIssueRefreshContext {
  report: FlakyTestReport;
  /** Metadata of the issue being refreshed, merged into the new one. */
  previous: RecordedFlakySuiteIssueMetadata;
  /** The refresh posts this report's numbers as a comment, recorded as `report.commentedAt`. */
  comment: boolean;
}

export interface FlakySuiteIssueCommentContext {
  report: FlakyTestReport;
  /** The issue is being reopened: the suite failed again after it was closed. */
  reopened: boolean;
  /** Metadata of the issue before this refresh, for the flaky tests it has not shown yet. */
  previous?: RecordedFlakySuiteIssueMetadata;
}

/** One report's numbers for the suite's worst test, kept in the body so the history survives. */
export interface FlakySuiteReportSnapshot {
  generatedAt: string;
  builds: number;
  failedBuilds: number;
}

export interface FlakySuiteIssueMetadata {
  'suite.filePath': string;
  /** Absent when the report knows no suite title, the issue is then about the whole file. */
  'suite.title'?: string;
  'suite.framework': string;
  'suite.testIds': string[];
  /**
   * Branches in the report scope that a test of the suite failed on, most failed builds first and
   * pull requests left out: the branches `/skip` (elastic/kibana-operations `triage/`) skips it on.
   */
  'suite.branches': string[];
  /**
   * Pipelines in the report scope that the suite's file failed on, latest failure last, the order
   * the failed-test alerts of `triage/` read them in.
   */
  'suite.pipelines': string[];
  /** Newest report that found the suite flaky. */
  'report.generatedAt': string;
  /** Reports that found the suite flaky, including the one that filed the issue. */
  'report.count': number;
  /** One snapshot per report that found the suite flaky, oldest first. */
  'report.history': FlakySuiteReportSnapshot[];
  /**
   * Newest report whose numbers were posted as a comment; absent until the first comment, while
   * the body as filed is all the owners have seen. Refreshes comment at most every few days from
   * it.
   */
  'report.commentedAt'?: string;
  /**
   * Tests the owners have seen flaky on the issue: those of the body as filed and of every comment
   * since. The next comment names the flaky tests missing from it; absent on issues filed before
   * it was recorded, until their next comment.
   */
  'report.shownTestIds'?: string[];
  /**
   * The report that first found the suite high impact (`isHighImpact`), when the issue was
   * labelled for it. Kept from then on, so the label is added once and stays off if removed.
   */
  'report.highImpactAt'?: string;
  /**
   * Issues the suite issue replaces: those of its tests when it was filed and those it replaced
   * since. The body's "Previously tracked in" line lists them.
   */
  'suite.previousIssues'?: number[];
}

/** What an issue body records; older issues lack some of it. */
export type RecordedFlakySuiteIssueMetadata = Pick<
  FlakySuiteIssueMetadata,
  'suite.filePath' | 'report.history'
> &
  Partial<FlakySuiteIssueMetadata>;

const metadataValue = (body: string, key: keyof FlakySuiteIssueMetadata): unknown =>
  getIssueMetadata(body, key, undefined, FLAKY_TEST_SUITE_METADATA_PREFIX);

const isSnapshot = (value: unknown): value is FlakySuiteReportSnapshot =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as FlakySuiteReportSnapshot).generatedAt === 'string' &&
  typeof (value as FlakySuiteReportSnapshot).builds === 'number' &&
  typeof (value as FlakySuiteReportSnapshot).failedBuilds === 'number';

const stringsOf = (value: unknown): string[] | undefined =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : undefined;

/** Suite metadata recorded in an issue body, if the body was written by this reporter. */
export const readFlakySuiteIssueMetadata = (
  body: string
): RecordedFlakySuiteIssueMetadata | undefined => {
  const filePath = metadataValue(body, 'suite.filePath');
  if (typeof filePath !== 'string') {
    return undefined;
  }
  const title = metadataValue(body, 'suite.title');
  const framework = metadataValue(body, 'suite.framework');
  const generatedAt = metadataValue(body, 'report.generatedAt');
  const count = metadataValue(body, 'report.count');
  const history = metadataValue(body, 'report.history');
  const commentedAt = metadataValue(body, 'report.commentedAt');
  const highImpactAt = metadataValue(body, 'report.highImpactAt');
  return {
    'suite.filePath': filePath,
    'suite.title': typeof title === 'string' ? title : undefined,
    'suite.framework': typeof framework === 'string' ? framework : undefined,
    'suite.testIds': stringsOf(metadataValue(body, 'suite.testIds')),
    'suite.branches': stringsOf(metadataValue(body, 'suite.branches')),
    'suite.pipelines': stringsOf(metadataValue(body, 'suite.pipelines')),
    'report.generatedAt': typeof generatedAt === 'string' ? generatedAt : undefined,
    'report.count': typeof count === 'number' ? count : undefined,
    'report.history': Array.isArray(history) ? history.filter(isSnapshot) : [],
    'report.commentedAt': typeof commentedAt === 'string' ? commentedAt : undefined,
    'report.shownTestIds': stringsOf(metadataValue(body, 'report.shownTestIds')),
    'report.highImpactAt': typeof highImpactAt === 'string' ? highImpactAt : undefined,
  };
};

/**
 * Newest report the owners can see on the issue: the latest comment or, before any comment, the
 * report that filed it, the oldest kept in the history.
 */
export const lastPostedAt = (metadata: RecordedFlakySuiteIssueMetadata): string | undefined =>
  metadata['report.commentedAt'] ?? metadata['report.history'][0]?.generatedAt;

const snapshot = (suite: FlakySuite, report: FlakyTestReport): FlakySuiteReportSnapshot => ({
  generatedAt: report.generatedAt.toISOString(),
  builds: suite.tests[0].builds,
  failedBuilds: suite.tests[0].failedBuilds,
});

/**
 * Branches a test of the suite failed on, by the worst test's failed builds on each; a pull request
 * has no branch of `elastic/kibana` to skip the suite on.
 */
const failedBranches = (suite: FlakySuite): string[] => {
  const failedBuilds = new Map<string, number>();
  for (const test of suite.tests) {
    for (const { branch, failedBuilds: failed } of test.byBranch) {
      if (failed > 0 && !isPullRequestRef(branch)) {
        failedBuilds.set(branch, Math.max(failedBuilds.get(branch) ?? 0, failed));
      }
    }
  }
  return [...failedBuilds.entries()]
    .sort(([branchA, a], [branchB, b]) => b - a || branchA.localeCompare(branchB))
    .map(([branch]) => branch);
};

/** Pipelines of the report scope the suite's file failed on, the most recent failure last. */
const failedPipelines = (suite: FlakySuite, { scope }: FlakyTestReport): string[] =>
  suite.byPipeline
    .filter(
      ({ pipeline, failedBuilds }) =>
        failedBuilds > 0 && (scope.pipelines.length === 0 || scope.pipelines.includes(pipeline))
    )
    .sort(
      (a, b) =>
        (a.lastFailedAt?.getTime() ?? 0) - (b.lastFailedAt?.getTime() ?? 0) ||
        a.pipeline.localeCompare(b.pipeline)
    )
    .map(({ pipeline }) => pipeline);

/** `current` followed by the values only `previous` has. */
const union = (current: readonly string[], previous: readonly string[] = []): string[] => [
  ...new Set([...current, ...previous]),
];

/**
 * Metadata of a freshly filed issue, or of a refreshed one when `previous` is given: the test ids
 * and branches it recorded are kept, so `/skip` still covers a branch the suite stopped failing on
 * this week, and pipelines it no longer fails on move first, keeping the latest failure last.
 */
export const flakySuiteIssueMetadata = (
  suite: FlakySuite,
  report: FlakyTestReport,
  previous?: RecordedFlakySuiteIssueMetadata,
  comment = false
): FlakySuiteIssueMetadata => {
  const pipelines = failedPipelines(suite, report);
  const history = [...(previous?.['report.history'] ?? []), snapshot(suite, report)];
  const commentedAt = comment ? report.generatedAt.toISOString() : previous?.['report.commentedAt'];
  const testIds = suite.tests.map((test) => test.testId);
  // a new issue shows its tests in the body, a refresh's comment only those flaky where it says
  const shownNow = previous ? commentedTestIds(suite, report.thresholds) : testIds;
  const shownTestIds =
    !previous || comment
      ? union(shownNow, previous?.['report.shownTestIds'])
      : previous['report.shownTestIds'];
  const highImpactAt =
    previous?.['report.highImpactAt'] ??
    (isHighImpact(suite) ? report.generatedAt.toISOString() : undefined);
  return {
    'suite.filePath': suite.filePath,
    ...(suite.suiteTitle ? { 'suite.title': suite.suiteTitle } : {}),
    'suite.framework': suite.framework,
    'suite.testIds': union(testIds, previous?.['suite.testIds']),
    'suite.branches': union(failedBranches(suite), previous?.['suite.branches']),
    'suite.pipelines': [
      ...(previous?.['suite.pipelines'] ?? []).filter((pipeline) => !pipelines.includes(pipeline)),
      ...pipelines,
    ],
    'report.generatedAt': report.generatedAt.toISOString(),
    // Issues filed before the count was recorded had one report per snapshot, and consistently
    // failing issues have none
    'report.count': previous
      ? (previous['report.count'] ?? previous['report.history'].length) + 1
      : 1,
    'report.history': history.slice(-MAX_REPORT_HISTORY),
    ...(commentedAt ? { 'report.commentedAt': commentedAt } : {}),
    ...(shownTestIds ? { 'report.shownTestIds': shownTestIds } : {}),
    ...(highImpactAt ? { 'report.highImpactAt': highImpactAt } : {}),
  };
};

/**
 * What the title says between the framework and "suite": `UI` or `API` for Scout and FTR,
 * `integration` for Jest integration tests, nothing where the category is implied by the
 * framework (Jest unit tests, Cypress) or unknown.
 */
const titleCategory = (
  framework: TestFramework,
  configCategory: string | undefined
): string | undefined => {
  if (framework === 'jest') {
    return configCategory === 'unit-integration-test' ? 'integration' : undefined;
  }
  if (framework === 'cypress') {
    return undefined;
  }
  return configCategory === 'ui-test' || configCategory === 'api-test'
    ? CATEGORY_LABELS[configCategory]
    : undefined;
};

/**
 * `<Adjective> Scout API suite: Lens ESQL dashboard inline editing`, or the file name without a
 * suite title. Display only; issues are matched on their metadata, never on the title.
 */
export const suiteIssueTitle = (
  adjective: 'Flaky' | 'Failing',
  suite: Pick<FlakySuite, 'filePath' | 'framework' | 'suiteTitle' | 'configCategory'>
): string => {
  const subject = suite.suiteTitle ?? Path.basename(suite.filePath);
  const category = titleCategory(suite.framework, suite.configCategory);
  const lead = `${adjective} ${FRAMEWORK_LABELS[suite.framework].short}${
    category ? ` ${category}` : ''
  } suite: `;
  // Nested describe blocks can join into a subject longer than GitHub accepts for a title
  const room = MAX_TITLE_LENGTH - lead.length;
  return lead + (subject.length > room ? `${subject.slice(0, room - 1)}…` : subject);
};

export const flakySuiteIssueTitle = (
  suite: Pick<FlakySuite, 'filePath' | 'framework' | 'suiteTitle' | 'configCategory'>
): string => suiteIssueTitle('Flaky', suite);

/** `Skipped on \`main\` since 2026-09-09.` when the latest run of the worst test was a skip. */
const skippedNote = (suite: FlakySuite): string | undefined => {
  const { latestRun } = suite.tests[0];
  if (latestRun?.status !== 'skipped') {
    return undefined;
  }
  const since = latestRun.timestamp.toISOString().slice(0, 10);
  return `Latest run on ${inlineCode(latestRun.branch)} was skipped (${since}).`;
};

/** Build counts of one test somewhere: on a branch, on a pipeline. */
interface BuildCounts {
  builds: number;
  failedBuilds: number;
  buildFailRate: number;
  lastFailedAt?: Date;
  lastFailedBuildUrl?: string;
  lastFailedJobId?: string;
}

/** A row of a breakdown: the worst test's counts there and the test with the newest failure. */
interface WorstFailures<T extends BuildCounts> {
  worst: T;
  /** Absent when no test failed there. */
  latest?: T;
}

/**
 * The suite's tests folded into one row per key: the worst test's counts rather than a sum over
 * tests, as one build failing several tests would otherwise count several times. Failing rows
 * first, then by rate, then by key.
 */
const worstPerKey = <T extends BuildCounts>(
  suite: FlakySuite,
  rowsOf: (test: FlakySuite['tests'][number]) => readonly T[],
  keyOf: (row: T) => string
): Array<WorstFailures<T>> => {
  const byKey = new Map<string, WorstFailures<T>>();
  for (const test of suite.tests) {
    for (const stats of rowsOf(test)) {
      const key = keyOf(stats);
      const current = byKey.get(key);
      const worst =
        !current ||
        stats.failedBuilds > current.worst.failedBuilds ||
        (stats.failedBuilds === current.worst.failedBuilds && stats.builds > current.worst.builds)
          ? stats
          : current.worst;
      const latest =
        stats.lastFailedAt &&
        (!current?.latest?.lastFailedAt || stats.lastFailedAt > current.latest.lastFailedAt)
          ? stats
          : current?.latest;
      byKey.set(key, { worst, latest });
    }
  }
  return [...byKey.entries()]
    .sort(
      ([keyA, a], [keyB, b]) =>
        Number(b.worst.failedBuilds > 0) - Number(a.worst.failedBuilds > 0) ||
        b.worst.buildFailRate - a.worst.buildFailRate ||
        keyA.localeCompare(keyB)
    )
    .map(([, row]) => row);
};

/** A branch where every setup skips every test of the suite, and when one of them last ran there. */
interface BranchSkip {
  lastRanAt?: Date;
}

/**
 * Branches where any test of the suite clears the report's thresholds, by `scopeKey`: a pipeline
 * judged on its own is told apart from the same branch of the others.
 */
const flakyBranches = (suite: FlakySuite, thresholds: BranchThresholds): Set<string> =>
  new Set(
    suite.tests.flatMap((test) =>
      test.byBranch.filter((stats) => isFlakyBranch(stats, thresholds)).map(scopeKey)
    )
  );

const latestOf = (a: Date | undefined, b: Date | undefined): Date | undefined =>
  a && b ? (a > b ? a : b) : (a ?? b);

/** The branches where every setup skips every test of the suite, by `scopeKey`. */
const branchSkips = (suite: FlakySuite): Map<string, BranchSkip> => {
  const byBranch = new Map<string, BranchSkip & { skipped: boolean }>();
  for (const test of suite.tests) {
    for (const stats of test.byBranch) {
      const key = scopeKey(stats);
      const current = byBranch.get(key);
      byBranch.set(key, {
        skipped: (current?.skipped ?? true) && stats.skipped === true,
        lastRanAt: latestOf(current?.lastRanAt, stats.latestExecutionAt),
      });
    }
  }
  return new Map(
    [...byBranch]
      .filter(([, { skipped }]) => skipped)
      .map(([branch, { lastRanAt }]) => [branch, { lastRanAt }])
  );
};

/** The summary ranks a suite only this high up the report's flaky tests on `main`. */
const MAX_HEADLINE_RANK = 10;

/** Failed builds of a test on `main`, over the pipelines judged together. */
const failedOnMain = (test: FlakyTestEntry): number =>
  test.byBranch.find(({ branch, pipeline }) => branch === 'main' && pipeline === undefined)
    ?.failedBuilds ?? 0;

/**
 * Where the suite's worst test on `main` stands among the report's flaky tests by failed builds
 * there: 1 for the test that failed the most, tests with as many sharing a rank. Undefined when
 * none of its tests failed on `main`.
 */
const rankOnMain = (suite: FlakySuite, { flaky }: FlakyTestReport): number | undefined => {
  const failed = Math.max(0, ...suite.tests.map(failedOnMain));
  return failed > 0 ? 1 + flaky.filter((test) => failedOnMain(test) > failed).length : undefined;
};

/** The worst test's counts on each branch the suite ran on, pull requests left out. */
const branchRows = (suite: FlakySuite) =>
  worstPerKey<FlakyTestBranchStats>(
    suite,
    (test) => test.byBranch.filter(({ branch }) => !isPullRequestRef(branch)),
    scopeKey
  );

/**
 * `We identified **\`sorts by status\`** in [\`Default status alert\`](…) as the **top 5 flaky test
 * on \`main\`**, with failures on 5 of the last 7 days.`: the suite's tests, listed one per line
 * when there are several. The rank is left out below `MAX_HEADLINE_RANK`, the days when the report
 * doesn't record them.
 */
const summary = (suite: FlakySuite, report: FlakyTestReport): string => {
  const subject = suite.suiteTitle ?? Path.basename(suite.filePath);
  const link = `[${inlineCode(subject)}](${KIBANA_BLOB_URL}/${suite.filePath})`;
  const rank = rankOnMain(suite, report);
  const top =
    rank !== undefined && rank <= MAX_HEADLINE_RANK
      ? `**top ${rank} flaky test on ${inlineCode('main')}**`
      : undefined;
  const days = failedDays(suite, report);
  const onDays = days ? `, with failures on ${days}` : '';
  if (suite.tests.length === 1) {
    return `We identified **${inlineCode(suite.tests[0].title)}** in ${link} as ${
      top ? `the ${top}` : 'flaky'
    }${onDays}.`;
  }
  const rest = suite.tests.length - MAX_TEST_ROWS;
  return [
    `We identified ${suite.tests.length} tests in ${link} as flaky${
      top ? `, one of them the ${top}` : ''
    }${onDays}.`,
    suite.tests
      .slice(0, MAX_TEST_ROWS)
      .map(
        ({ title, testId }) =>
          `- **${inlineCode(title)}** · [failure history](${testHistoryUrl(testId)})`
      )
      .join('\n'),
    ...(rest > 0 ? [`and ${plural(rest, 'more flaky test')} in this file.`] : []),
  ].join('\n\n');
};

/** One row of a breakdown: a target, or a pipeline and its branch. */
interface Place {
  label: string;
  counts: BuildCounts;
  latest?: BuildCounts;
  days?: TestDays;
}

const byFailedRuns = (a: Place, b: Place): number =>
  b.counts.failedBuilds - a.counts.failedBuilds || b.counts.builds - a.counts.builds;

const hasFailed = ({ counts }: Place): boolean => counts.failedBuilds > 0;

/** A pipeline that builds pull requests: the file failed on the branch of one in it. */
const isPullRequestPipeline = ({ failedBranchNames }: FlakyTestPipelineStats): boolean =>
  failedBranchNames?.some(isPullRequestRef) ?? false;

/** The pipelines of the report scope judged together: all of them unless the report says which. */
const judgedTogether = ({ scope }: FlakyTestReport): string[] =>
  scope.judgedTogether ?? scope.pipelines;

/** The pipelines judged together the suite's file ran on: they share a row per branch. */
const pipelinesJudgedTogether = (suite: FlakySuite, report: FlakyTestReport): string[] =>
  judgedTogether(report).filter((pipeline) =>
    suite.byPipeline.some((stats) => stats.pipeline === pipeline)
  );

/**
 * Where the suite ran in the report scope: the worst test's counts on each branch and the days of
 * any test. `` `kibana-on-merge` · `main` `` for the pipelines judged together, `` `kibana-fips` ·
 * `main` `` for a pipeline judged on its own.
 */
const branchPlaces = (suite: FlakySuite, report: FlakyTestReport): Place[] => {
  const skipped = branchSkips(suite);
  const together = pipelinesJudgedTogether(suite, report).map(inlineCode).join(', ');
  const statsByKey = new Map<string, FlakyTestBranchStats[]>();
  for (const stats of suite.tests.flatMap(({ byBranch }) => byBranch)) {
    statsByKey.set(scopeKey(stats), [...(statsByKey.get(scopeKey(stats)) ?? []), stats]);
  }
  return branchRows(suite).map(({ worst, latest }): Place => {
    const key = scopeKey(worst);
    const pipelines = worst.pipeline === undefined ? together : inlineCode(worst.pipeline);
    return {
      label: `${pipelines ? `${pipelines} · ` : ''}${inlineCode(worst.branch)}${
        skipped.has(key) ? ' (skipped)' : ''
      }`,
      counts: worst,
      latest,
      days: daysOf(statsByKey.get(key) ?? [], report.window.lookbackDays),
    };
  });
};

/** The pipelines of the report scope whose runs the rows of `branchPlaces` count. */
const pipelinesByBranch = (suite: FlakySuite, report: FlakyTestReport): Set<string> => {
  const scopes = branchRows(suite).map(({ worst }) => worst.pipeline);
  return new Set([
    ...scopes.filter((pipeline) => pipeline !== undefined),
    ...(scopes.includes(undefined) ? judgedTogether(report) : []),
  ]);
};

/**
 * Where the suite's file ran outside the report scope, by pipeline: `` `kibana-pull-request` · 183
 * PRs `` for the pull requests, the other pipelines with the branches it failed on in each.
 */
const filePlaces = (suite: FlakySuite, report: FlakyTestReport): Place[] => {
  const byBranch = pipelinesByBranch(suite, report);
  return suite.byPipeline
    .filter(({ pipeline }) => !byBranch.has(pipeline))
    .map((stats): Place => ({
      label:
        stats.failedBuilds > 0
          ? `${inlineCode(stats.pipeline)} · ${formatFailedBranches(stats)}`
          : inlineCode(stats.pipeline),
      counts: stats,
      latest: stats,
      days: daysOf([stats], report.window.lookbackDays),
    }));
};

/**
 * Everywhere the suite ran, most failed runs first: a row per branch of the report scope, then per
 * pipeline outside it, pull requests included.
 */
const pipelinePlaces = (suite: FlakySuite, report: FlakyTestReport): Place[] =>
  [...branchPlaces(suite, report), ...filePlaces(suite, report)].sort(byFailedRuns);

/**
 * The worst test's counts on each Scout target the suite ran on. A pipeline judged on its own,
 * such as FIPS, has rows of its own, one per run scope. Runs that recorded no target are left
 * out, so a suite of a framework without targets has none.
 */
const targetRows = (suite: FlakySuite) =>
  worstPerKey<FlakyTestTargetStats>(
    suite,
    (test) => test.byTarget.filter(({ mode }) => mode !== UNKNOWN_TARGET_MODE),
    ({ mode, type, pipeline, scope }) => [mode, type, pipeline ?? '', scope ?? ''].join(' · ')
  );

/**
 * Where the suite ran, by environment: every target, those it failed on first, the others marked
 * 🟢.
 */
const environmentPlaces = (suite: FlakySuite): Place[] =>
  targetRows(suite)
    .map(({ worst, latest }): Place => ({
      label: worst.failedBuilds > 0 ? targetLabel(worst) : `🟢 ${targetLabel(worst)}`,
      counts: worst,
      latest,
    }))
    .sort(byFailedRuns);

/** `42 of 448` */
const failedOf = ({ failedBuilds, builds }: Pick<BuildCounts, 'failedBuilds' | 'builds'>): string =>
  `${formatCount(failedBuilds)} of ${formatCount(builds)}`;

/** Branches named in the impact sentence before the rest are counted. */
const MAX_IMPACT_BRANCHES = 3;

/**
 * `each of the last 7 days`, or `5 of the last 7 days`: the days the suite failed on, on a branch
 * of the report scope or a pull request. Undefined when a place it failed on has no days recorded.
 */
const failedDays = (suite: FlakySuite, report: FlakyTestReport): string | undefined => {
  const { lookbackDays } = report.window;
  const failing = [
    ...branchPlaces(suite, report),
    ...suite.byPipeline.filter(isPullRequestPipeline).map((stats): Place => ({
      label: inlineCode(stats.pipeline),
      counts: stats,
      days: daysOf([stats], lookbackDays),
    })),
  ].filter(hasFailed);
  if (lookbackDays < 2 || failing.length === 0 || failing.some(({ days }) => days === undefined)) {
    return undefined;
  }
  const count = new Set(failing.flatMap(({ days }) => [...(days?.failed ?? [])])).size;
  if (count === 0) {
    return undefined;
  }
  return count >= lookbackDays
    ? `each of the last ${lookbackDays} days`
    : `${count} of the last ${lookbackDays} days`;
};

/**
 * `It failed in **183 pull requests** and **61 branch builds** (\`main\` 42, \`9.6\` 19).`: how
 * much the suite hurt, by the worst test's failed builds on each branch.
 */
const failedIn = (suite: FlakySuite): string | undefined => {
  const failing = branchRows(suite)
    .map(({ worst }) => worst)
    .filter(({ failedBuilds }) => failedBuilds > 0)
    .sort((a, b) => b.failedBuilds - a.failedBuilds);
  const builds = failing.reduce((sum, { failedBuilds }) => sum + failedBuilds, 0);
  const pullRequests = failedPullRequests(suite);
  const named = failing
    .slice(0, MAX_IMPACT_BRANCHES)
    .map((stats) => `${formatScope(stats)} ${stats.failedBuilds}`);
  const unnamed = failing.length - named.length;
  const parts = [
    ...(pullRequests > 0 ? [`**${plural(pullRequests, 'pull request')}**`] : []),
    ...(failing.length === 1
      ? [`**${plural(builds, 'build')}** on ${formatScope(failing[0])}`]
      : failing.length > 1
        ? [
            `**${builds} branch builds** ` +
              `(${[...named, ...(unnamed > 0 ? [`+${unnamed} more`] : [])].join(', ')})`,
          ]
        : []),
  ];
  if (parts.length === 0) {
    return undefined;
  }
  return `${suite.tests.length === 1 ? 'It' : 'They'} failed in ${andList(parts)}.`;
};

/** The runs of the suite on one target mode in one location, over every pipeline. */
interface TargetGroup {
  mode: string;
  type: string;
  builds: number;
  failedBuilds: number;
}

/**
 * The suite's targets by mode and location, most failed runs first. The pipelines judged on their
 * own are counted with the others: FIPS runs the same local targets.
 */
const targetGroups = (suite: FlakySuite): TargetGroup[] => {
  const byKey = new Map<string, TargetGroup>();
  for (const { worst } of targetRows(suite)) {
    const key = `${worst.mode} · ${worst.type}`;
    const current = byKey.get(key);
    byKey.set(key, {
      mode: worst.mode,
      type: worst.type,
      builds: (current?.builds ?? 0) + worst.builds,
      failedBuilds: (current?.failedBuilds ?? 0) + worst.failedBuilds,
    });
  }
  return [...byKey.values()].sort((a, b) => b.failedBuilds - a.failedBuilds || b.builds - a.builds);
};

/** The share of the failed runs one environment has to have for the sentence to single it out. */
const MOST_FAILURES = 0.6;
const ALMOST_ALL_FAILURES = 0.9;
/** Environments named when the failures are spread over several. */
const MAX_FAILING_ENVIRONMENTS = 3;
/** Places named as having no failures. */
const MAX_CLEAN_PLACES = 4;

/**
 * `Almost all failures are on **stateful** (63 of 700 runs, against 2 of 454 on the local
 * Serverless Security simulation), and none on Elastic Cloud or \`9.5\`.`: which environment the
 * suite fails on, when it ran on several, and where it ran without failing: the environments, all
 * of Elastic Cloud at once when none of its targets failed, and the branches of the pipelines
 * judged together. Undefined when there is nothing to tell apart.
 */
const whereItFails = (suite: FlakySuite): string | undefined => {
  const groups = targetGroups(suite);
  const modes = [...new Set(groups.map(({ mode }) => mode))];
  // the tier is named only for a suite that ran on several tiers of one solution
  const phrase = (group: TargetGroup) =>
    targetPhrase(group, {
      tier: modes.filter((mode) => targetSolution(mode) === targetSolution(group.mode)).length > 1,
    });
  const failing = groups.filter(({ failedBuilds }) => failedBuilds > 0);

  let lead: string | undefined;
  if (groups.length > 1 && failing.length > 0) {
    const [top, second] = failing;
    const failed = failing.reduce((sum, { failedBuilds }) => sum + failedBuilds, 0);
    const share = top.failedBuilds / failed;
    if (share >= MOST_FAILURES) {
      const quantifier = !second ? 'All' : share >= ALMOST_ALL_FAILURES ? 'Almost all' : 'Most';
      const against = second ? `, against ${failedOf(second)} on ${phrase(second)}` : '';
      lead = `${quantifier} failures are on **${phrase(top)}** (${failedOf(top)} runs${against})`;
    } else {
      lead = `Failures are spread over ${andList(
        failing
          .slice(0, MAX_FAILING_ENVIRONMENTS)
          .map((group) => `${phrase(group)} (${failedOf(group)} runs)`)
      )}`;
    }
  }

  const cloud = groups.filter(({ type }) => type === 'cloud');
  const cleanCloud = cloud.length > 0 && cloud.every(({ failedBuilds }) => failedBuilds === 0);
  const clean = [
    ...groups
      .filter(({ failedBuilds, builds }) => failedBuilds === 0 && builds > 0)
      .filter(({ type }) => !(cleanCloud && type === 'cloud'))
      .map(phrase),
    ...(cleanCloud ? ['Elastic Cloud'] : []),
    ...branchRows(suite)
      .map(({ worst }) => worst)
      .filter(
        ({ pipeline, failedBuilds, builds }) =>
          pipeline === undefined && failedBuilds === 0 && builds > 0
      )
      .map(({ branch }) => inlineCode(branch)),
  ].slice(0, MAX_CLEAN_PLACES);

  if (lead) {
    return clean.length > 0 ? `${lead}, and none on ${orList(clean)}.` : `${lead}.`;
  }
  return clean.length > 0 ? `No failures on ${orList(clean)}.` : undefined;
};

/** What the suite cost and where, in a sentence or two. */
const impact = (suite: FlakySuite): string | undefined => {
  const sentences = [failedIn(suite), whereItFails(suite)].filter(
    (sentence) => sentence !== undefined
  );
  return sentences.length > 0 ? sentences.join(' ') : undefined;
};

const stripCell = (days: TestDays | undefined, lookbackDays: number): string =>
  days ? dayStrip(days, lookbackDays) : '-';

/** `42 of 448 (9%)`, kept on one line. */
const failedRunsCell = ({ counts }: Place): string =>
  [
    failedOf(counts),
    ...(counts.failedBuilds > 0 ? [`(${formatPercent(counts.buildFailRate)})`] : []),
  ]
    .join(' ')
    .replace(/ /g, NBSP);

/** `[#116777](…#job), 17 Nov`: the newest failure's job and day. */
const latestFailureCell = (latest: BuildCounts | undefined): string => {
  if (!latest?.lastFailedAt) {
    return '-';
  }
  const day = formatDay(latest.lastFailedAt).replace(/ /g, NBSP);
  return latest.lastFailedBuildUrl
    ? `${formatBuildLink(
        { buildUrl: latest.lastFailedBuildUrl, jobId: latest.lastFailedJobId },
        undefined
      )},${NBSP}${day}`
    : day;
};

/**
 * A table of places under `header`, with the runs the suite failed in on each and its latest
 * failing build, and a strip of its days when `lookbackDays` is given.
 */
const placesTable = (header: string, rows: readonly Place[], lookbackDays?: number): string =>
  table(
    [
      header,
      ...(lookbackDays ? [`Last${NBSP}${lookbackDays}${NBSP}days`] : []),
      'Runs it failed in',
      'Latest failure',
    ],
    rows.map((place) => [
      place.label,
      ...(lookbackDays ? [stripCell(place.days, lookbackDays)] : []),
      failedRunsCell(place),
      latestFailureCell(place.latest),
    ])
  );

/** What the squares mean. The retries are left out when no row that failed knows them. */
const dayLegend = (rows: readonly Place[]): string => {
  const withRetries = rows.some(
    (place) => hasFailed(place) && place.days?.unrecovered !== undefined
  );
  return [
    ...(withRetries
      ? ['🟥 failed, even after retries', '🟨 failed, then passed on a retry']
      : ['🟥 failed']),
    '🟩 no failures',
    "⬜ didn't run",
    'one square per day, oldest first',
  ].join(' · ');
};

const BREAKDOWN_TITLE = 'Run counts, day-by-day history and pipelines';

/** The headings of the collapsed numbers, a level below the sections of the issue. */
const BY_ENVIRONMENT = '#### By environment';
const BY_PIPELINE = '#### By pipeline and branch';

/**
 * The numbers behind the impact, collapsed: the suite's environments, then everywhere it ran by
 * pipeline and branch, with a strip of its days on each, under a heading each.
 */
const breakdown = (suite: FlakySuite, report: FlakyTestReport): string | undefined => {
  const environments = environmentPlaces(suite);
  const pipelines = pipelinePlaces(suite, report);
  if (environments.length === 0 && pipelines.length === 0) {
    return undefined;
  }
  return collapsed(
    BREAKDOWN_TITLE,
    [
      ...(environments.length > 0
        ? [BY_ENVIRONMENT, placesTable('Environment', environments)]
        : []),
      ...(pipelines.length > 0
        ? [
            BY_PIPELINE,
            placesTable('Pipeline · branch', pipelines, report.window.lookbackDays),
            // nothing to explain in a report written before the days were recorded
            ...(pipelines.some(({ days }) => days !== undefined)
              ? [`> ${dayLegend(pipelines)}`]
              : []),
          ]
        : []),
    ].join('\n\n')
  );
};

/** A failure to link: when it happened and, when known, its build and Buildkite job. */
interface LinkedFailure {
  lastFailedAt: Date;
  lastFailedBuildUrl?: string;
  lastFailedJobId?: string;
}

/** One error of the suite, merged over the tests that hit it. */
interface SuiteError {
  key: string;
  /** The newest failure's message across the tests. */
  message: string;
  /** Build ids per pipeline; a build failing two tests counts once. */
  byPipeline: Map<string, Set<string>>;
  branches: Set<string>;
  /** Titles of the tests that hit the error, in ranking order. */
  tests: string[];
  lastFailedAt: Date;
  lastFailedBuildUrl?: string;
  lastFailedJobId?: string;
  /**
   * The newest failure on a pipeline of the report scope whose build is known: a branch build,
   * where the error is the suite's and not that of a pull request's change. Absent when the
   * report records none.
   */
  onBranch?: LinkedFailure;
}

const newerFailure = <T extends LinkedFailure>(
  a: T | undefined,
  b: T | undefined
): T | undefined => (a && b ? (b.lastFailedAt > a.lastFailedAt ? b : a) : (a ?? b));

/** The newest failure with the error on a pipeline of the report scope, when its build is known. */
const newestOnBranch = (
  { byPipeline }: FlakyTestError,
  { scope }: FlakyTestReport
): LinkedFailure | undefined =>
  byPipeline
    .filter(({ pipeline }) => scope.pipelines.includes(pipeline))
    .flatMap(({ lastFailedAt, lastFailedBuildUrl, lastFailedJobId }) =>
      lastFailedAt && lastFailedBuildUrl
        ? [{ lastFailedAt, lastFailedBuildUrl, lastFailedJobId }]
        : []
    )
    .reduce<LinkedFailure | undefined>(newerFailure, undefined);

/** Distinct builds with the error; a build belongs to one pipeline, so the counts add up. */
const errorBuilds = (error: SuiteError): number =>
  [...error.byPipeline.values()].reduce((sum, builds) => sum + builds.size, 0);

/** The errors of every test in the suite, merged on the report's key, most builds first. */
const suiteErrors = (suite: FlakySuite, report: FlakyTestReport): SuiteError[] => {
  const byKey = new Map<string, SuiteError>();
  for (const test of suite.tests) {
    for (const error of test.errors) {
      const current = byKey.get(error.key);
      if (!current) {
        byKey.set(error.key, {
          key: error.key,
          message: error.message,
          byPipeline: new Map(
            error.byPipeline.map(({ pipeline, buildIds }) => [pipeline, new Set(buildIds)])
          ),
          branches: new Set(error.branches),
          tests: [test.title],
          lastFailedAt: error.lastFailedAt,
          lastFailedBuildUrl: error.lastFailedBuildUrl,
          lastFailedJobId: error.lastFailedJobId,
          onBranch: newestOnBranch(error, report),
        });
        continue;
      }
      for (const { pipeline, buildIds } of error.byPipeline) {
        current.byPipeline.set(
          pipeline,
          new Set([...(current.byPipeline.get(pipeline) ?? []), ...buildIds])
        );
      }
      for (const branch of error.branches) current.branches.add(branch);
      current.tests.push(test.title);
      current.onBranch = newerFailure(current.onBranch, newestOnBranch(error, report));
      if (error.lastFailedAt > current.lastFailedAt) {
        current.lastFailedAt = error.lastFailedAt;
        current.message = error.message;
        current.lastFailedBuildUrl = error.lastFailedBuildUrl;
        current.lastFailedJobId = error.lastFailedJobId;
      }
    }
  }
  return [...byKey.values()].sort(
    (a, b) => errorBuilds(b) - errorBuilds(a) || a.key.localeCompare(b.key)
  );
};

/**
 * An error seen on nothing but pull request builds is that pull request's, not the suite's. One
 * with no recorded branch is kept: it cannot be shown to be anyone's.
 */
const isPullRequestOnly = (error: SuiteError): boolean =>
  error.branches.size > 0 && [...error.branches].every(isPullRequestRef);

/**
 * `50% of failed runs (149 / 298). Latest: [kibana-on-merge #116652](…), 16 Nov.`, with the tests
 * that hit it when the suite has several, then the full message. The build linked is the newest on
 * a branch when the report records one, else the newest of any pipeline, a pull request included.
 */
const errorText = (suite: FlakySuite, error: SuiteError, failedBuilds: number, lead: string) => {
  const builds = errorBuilds(error);
  const share = formatPercent(failedBuilds > 0 ? builds / failedBuilds : 0);
  const failure: LinkedFailure = error.onBranch ?? error;
  const latest = failure.lastFailedBuildUrl
    ? `${pipelineBuildLink(failure.lastFailedBuildUrl, failure.lastFailedJobId)}, `
    : '';
  const hitBy = suite.tests.length > 1 ? ` Hit by ${andList(error.tests.map(inlineCode))}.` : '';
  return (
    `${lead}${share} of failed runs (${builds} / ${failedBuilds}). ` +
    `Latest: ${latest}${formatDay(failure.lastFailedAt)}.${hitBy}\n\n` +
    codeBlock(formatFullFailureMessage(error.message))
  );
};

/**
 * The suite's most common error in full, then the next ones up to `MAX_ERRORS` collapsed. Errors
 * seen only on pull request builds are left out, and the section says so, so that it describes
 * what the suite does on real branches.
 */
const errorsSection = (suite: FlakySuite, report: FlakyTestReport): string => {
  const all = suiteErrors(suite, report);
  if (all.length === 0) {
    return 'No failure messages were recorded for this suite.';
  }
  const errors = all.filter((error) => !isPullRequestOnly(error));
  const leftOut =
    errors.length < all.length
      ? '*Errors that only appeared in PR builds were excluded.*'
      : undefined;
  if (errors.length === 0) {
    return leftOut ?? '';
  }
  // A build that hit two errors counts once, so the shares can add up to more than 100%
  const failedBuilds = new Set(
    errors.flatMap((error) => [...error.byPipeline.values()].flatMap((builds) => [...builds]))
  ).size;
  const [first, ...next] = errors.slice(0, MAX_ERRORS);
  const rest = errors.length - MAX_ERRORS;
  return [
    errorText(suite, first, failedBuilds, '**Most common error**, in '),
    ...(next.length > 0
      ? [
          collapsed(
            plural(next.length, 'more error'),
            [
              ...next.map((error) => errorText(suite, error, failedBuilds, '')),
              ...(rest > 0 ? [`and ${plural(rest, 'more error')}.`] : []),
            ].join('\n\n')
          ),
        ]
      : []),
    ...(leftOut ? [leftOut] : []),
  ].join('\n\n');
};

const OWNERS = '**Owners**';
const FAILURE_HISTORY = '[Failure history](';
/** Joins the parts of the line under the summary; "Previously tracked in" is the last of them. */
export const SUMMARY_LINE_SEPARATOR = ' · ';

/** Whether a paragraph is the line under the summary, which the issues a suite replaces join. */
export const isSummaryLine = (paragraph: string): boolean =>
  paragraph.startsWith(OWNERS) || paragraph.startsWith(FAILURE_HISTORY);

/**
 * `**Owners** \`elastic/kibana-discover\` · [Failure history](…) · Previously tracked in #1.`: who
 * owns the suite, the history of its test when it has a single one, and the issues it replaces.
 */
const summaryLine = (suite: FlakySuite, previous: readonly number[]): string | undefined => {
  const parts = [
    ...(suite.owners.length > 0 ? [`${OWNERS} ${suite.owners.map(inlineCode).join(', ')}`] : []),
    ...(suite.tests.length === 1
      ? [`${FAILURE_HISTORY}${testHistoryUrl(suite.tests[0].testId)})`]
      : []),
    ...(previous.length > 0 ? [previouslyTrackedIn(previous)] : []),
  ];
  return parts.length > 0 ? parts.join(SUMMARY_LINE_SEPARATOR) : undefined;
};

/** The issues the suite issue replaces, of every test, in the order of its tests. */
const previousIssueNumbers = (
  suite: FlakySuite,
  { previousIssues }: FlakySuiteIssueContext
): number[] => [...new Set(suite.tests.flatMap(({ testId }) => previousIssues?.get(testId) ?? []))];

const relatedIssues = (ctx: FlakySuiteIssueContext): string | undefined =>
  ctx.relatedIssues && ctx.relatedIssues.length > 0
    ? `Possibly related: ${issueList(ctx.relatedIssues)}.`
    : undefined;

const joinSections = (sections: ReadonlyArray<string | undefined>): string =>
  sections.filter((section) => section !== undefined).join('\n\n');

/**
 * Heading of the section after the summary. The issues a suite replaces after it was filed are
 * listed above it, at the end of the summary.
 */
export const CI_IMPACT = 'CI impact';

/** `### <heading>` and its parts, or nothing when it has none. */
const headedSection = (
  heading: string,
  parts: ReadonlyArray<string | undefined>
): string | undefined =>
  parts.some((part) => part !== undefined) ? joinSections([`### ${heading}`, ...parts]) : undefined;

export const SKIP_TIP =
  '> [!TIP]\n' +
  "> Review the failures. If you'd like to skip the test, ask the #kibana-operations team " +
  'to `/skip` it, or skip the test case manually.';

/**
 * What follows the filing of a `failed-test` issue in `elastic/kibana`: the
 * `failed-test-investigator` workflow, which requests a fix from `flaky-test-fixer` when it finds
 * one.
 */
const NEXT_STEPS_TIP =
  '> [!TIP]\n' +
  '> An AI agent reviews these failures and comments here with the likely cause, and opens a draft ' +
  'fix PR when the fix is clear. To skip the test in the meantime, ask #kibana-operations to ' +
  '`/skip` it, or skip it manually.';

/**
 * Full issue body for a new suite issue, including the hidden metadata: the suite's tests, who
 * owns them and the issues it replaces, what they cost CI and where, with the numbers collapsed,
 * the errors they failed with, then what happens next.
 */
export const renderFlakySuiteIssueBody = (
  suite: FlakySuite,
  ctx: FlakySuiteIssueContext
): string => {
  const previous = previousIssueNumbers(suite, ctx);
  return updateIssueMetadata(
    joinSections([
      headedSection('Summary', [summary(suite, ctx.report), summaryLine(suite, previous)]),
      headedSection(CI_IMPACT, [skippedNote(suite), impact(suite), breakdown(suite, ctx.report)]),
      headedSection('Errors', [errorsSection(suite, ctx.report)]),
      relatedIssues(ctx),
      NEXT_STEPS_TIP,
    ]),
    {
      ...flakySuiteIssueMetadata(suite, ctx.report),
      ...(previous.length > 0 ? { 'suite.previousIssues': previous } : {}),
    },
    FLAKY_TEST_SUITE_METADATA_PREFIX
  );
};

/**
 * The body of a refreshed issue: the text stays as filed, a record of what the suite did then,
 * and only the hidden metadata is brought up to this report, as `/skip` and the failed-test
 * alerts of elastic/kibana-operations `triage/` read the suite's tests, branches, pipelines and
 * report count from it. This report's numbers go in the comment.
 */
export const refreshFlakySuiteIssueMetadata = (
  body: string,
  suite: FlakySuite,
  { report, previous, comment }: FlakySuiteIssueRefreshContext
): string =>
  updateIssueMetadata(
    body,
    flakySuiteIssueMetadata(suite, report, previous, comment),
    FLAKY_TEST_SUITE_METADATA_PREFIX
  );

/** `[6 Nov](…#job)`, the day of the newest failure linked to its job when the build is known. */
const lastFailedLink = ({
  lastFailedAt,
  lastFailedBuildUrl,
  lastFailedJobId,
}: BuildCounts): string | undefined => {
  if (!lastFailedAt) {
    return undefined;
  }
  const day = formatDay(lastFailedAt);
  return lastFailedBuildUrl
    ? `[${day}](${buildkiteJobUrl(lastFailedBuildUrl, lastFailedJobId)})`
    : day;
};

/**
 * Whether no report has found the suite flaky yet: a consistently failing issue, which the daily
 * report now finds flaky for the first time.
 */
const neverFlaky = (previous: RecordedFlakySuiteIssueMetadata | undefined): boolean =>
  previous !== undefined && previous['report.history'].length === 0;

/**
 * The flaky tests the issue has not shown, when it records the ones it has, or every flaky test
 * when it has never been flaky.
 */
const newlyFlakyTestIds = (
  suite: FlakySuite,
  previous: RecordedFlakySuiteIssueMetadata | undefined
): Set<string> => {
  const shown = previous?.['report.shownTestIds'] ?? (neverFlaky(previous) ? [] : undefined);
  return new Set(
    shown ? suite.tests.map(({ testId }) => testId).filter((id) => !shown.includes(id)) : []
  );
};

/** `still flaky`, or `now flaky` on an issue that has never been flaky, when it was closed too. */
const flakyState = (reopened: boolean, first: boolean): string => {
  if (first) {
    return reopened ? 'now flaky, after this issue was closed' : 'now flaky';
  }
  return reopened ? 'flaky again after this issue was closed' : 'still flaky';
};

/** `10% of builds (49 / 509)` */
const buildNumbers = ({ buildFailRate, failedBuilds, builds }: BuildCounts): string =>
  `${formatPercent(buildFailRate)} of builds (${failedBuilds} / ${builds})`;

const withLastFailed = (numbers: string, latest: BuildCounts | undefined): string => {
  const lastFailed = latest ? lastFailedLink(latest) : undefined;
  return lastFailed ? `${numbers}, last failed ${lastFailed}` : numbers;
};

type FlakySuiteTest = FlakySuite['tests'][number];

/**
 * The test's counts on those of the branches given where it is flaky itself, highest rate first,
 * as in the body's tests table: a stray failure on another branch is left out.
 */
const flakyOn = (
  test: FlakySuiteTest,
  branches: readonly JudgedScope[],
  thresholds: BranchThresholds
) => {
  const keys = new Set(branches.map(scopeKey));
  return test.byBranch
    .filter((stats) => keys.has(scopeKey(stats)) && isFlakyBranch(stats, thresholds))
    .sort((a, b) => b.buildFailRate - a.buildFailRate);
};

/**
 * `` - `sorts by status` (newly flaky): 10% of builds (49 / 509), last failed [9 Sep](…) ``: the
 * test's own numbers on the branches it is flaky on, each named when the comment covers several,
 * and its newest failure on them.
 */
const testLine = (
  test: FlakySuiteTest,
  flakyStats: ReturnType<typeof flakyOn>,
  nameBranches: boolean,
  newlyFlaky: boolean
): string => {
  const name = `${inlineCode(test.title)}${newlyFlaky ? ' (newly flaky)' : ''}`;
  const numbers = nameBranches
    ? flakyStats.map((stats) => `${buildNumbers(stats)} on ${formatScope(stats)}`).join(', ')
    : buildNumbers(flakyStats[0]);
  const latest = flakyStats.reduce<BuildCounts | undefined>(
    (newest, stats) =>
      stats.lastFailedAt && (!newest?.lastFailedAt || stats.lastFailedAt > newest.lastFailedAt)
        ? stats
        : newest,
    undefined
  );
  return `- ${name}: ${withLastFailed(numbers, latest)}`;
};

/**
 * What a comment covers: the branches where the suite is flaky and not skipped, worst first, a
 * pipeline judged on its own apart from the same branch of the others.
 */
const commentBranches = (suite: FlakySuite, thresholds: BranchThresholds): JudgedScope[] => {
  const flaky = flakyBranches(suite, thresholds);
  const skipped = branchSkips(suite);
  return worstPerKey(
    suite,
    (test) => test.byBranch,
    (stats) => scopeKey(stats)
  )
    .map(({ worst }): JudgedScope => ({ branch: worst.branch, pipeline: worst.pipeline }))
    .filter((scoped) => flaky.has(scopeKey(scoped)) && !skipped.has(scopeKey(scoped)));
};

/** The tests a comment lists, those flaky on one of its branches, with their counts there. */
const commentTests = (suite: FlakySuite, thresholds: BranchThresholds) => {
  const branches = commentBranches(suite, thresholds);
  return suite.tests
    .map((test) => ({ test, stats: flakyOn(test, branches, thresholds) }))
    .filter(({ stats }) => stats.length > 0);
};

/** The tests a comment names, as many as the body's tests table: what it records as shown. */
const commentedTestIds = (suite: FlakySuite, thresholds: BranchThresholds): string[] =>
  commentTests(suite, thresholds)
    .slice(0, MAX_TEST_ROWS)
    .map(({ test }) => test.testId);

/**
 * The comment of a refresh that found new failures: where the suite is flaky and not skipped, then
 * a line per test flaky there, as many as the body's tests table, with its own numbers and newest
 * failure, and the tests the issue has not shown marked as newly flaky. The body keeps the full
 * tables.
 */
export const renderFlakySuiteIssueComment = (
  suite: FlakySuite,
  { report, reopened, previous }: FlakySuiteIssueCommentContext
): string => {
  const first = neverFlaky(previous);
  const state = flakyState(reopened, first);
  const leadFor = (count: number) =>
    count > 1 ? `${plural(count, 'test')} ${state}` : `${state[0].toUpperCase()}${state.slice(1)}`;
  const branches = commentBranches(suite, report.thresholds);
  if (branches.length === 0) {
    return `${leadFor(suite.tests.length)}.`;
  }

  const where =
    branches.length === 1 ? `${reopened ? ',' : ''} on ${formatScope(branches[0])}` : '';
  const newlyFlaky = newlyFlakyTestIds(suite, previous);
  const listed = commentTests(suite, report.thresholds);
  const rest = listed.length - MAX_TEST_ROWS;
  return [
    `${leadFor(listed.length)}${where}:`,
    '',
    ...listed
      .slice(0, MAX_TEST_ROWS)
      .map(({ test, stats }) =>
        testLine(test, stats, branches.length > 1, !first && newlyFlaky.has(test.testId))
      ),
    ...(rest > 0 ? ['', `and ${plural(rest, 'more test')}.`] : []),
  ].join('\n');
};
