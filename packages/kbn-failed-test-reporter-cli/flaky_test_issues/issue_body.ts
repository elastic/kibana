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
import {
  andList,
  buildkiteJobUrl,
  CATEGORY_LABELS,
  codeBlock,
  collapsed,
  dashboardButton,
  daysOf,
  dayStrip,
  formatBuildLink,
  formatCount,
  formatDay,
  formatDayRange,
  formatFailedBranches,
  formatFullFailureMessage,
  formatPercent,
  formatScope,
  FRAMEWORK_LABELS,
  inlineCode,
  isFlakyBranch,
  isFlakyOnRecentBuildsOnly,
  isPullRequestRef,
  isServerless,
  issueList,
  KIBANA_BLOB_URL,
  NBSP,
  pipelineBuildLink,
  plural,
  previouslyTrackedIn,
  smallText,
  table,
  targetKinds,
  targetLabel,
  targetWhere,
  UNKNOWN_TARGET_MODE,
  type BranchThresholds,
  type PreviousIssues,
  type TestDays,
} from './markdown';
import {
  failedPullRequests,
  isHighImpact,
  isHighImpactBranch,
  isHighImpactPullRequests,
} from './impact';
import type { FlakySuite } from './suites';

/** Namespace of the hidden `kibanaCiData` block at the end of the issue body and comments. */
export const FLAKY_TEST_SUITE_METADATA_PREFIX = 'flaky-test-suite';

const MAX_TEST_ROWS = 15;
/** Marks a number that makes the suite high impact. */
const HIGH_IMPACT_MARK = '🔴';
/** Distinct errors shown; a suite with more gets a count of the rest. */
const MAX_ERRORS = 4;
/** GitHub rejects longer issue titles with a 422. */
const MAX_TITLE_LENGTH = 256;
/** Report snapshots kept in the metadata, one a day: about a month. */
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

export interface FlakySuiteIssueTextRefreshContext extends FlakySuiteIssueRefreshContext {
  /** Numbers of issues that mention the suite's file without being about it. */
  relatedIssues: readonly number[];
  /** Issues the suite issue replaces, for its "Previously tracked in" line. */
  previousIssues: readonly number[];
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
  /** Newest report recorded on the issue. */
  'report.generatedAt': string;
  /** Days a report found the suite flaky on, including the one the issue was filed on. */
  'report.count': number;
  /** One snapshot per day a report found the suite flaky on, oldest first. */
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

const utcDay = (time: Date): number =>
  Date.UTC(time.getUTCFullYear(), time.getUTCMonth(), time.getUTCDate());

/** Whether the issue already records a report of this report's UTC day. */
export const hasReportOfTheDay = (
  { 'report.generatedAt': recordedAt }: RecordedFlakySuiteIssueMetadata,
  report: FlakyTestReport
): boolean =>
  recordedAt !== undefined && utcDay(new Date(recordedAt)) === utcDay(report.generatedAt);

/** Hours between two rewrites of a flaky issue's text: by the runs after 00:00 and 12:00 UTC. */
const REFRESH_HOURS = 12;

const refreshSlot = (time: Date): number =>
  Math.floor(time.getTime() / (REFRESH_HOURS * 60 * 60 * 1000));

/** Whether the issue already records a report of this report's half of the UTC day. */
export const hasReportOfTheHalfDay = (
  { 'report.generatedAt': recordedAt }: RecordedFlakySuiteIssueMetadata,
  report: FlakyTestReport
): boolean =>
  recordedAt !== undefined && refreshSlot(new Date(recordedAt)) === refreshSlot(report.generatedAt);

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
 * this week, and pipelines it no longer fails on move first, keeping the latest failure last. The
 * history and the count get one entry a day, however often the report runs.
 */
export const flakySuiteIssueMetadata = (
  suite: FlakySuite,
  report: FlakyTestReport,
  previous?: RecordedFlakySuiteIssueMetadata,
  comment = false
): FlakySuiteIssueMetadata => {
  const pipelines = failedPipelines(suite, report);
  const recordedToday = previous !== undefined && hasReportOfTheDay(previous, report);
  const history = [
    ...(previous?.['report.history'] ?? []),
    ...(recordedToday ? [] : [snapshot(suite, report)]),
  ];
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
      ? (previous['report.count'] ?? previous['report.history'].length) + (recordedToday ? 0 : 1)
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
  return `⏭️ Latest run on ${inlineCode(latestRun.branch)} was skipped (${since}).`;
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

/** The worst test's counts on each branch the suite ran on, pull requests left out. */
const branchRows = (suite: FlakySuite) =>
  worstPerKey<FlakyTestBranchStats>(
    suite,
    (test) => test.byBranch.filter(({ branch }) => !isPullRequestRef(branch)),
    scopeKey
  );

/** One row of a table of places: a branch, a target, a pipeline. */
interface Place {
  label: string;
  counts: BuildCounts;
  latest?: BuildCounts;
  days?: TestDays;
  /** Whether every setup skips every test of the suite there. */
  skipped?: boolean;
}

const byFailedRuns = (a: Place, b: Place): number =>
  b.counts.failedBuilds - a.counts.failedBuilds || b.counts.builds - a.counts.builds;

const hasFailed = ({ counts }: Place): boolean => counts.failedBuilds > 0;

/** A pipeline that builds pull requests: the file failed on the branch of one in it. */
const isPullRequestPipeline = ({ failedBranchNames }: FlakyTestPipelineStats): boolean =>
  failedBranchNames?.some(isPullRequestRef) ?? false;

/** The pipelines that build pull requests the suite's file failed on. */
const pullRequestPipelines = (suite: FlakySuite): FlakyTestPipelineStats[] =>
  suite.byPipeline.filter((stats) => stats.failedBuilds > 0 && isPullRequestPipeline(stats));

const SKIPPED = '⏭️ skipped';

/**
 * Where the suite ran in the report scope: the worst test's counts on each branch and the days of
 * any test. `` `main` with FIPS `` for a pipeline judged on its own.
 */
const scopePlaces = (suite: FlakySuite, report: FlakyTestReport): Place[] => {
  const skipped = branchSkips(suite);
  const statsByKey = new Map<string, FlakyTestBranchStats[]>();
  for (const stats of suite.tests.flatMap(({ byBranch }) => byBranch)) {
    statsByKey.set(scopeKey(stats), [...(statsByKey.get(scopeKey(stats)) ?? []), stats]);
  }
  return branchRows(suite).map(({ worst, latest }): Place => {
    const key = scopeKey(worst);
    return {
      label: formatScope(worst),
      counts: worst,
      latest,
      days: daysOf(statsByKey.get(key) ?? [], report.window.lookbackDays),
      skipped: skipped.has(key),
    };
  });
};

/**
 * `Pull requests · 183 PRs`: the pull requests the suite's tests failed in, marked when they make
 * it high impact, with the runs of the file on the pipeline that builds them. The count is the one
 * the mark goes by, not the file's, which also covers the other suites of the file. It can't be
 * told apart by pipeline, so each of several pipelines that build pull requests has the file's.
 */
const pullRequestPlaces = (suite: FlakySuite, report: FlakyTestReport): Place[] => {
  const pipelines = pullRequestPipelines(suite);
  const pullRequests = failedPullRequests(suite);
  const ofSuite = pipelines.length === 1 && pullRequests > 0 ? pullRequests : undefined;
  return pipelines.map((stats): Place => ({
    label: [
      `${isHighImpactPullRequests(pullRequests) ? `${HIGH_IMPACT_MARK} ` : ''}Pull requests`,
      ...(pipelines.length > 1 ? [inlineCode(stats.pipeline)] : []),
      formatFailedBranches(stats, ofSuite),
    ].join(' · '),
    counts: stats,
    latest: stats,
    days: daysOf([stats], report.window.lookbackDays),
  }));
};

/** The branches a row of those the suite never failed on names, the ones it ran the most on. */
const MAX_OTHER_BRANCHES = 3;

/**
 * `4 other branches, e.g. \`main\`, \`9.6\`, \`9.5\``: the branches the suite never failed on
 * as one row, with the runs of them all and the days it ran on any. They are all named when they
 * are few.
 */
const otherBranches = (passing: readonly Place[]): Place => {
  const names = passing
    .slice(0, MAX_OTHER_BRANCHES)
    .map(({ label, skipped }) => (skipped ? `${label} (${SKIPPED})` : label));
  const allDays = passing.flatMap(({ days }) => (days ? [days] : []));
  return {
    label:
      `${passing.length} other branches` +
      `${passing.length > MAX_OTHER_BRANCHES ? ', e.g.' : ':'} ${names.join(', ')}`,
    counts: {
      builds: passing.reduce((sum, { counts }) => sum + counts.builds, 0),
      failedBuilds: 0,
      buildFailRate: 0,
    },
    // no days to show when a branch has none recorded
    ...(allDays.length === passing.length
      ? { days: { failed: new Set(), ran: new Set(allDays.flatMap(({ ran }) => [...ran])) } }
      : {}),
  };
};

/**
 * Where the suite ran, by branch: the pull requests and the branches of the report scope it
 * failed on, a row each, then those it never failed on, as one row when there are several.
 */
const branchPlaces = (suite: FlakySuite, report: FlakyTestReport): Place[] => {
  const places = [...pullRequestPlaces(suite, report), ...scopePlaces(suite, report)].sort(
    byFailedRuns
  );
  const passing = places.filter((place) => !hasFailed(place));
  return passing.length > 1 ? [...places.filter(hasFailed), otherBranches(passing)] : places;
};

/** The pipelines of the report scope judged together: all of them unless the report says which. */
const judgedTogether = ({ scope }: FlakyTestReport): string[] =>
  scope.judgedTogether ?? scope.pipelines;

/**
 * Where the suite's file failed other than on the branches of the report scope and in pull
 * requests, by pipeline, with the branches it failed on in each. The report has no pipeline the
 * file only passed on.
 */
const otherPipelinePlaces = (suite: FlakySuite, report: FlakyTestReport): Place[] => {
  const scopes = branchRows(suite).map(({ worst }) => worst.pipeline);
  const byBranch = new Set([
    ...scopes.filter((pipeline) => pipeline !== undefined),
    ...(scopes.includes(undefined) ? judgedTogether(report) : []),
    ...pullRequestPipelines(suite).map(({ pipeline }) => pipeline),
  ]);
  return suite.byPipeline
    .filter(({ pipeline, failedBuilds }) => failedBuilds > 0 && !byBranch.has(pipeline))
    .map((stats): Place => ({
      label: `${inlineCode(stats.pipeline)} · ${formatFailedBranches(stats)}`,
      counts: stats,
      latest: stats,
      days: daysOf([stats], report.window.lookbackDays),
    }))
    .sort(byFailedRuns);
};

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
 * The targets no test failed on, a row for those that ran in the same places: `Serverless
 * Observability (complete, logs essentials): local, on Elastic Cloud (MKI)`, local first, with
 * the runs of them all. Only modes that passed everywhere the row names share one, so it never
 * claims a place a mode failed on or didn't run in.
 */
const passingPlaces = (targets: readonly FlakyTestTargetStats[]): Place[] => {
  const byMode = new Map<string, FlakyTestTargetStats[]>();
  for (const target of targets) {
    byMode.set(target.mode, [...(byMode.get(target.mode) ?? []), target]);
  }
  const bySamePlaces = new Map<string, { modes: string[]; targets: FlakyTestTargetStats[] }>();
  for (const [mode, sameMode] of byMode) {
    const key = [...new Set(sameMode.map(targetWhere))].sort().join(' · ');
    const current = bySamePlaces.get(key);
    bySamePlaces.set(key, {
      modes: [...(current?.modes ?? []), mode],
      targets: [...(current?.targets ?? []), ...sameMode],
    });
  }
  return [...bySamePlaces.values()].map(({ modes, targets: merged }): Place => {
    const wheres = [
      ...new Set(
        merged
          .map((target) => ({ cloud: target.type === 'cloud', where: targetWhere(target) }))
          .sort((a, b) => Number(a.cloud) - Number(b.cloud) || a.where.localeCompare(b.where))
          .map(({ where }) => where)
      ),
    ];
    return {
      label:
        merged.length === 1
          ? targetLabel(merged[0])
          : `${targetKinds([...modes].sort())}: ${wheres.join(', ')}`,
      counts: {
        builds: merged.reduce((sum, { builds }) => sum + builds, 0),
        failedBuilds: 0,
        buildFailRate: 0,
      },
    };
  });
};

/**
 * Where the suite ran, by environment: a row for each target it failed on, marked 🟡 and first,
 * then the others, marked 🟢 and merged where they ran in the same places.
 */
const environmentPlaces = (rows: ReturnType<typeof targetRows>): Place[] => {
  const failing = rows
    .filter(({ worst }) => worst.failedBuilds > 0)
    .map(({ worst, latest }): Place => ({ label: targetLabel(worst), counts: worst, latest }));
  const passing = passingPlaces(
    rows.filter(({ worst }) => worst.failedBuilds === 0).map(({ worst }) => worst)
  );
  return [
    ...failing.sort(byFailedRuns).map((place) => ({ ...place, label: `🟡 ${place.label}` })),
    ...passing.sort(byFailedRuns).map((place) => ({ ...place, label: `🟢 ${place.label}` })),
  ];
};

/**
 * Whether the runs of the environments leave out the pull requests the suite has a row for: they
 * are those of the report scope, and the pipeline that builds the pull requests is outside it.
 */
const leavesOutPullRequests = (suite: FlakySuite, { scope }: FlakyTestReport): boolean =>
  scope.pipelines.length > 0 &&
  pullRequestPipelines(suite).some(({ pipeline }) => !scope.pipelines.includes(pipeline));

/**
 * The note under the environments, in small text: what the marks mean and that the runs leave
 * the pull requests out, then what local means when an environment is, once rather than on every
 * row. Serverless is simulated there, which it says when one of them is serverless.
 */
const environmentNote = (
  rows: ReturnType<typeof targetRows>,
  suite: FlakySuite,
  report: FlakyTestReport
): string => {
  const local = rows.filter(({ worst }) => worst.type === 'local');
  return [
    smallText(
      [
        '🟡 failed in some runs',
        '🟢 no failures',
        ...(leavesOutPullRequests(suite, report) ? ['pull requests not counted'] : []),
      ].join(' · ')
    ),
    ...(local.length > 0
      ? [
          smallText(
            '**Local**: Kibana and Elasticsearch run on the same machine as the tests, not on ' +
              `Elastic Cloud.${
                local.some(({ worst }) => isServerless(worst.mode))
                  ? ' Serverless is simulated.'
                  : ''
              }`
          ),
        ]
      : []),
  ].join('\n');
};

/** The tests table ranks a test only this high up the report's flaky tests on `main`. */
const MAX_RANK = 10;

/** Failed builds of a test on `main`, over the pipelines judged together. */
const failedOnMain = (test: FlakyTestEntry): number =>
  test.byBranch.find(({ branch, pipeline }) => branch === 'main' && pipeline === undefined)
    ?.failedBuilds ?? 0;

/**
 * Where a test stands among the report's flaky tests by failed builds on `main`: 1 for the test
 * that failed the most, tests with as many sharing a rank. Undefined when it didn't fail there.
 */
const rankOnMain = (test: FlakyTestEntry, { flaky }: FlakyTestReport): number | undefined => {
  const failed = failedOnMain(test);
  return failed > 0 ? 1 + flaky.filter((other) => failedOnMain(other) > failed).length : undefined;
};

/** A test's counts on the branches of the report scope it failed on, pull requests left out. */
const failingBranches = (test: FlakyTestEntry): FlakyTestBranchStats[] =>
  test.byBranch.filter(({ branch, failedBuilds }) => failedBuilds > 0 && !isPullRequestRef(branch));

/**
 * The days of the window a test failed on, on a branch of the report scope. Undefined when a
 * branch it failed on records none.
 */
const failedDays = (test: FlakyTestEntry, lookbackDays: number): number | undefined => {
  const failing = failingBranches(test);
  return failing.length > 0 ? daysOf(failing, lookbackDays)?.failed.size : undefined;
};

/**
 * The branch to count a test's failed builds on: one where they make the suite high impact, else
 * one the test is flaky on, else any it failed on. Of several, `main` comes first, then the one
 * it failed the most builds on. Undefined when it failed on no branch of the report scope.
 */
const worstBranch = (
  test: FlakyTestEntry,
  thresholds: BranchThresholds
): FlakyTestBranchStats | undefined => {
  const failing = failingBranches(test).sort((a, b) => b.failedBuilds - a.failedBuilds);
  const isMain = ({ branch, pipeline }: FlakyTestBranchStats) =>
    branch === 'main' && pipeline === undefined;
  const firstOf = (branches: FlakyTestBranchStats[]) => branches.find(isMain) ?? branches[0];
  return (
    firstOf(failing.filter(isHighImpactBranch)) ??
    firstOf(failing.filter((stats) => isFlakyBranch(stats, thresholds))) ??
    firstOf(failing)
  );
};

/**
 * The pipelines behind a test's failed builds on a branch: the pipeline judged on its own, else
 * those judged together its errors were seen on, the one with the most failed builds first. The
 * report doesn't tell the branches of an error's pipelines apart, so a test that failed on
 * several branches names the pipelines of them all.
 */
const pipelinesBehind = (
  test: FlakyTestEntry,
  stats: FlakyTestBranchStats,
  report: FlakyTestReport
): string[] => {
  if (stats.pipeline !== undefined) {
    return [stats.pipeline];
  }
  const together = judgedTogether(report);
  const builds = new Map<string, Set<string>>();
  for (const { pipeline, buildIds } of test.errors.flatMap(({ byPipeline }) => byPipeline)) {
    if (together.includes(pipeline)) {
      builds.set(pipeline, new Set([...(builds.get(pipeline) ?? []), ...buildIds]));
    }
  }
  return [...builds]
    .sort(([nameA, a], [nameB, b]) => b.size - a.size || nameA.localeCompare(nameB))
    .map(([pipeline]) => pipeline);
};

/**
 * `` 🔴 **49** of 509 (10%) · `kibana-on-merge` ``: the builds a test failed on a branch, marked
 * when they make the suite high impact, and the pipelines behind them. `**3** of the last 15` for
 * a test flaky on its newest builds only. The branch is named when the header of the column doesn't.
 */
const failedBuildsCell = (
  test: FlakyTestEntry,
  stats: FlakyTestBranchStats,
  report: FlakyTestReport,
  nameBranch: boolean
): string => {
  const pipelines = pipelinesBehind(test, stats, report).map(inlineCode).join(', ');
  const failed = isFlakyOnRecentBuildsOnly(stats, report.thresholds)
    ? `**${stats.recentFailedBuilds}** of the last ${stats.recentBuilds}`
    : `**${formatCount(stats.failedBuilds)}** of ${formatCount(stats.builds)} ` +
      `(${formatPercent(stats.buildFailRate)})`;
  return [
    `${isHighImpactBranch(stats) ? `${HIGH_IMPACT_MARK} ` : ''}` +
      `${failed}${nameBranch ? ` on ${formatScope(stats)}` : ''}`,
    ...(pipelines ? [pipelines] : []),
  ].join(' · ');
};

/**
 * The suite's tests, a row each with the test's own numbers: a button to its history dashboard,
 * its rank among the report's flaky tests on `main` (down to `MAX_RANK`), the days of the window
 * it failed on, and the builds it failed on a branch with the pipelines behind them. The branch
 * is in the header when the tests share it. A number no test has gets no column.
 */
const testsTable = (suite: FlakySuite, report: FlakyTestReport): string => {
  const { lookbackDays } = report.window;
  const shown = suite.tests.slice(0, MAX_TEST_ROWS).map((test) => {
    const rank = rankOnMain(test, report);
    return {
      test,
      rank: rank !== undefined && rank <= MAX_RANK ? rank : undefined,
      days: failedDays(test, lookbackDays),
      branch: worstBranch(test, report.thresholds),
    };
  });
  const withRank = shown.some(({ rank }) => rank !== undefined);
  const withDays = shown.some(({ days }) => days !== undefined);
  const branches = shown.flatMap(({ branch }) => (branch ? [branch] : []));
  const shared = new Set(branches.map(scopeKey)).size === 1 ? branches[0] : undefined;
  return table(
    [
      '',
      'Test',
      ...(withRank ? [`Rank on ${inlineCode('main')}`] : []),
      ...(withDays ? ['Days failed'] : []),
      ...(branches.length > 0
        ? [shared ? `Failed builds on ${formatScope(shared)}` : 'Failed builds']
        : []),
    ],
    shown.map(({ test, rank, days, branch }) => [
      dashboardButton(test.testId),
      inlineCode(test.title),
      ...(withRank ? [rank !== undefined ? `**Top ${rank}**` : '-'] : []),
      ...(withDays ? [days !== undefined ? `**${days}** of last ${lookbackDays}` : '-'] : []),
      ...(branches.length > 0
        ? [branch ? failedBuildsCell(test, branch, report, shared === undefined) : '-']
        : []),
    ])
  );
};

/**
 * `1 flaky test in [\`Default status alert\`](…):`, then the table of the suite's tests, and a
 * count of those it leaves out.
 */
const summary = (suite: FlakySuite, report: FlakyTestReport): string => {
  const subject = suite.suiteTitle ?? Path.basename(suite.filePath);
  const rest = suite.tests.length - MAX_TEST_ROWS;
  return [
    `${plural(suite.tests.length, 'flaky test')} in ` +
      `[${inlineCode(subject)}](${KIBANA_BLOB_URL}/${suite.filePath}):`,
    testsTable(suite, report),
    ...(rest > 0 ? [`and ${plural(rest, 'more flaky test')} in this file.`] : []),
  ].join('\n\n');
};

const stripCell = (days: TestDays | undefined, lookbackDays: number): string =>
  days ? dayStrip(days, lookbackDays) : '-';

/** `42 of 448 (9%)`, kept on one line, the failed runs in bold when asked. */
const failedRunsCell = ({ counts }: Place, bold: boolean): string => {
  const failed = formatCount(counts.failedBuilds);
  return [
    bold && counts.failedBuilds > 0 ? `**${failed}**` : failed,
    'of',
    formatCount(counts.builds),
    ...(counts.failedBuilds > 0 ? [`(${formatPercent(counts.buildFailRate)})`] : []),
  ].join(NBSP);
};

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
const placesTable = (
  header: string,
  rows: readonly Place[],
  { lookbackDays, bold = false }: { lookbackDays?: number; bold?: boolean } = {}
): string =>
  table(
    [
      header,
      ...(lookbackDays ? [`Last${NBSP}${lookbackDays}${NBSP}days`] : []),
      'Runs it failed in',
      'Latest failure',
    ],
    rows.map((place) => [
      place.skipped ? `${place.label} · ${SKIPPED}` : place.label,
      ...(lookbackDays ? [stripCell(place.days, lookbackDays)] : []),
      failedRunsCell(place, bold),
      latestFailureCell(place.latest),
    ])
  );

/**
 * Whether the squares can tell the days a retry rescued apart: every row that failed knows its
 * days no retry rescued. A test left unchecked for breakages has none on its branches.
 */
const knowRetries = (rows: readonly Place[]): boolean => {
  const failed = rows.filter((place) => hasFailed(place) && place.days !== undefined);
  return failed.length > 0 && failed.every(({ days }) => days?.unrecovered !== undefined);
};

/** A place without the days no retry rescued: every day it failed on is then red. */
const withoutRetries = ({ days, ...place }: Place): Place => ({
  ...place,
  ...(days ? { days: { failed: days.failed, ran: days.ran } } : {}),
});

/** What the squares mean, with or without the retries. */
const dayLegend = (withRetries: boolean): string =>
  [
    '🟩 no failures',
    ...(withRetries
      ? ['🟨 failed, then passed on a retry', '🟥 failed, even after retries']
      : ['🟥 failed']),
    "⬜ didn't run",
    'one square per day, oldest first',
  ].join(' · ');

/**
 * The headings of the tables. That of the branches is the first of the issue, right after its
 * summary: the issues a suite replaces after it was filed are listed above it.
 */
export const BY_BRANCH = '### By branch';
const BY_ENVIRONMENT = '### By environment';
const OTHER_PIPELINES = 'Other pipelines it failed on';

/**
 * Where the suite failed, in tables to scan: by branch, pull requests included, with a strip of
 * its days on each and a note when its latest run was skipped, then by environment. Each has its
 * legend under it, in small text. The pipelines outside the report scope follow, collapsed. The
 * strips tell the retries apart on every row or on none, so that one legend is true of them all.
 */
const whereItFailed = (suite: FlakySuite, report: FlakyTestReport): string | undefined => {
  const skipped = skippedNote(suite);
  const { lookbackDays } = report.window;
  const allBranches = branchPlaces(suite, report);
  const allOthers = otherPipelinePlaces(suite, report);
  const withRetries = knowRetries([...allBranches, ...allOthers]);
  const branches = withRetries ? allBranches : allBranches.map(withoutRetries);
  const others = withRetries ? allOthers : allOthers.map(withoutRetries);
  const targets = targetRows(suite);
  const environments = environmentPlaces(targets);
  const withDays = [...branches, ...others];
  const parts = [
    ...(branches.length > 0
      ? [
          BY_BRANCH,
          ...(skipped ? [skipped] : []),
          placesTable('Branch', branches, { lookbackDays, bold: true }),
          // nothing to explain in a report written before the days were recorded
          ...(withDays.some(({ days }) => days !== undefined)
            ? [smallText(dayLegend(withRetries))]
            : []),
        ]
      : []),
    ...(environments.length > 0
      ? [
          BY_ENVIRONMENT,
          placesTable('Environment', environments, { bold: true }),
          environmentNote(targets, suite, report),
        ]
      : []),
    ...(others.length > 0
      ? [collapsed(OTHER_PIPELINES, placesTable('Pipeline · branch', others, { lookbackDays }))]
      : []),
  ];
  return parts.length > 0 ? parts.join('\n\n') : undefined;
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
 * `**50% of failed runs** (149 / 298) · Latest: [kibana-on-merge #116652](…), 16 Nov.`, with the tests
 * that hit it when the suite has several, then the full message. The build linked is the newest on
 * a branch when the report records one, else the newest of any pipeline, a pull request included.
 */
const errorText = (suite: FlakySuite, error: SuiteError, failedBuilds: number) => {
  const builds = errorBuilds(error);
  const share = formatPercent(failedBuilds > 0 ? builds / failedBuilds : 0);
  const failure: LinkedFailure = error.onBranch ?? error;
  const latest = failure.lastFailedBuildUrl
    ? `${pipelineBuildLink(failure.lastFailedBuildUrl, failure.lastFailedJobId)}, `
    : '';
  const hitBy = suite.tests.length > 1 ? ` Hit by ${andList(error.tests.map(inlineCode))}.` : '';
  return (
    `**${share} of failed runs** (${builds} / ${failedBuilds}) · ` +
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
    errorText(suite, first, failedBuilds),
    ...(next.length > 0
      ? [
          collapsed(
            plural(next.length, 'more error'),
            [
              ...next.map((error) => errorText(suite, error, failedBuilds)),
              ...(rest > 0 ? [`and ${plural(rest, 'more error')}.`] : []),
            ].join('\n\n')
          ),
        ]
      : []),
    ...(leftOut ? [leftOut] : []),
  ].join('\n\n');
};

const OWNERS = '**Owners**';
/** Joins the parts of the line under the tests; "Previously tracked in" is the last of them. */
export const SUMMARY_LINE_SEPARATOR = ' · ';

/** Whether a paragraph is the line under the tests, which the issues a suite replaces join. */
export const isSummaryLine = (paragraph: string): boolean => paragraph.startsWith(OWNERS);

/**
 * `**Owners** \`elastic/kibana-discover\` · Previously tracked in #1.`: who owns the suite and the
 * issues it replaces.
 */
export const summaryLine = (
  suite: Pick<FlakySuite, 'owners'>,
  previous: readonly number[]
): string | undefined => {
  const parts = [
    ...(suite.owners.length > 0 ? [`${OWNERS} ${suite.owners.map(inlineCode).join(', ')}`] : []),
    ...(previous.length > 0 ? [previouslyTrackedIn(previous)] : []),
  ];
  return parts.length > 0 ? parts.join(SUMMARY_LINE_SEPARATOR) : undefined;
};

/** The issues the suite issue replaces, of every test, in the order of its tests. */
const previousIssueNumbers = (
  suite: FlakySuite,
  { previousIssues }: FlakySuiteIssueContext
): number[] => [...new Set(suite.tests.flatMap(({ testId }) => previousIssues?.get(testId) ?? []))];

const relatedIssues = (numbers: readonly number[] = []): string | undefined =>
  numbers.length > 0 ? `Possibly related: ${issueList(numbers)}.` : undefined;

const joinSections = (sections: ReadonlyArray<string | undefined>): string =>
  sections.filter((section) => section !== undefined).join('\n\n');

/** `### <heading>` and its parts, or nothing when it has none. */
const headedSection = (
  heading: string,
  parts: ReadonlyArray<string | undefined>
): string | undefined =>
  parts.some((part) => part !== undefined) ? joinSections([`### ${heading}`, ...parts]) : undefined;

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

/** `last 7 days (2–9 Sep)`: the days the report's numbers cover. */
const reportWindow = ({ window }: FlakyTestReport): string =>
  `last ${window.lookbackDays} days (${formatDayRange(window.from, window.to)})`;

/** `**Last updated: 9 Sep 2026, 09:04 UTC** · last 7 days (2–9 Sep) · refreshed every 12 hours …` */
const lastUpdatedLine = (report: FlakyTestReport): string =>
  [
    `**Last updated: ${formatDay(report.generatedAt, true)}, ` +
      `${report.generatedAt.toISOString().slice(11, 16)} UTC**`,
    reportWindow(report),
    `refreshed every ${REFRESH_HOURS} hours while the suite stays flaky`,
  ].join(' · ');

/** What a comment ends with when its refresh rewrote the body's text. */
export const descriptionUpdatedNote = (report: FlakyTestReport): string =>
  smallText(`The description above was updated with the ${reportWindow(report)}.`);

/**
 * The text of a suite issue, without its hidden metadata: when its numbers are from, the suite's
 * tests with their numbers, who owns them and the issues it replaces, where they failed by branch
 * and by environment, the errors they failed with, then what happens next.
 */
const flakySuiteIssueText = (
  suite: FlakySuite,
  report: FlakyTestReport,
  previous: readonly number[],
  related?: readonly number[]
): string =>
  joinSections([
    lastUpdatedLine(report),
    // the tests follow under no heading of their own
    summary(suite, report),
    summaryLine(suite, previous),
    whereItFailed(suite, report),
    headedSection('Errors', [errorsSection(suite, report)]),
    relatedIssues(related),
    NEXT_STEPS_TIP,
  ]);

/** Full issue body for a new suite issue: its text, then the hidden metadata. */
export const renderFlakySuiteIssueBody = (
  suite: FlakySuite,
  ctx: FlakySuiteIssueContext
): string => {
  const previous = previousIssueNumbers(suite, ctx);
  return updateIssueMetadata(
    flakySuiteIssueText(suite, ctx.report, previous, ctx.relatedIssues),
    {
      ...flakySuiteIssueMetadata(suite, ctx.report),
      ...(previous.length > 0 ? { 'suite.previousIssues': previous } : {}),
    },
    FLAKY_TEST_SUITE_METADATA_PREFIX
  );
};

const METADATA_START = '\n\n<!-- kibanaCiData = ';

/** The body's text and hidden metadata, which stays last. */
export const splitBody = (body: string): [text: string, metadata: string] => {
  const start = body.indexOf(METADATA_START);
  return start === -1 ? [body, ''] : [body.slice(0, start), body.slice(start)];
};

/** Whether the title is that of an issue filed as flaky, whose text the refresh rewrites. */
export const hasFlakySuiteIssueTitle = (title: string): boolean => title.startsWith('Flaky ');

/**
 * The body of a refreshed issue that keeps its text, a consistently failing one: only the hidden
 * metadata is brought up to this report, as `/skip` and the failed-test alerts of
 * elastic/kibana-operations `triage/` read the suite's tests, branches, pipelines and report
 * count from it. This report's numbers go in the comment.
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

/**
 * The body of a refreshed flaky suite issue: its text rewritten with this report's numbers, its
 * hidden metadata kept and brought up to the report.
 */
export const refreshFlakySuiteIssueBody = (
  body: string,
  suite: FlakySuite,
  {
    report,
    previous,
    comment,
    relatedIssues: related,
    previousIssues,
  }: FlakySuiteIssueTextRefreshContext
): string =>
  updateIssueMetadata(
    flakySuiteIssueText(suite, report, previousIssues, related) + splitBody(body)[1],
    {
      ...flakySuiteIssueMetadata(suite, report, previous, comment),
      ...(previousIssues.length > 0 ? { 'suite.previousIssues': [...previousIssues] } : {}),
    },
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
 * Whether no report has found the suite flaky yet: a consistently failing issue, which the flaky
 * test report now finds flaky for the first time.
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

/** `10% of builds (49 / 509)`, or `3 of the last 15 builds` for a test flaky on those only. */
const buildNumbers = (stats: FlakyTestBranchStats, thresholds: BranchThresholds): string =>
  isFlakyOnRecentBuildsOnly(stats, thresholds)
    ? `${stats.recentFailedBuilds} of the last ${stats.recentBuilds} builds`
    : `${formatPercent(stats.buildFailRate)} of builds (${stats.failedBuilds} / ${stats.builds})`;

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
  thresholds: BranchThresholds,
  nameBranches: boolean,
  newlyFlaky: boolean
): string => {
  const name = `${inlineCode(test.title)}${newlyFlaky ? ' (newly flaky)' : ''}`;
  const numbers = nameBranches
    ? flakyStats
        .map((stats) => `${buildNumbers(stats, thresholds)} on ${formatScope(stats)}`)
        .join(', ')
    : buildNumbers(flakyStats[0], thresholds);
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
        testLine(
          test,
          stats,
          report.thresholds,
          branches.length > 1,
          !first && newlyFlaky.has(test.testId)
        )
      ),
    ...(rest > 0 ? ['', `and ${plural(rest, 'more test')}.`] : []),
  ].join('\n');
};
