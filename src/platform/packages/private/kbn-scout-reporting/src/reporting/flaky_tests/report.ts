/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'node:fs';
import path from 'node:path';
import type { Client as ESClient } from '@elastic/elasticsearch';
import { timeoutSignal } from '@kbn/std';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  branchCountsWithout,
  describeBreakage,
  findBreakages,
  unrecoveredDaysByScope,
  type BranchCounts,
  type Breakage,
  type SetupBuilds,
} from './breakages';
import { ESQL_ROW_LIMIT } from './esql';
import { describeScope, scopeKey, type JudgedScope } from './judged_scope';
import { fetchPullRequestTests, pullRequestScope } from './pull_requests';
import { describeFix, lastFailures, looksFixed } from './recently_fixed';
import {
  fetchBranchCounts,
  fetchBranchStats,
  fetchFailingFiles,
  fetchFilePipelineStats,
  fetchInfraFailureBuilds,
  fetchRecentBuilds,
  fetchSampleFailures,
  fetchSetupBuilds,
  fetchTargetStats,
  fetchTestErrors,
  fetchTestMetadata,
  fetchTestStats,
  fileStatsKey,
  type BranchCountsRow,
  type FlakyTestQueryScope,
  type RecentBuildsRow,
  type RecentBuildsThresholds,
  type TestMetadataRow,
  type TestStatsRow,
} from './queries';
import {
  FLAKY_TEST_CLASSIFICATIONS,
  FLAKY_TEST_REPORT_SCHEMA_VERSION,
  FlakyTestReportSchema,
  type FlakyTestBranchStats,
  type FlakyTestClassification,
  type FlakyTestEntry,
  type FlakyTestError,
  type FlakyTestFileStats,
  type FlakyTestFlakiestBranch,
  type FlakyTestLatestRun,
  type FlakyTestPipelineStats,
  type FlakyTestReport,
  type FlakyTestSampleFailure,
  type FlakyTestReportOptions,
  type FlakyTestReportThresholds,
  type FlakyTestTargetStats,
  type TestFramework,
} from './schema';

/** The newest of the per-branch latest runs, tagged with its branch. */
export const latestRunAcrossBranches = (
  byBranch: readonly FlakyTestBranchStats[] | undefined
): FlakyTestLatestRun | undefined => {
  let latest: FlakyTestLatestRun | undefined;
  for (const { branch, latestRun } of byBranch ?? []) {
    if (latestRun && (!latest || latestRun.timestamp > latest.timestamp)) {
      latest = { ...latestRun, branch };
    }
  }
  return latest;
};

type BuildThresholds = Pick<
  FlakyTestReportThresholds,
  'minBuilds' | 'minFailedBuilds' | 'minFailRate' | 'recentBuilds' | 'minRecentFailedBuilds'
>;

/** The recent builds rule, when the thresholds turn it on. */
export const recentBuildsRule = ({
  recentBuilds = 0,
  minRecentFailedBuilds = 0,
}: Pick<BuildThresholds, 'recentBuilds' | 'minRecentFailedBuilds'>):
  | RecentBuildsThresholds
  | undefined =>
  recentBuilds > 0 && minRecentFailedBuilds > 0
    ? { recentBuilds, minRecentFailedBuilds }
    : undefined;

/**
 * Whether the totals could clear the thresholds. A branch never has more builds or failed builds
 * than the total, so this is a cheap pre-check before the per-branch counts are fetched; the
 * failure rate is left out on purpose, as a flaky branch can be diluted by clean ones.
 */
export const mayQualify = (
  stats: Pick<TestStatsRow, 'builds' | 'failedBuilds'>,
  thresholds: Pick<BuildThresholds, 'minBuilds' | 'minFailedBuilds'>
): boolean =>
  stats.builds >= thresholds.minBuilds && stats.failedBuilds >= thresholds.minFailedBuilds;

/** A branch's newest builds and the failed ones among them, when it was checked on them. */
type RecentCounts = Pick<FlakyTestFlakiestBranch, 'recentBuilds' | 'recentFailedBuilds'>;

type JudgedCounts = Pick<BranchCountsRow, 'branch' | 'pipeline' | 'builds' | 'failedBuilds'> &
  RecentCounts;

/** Whether the branch clears the thresholds over the window: builds, failed builds and rate. */
const clearsWindowThresholds = (
  row: Pick<BranchCountsRow, 'builds' | 'failedBuilds'>,
  thresholds: BuildThresholds
): boolean =>
  mayQualify(row, thresholds) && row.failedBuilds / row.builds >= thresholds.minFailRate;

/** Whether the branch clears the recent builds rule: enough builds, enough failed newest ones. */
const clearsRecentBuildsRule = (
  row: Pick<BranchCountsRow, 'builds'> & RecentCounts,
  thresholds: BuildThresholds
): boolean => {
  const rule = recentBuildsRule(thresholds);
  return (
    rule !== undefined &&
    row.builds >= thresholds.minBuilds &&
    (row.recentFailedBuilds ?? 0) >= rule.minRecentFailedBuilds
  );
};

/**
 * The rows with their newest builds and the failed ones among them, those in `excludedBuildIds`
 * left out, on the branches `recentBuilds` has.
 */
export const withRecentBuilds = <T extends JudgedScope>(
  rows: readonly T[],
  recentBuilds: readonly RecentBuildsRow[],
  excludedBuildIds: ReadonlySet<string> = new Set()
): Array<T & RecentCounts> => {
  const byScope = new Map(recentBuilds.map((recent) => [scopeKey(recent), recent]));
  return rows.map((row) => {
    const recent = byScope.get(scopeKey(row));
    return recent
      ? {
          ...row,
          recentBuilds: recent.builds,
          recentFailedBuilds: recent.failedBuildIds.filter((id) => !excludedBuildIds.has(id))
            .length,
        }
      : row;
  });
};

/**
 * The branches clearing the thresholds on their own, over the window or on their newest builds,
 * highest build failure rate first. A branch of a pipeline judged on its own is checked apart
 * from the same branch of the others.
 */
export const qualifyingBranches = (
  byBranch: readonly JudgedCounts[],
  thresholds: BuildThresholds
): FlakyTestFlakiestBranch[] =>
  byBranch
    .filter(
      (row) => clearsWindowThresholds(row, thresholds) || clearsRecentBuildsRule(row, thresholds)
    )
    .map((row) => ({
      branch: row.branch,
      ...(row.pipeline ? { pipeline: row.pipeline } : {}),
      builds: row.builds,
      failedBuilds: row.failedBuilds,
      buildFailRate: row.failedBuilds / row.builds,
      ...(row.recentBuilds === undefined
        ? {}
        : { recentBuilds: row.recentBuilds, recentFailedBuilds: row.recentFailedBuilds }),
    }))
    .sort((a, b) => b.buildFailRate - a.buildFailRate || b.failedBuilds - a.failedBuilds);

/**
 * The branch that qualifies the test: among the branches clearing the thresholds on their
 * own, the one with the highest build failure rate (ties broken by failed builds). Thresholds
 * apply per branch so that a test flaky on one branch is not hidden by clean runs on another.
 */
export const flakiestQualifyingBranch = (
  byBranch: readonly JudgedCounts[],
  thresholds: BuildThresholds
): FlakyTestFlakiestBranch | undefined => qualifyingBranches(byBranch, thresholds)[0];

/** Why a flaky test is dropped from the report. */
export type DropCause = 'broken' | 'breakages' | 'infra' | 'fixed';

/**
 * What the history of a flaky test means for it: dropped, kept without its breakages and infra
 * failures, or nothing.
 */
export type FlakyTestCheck =
  | { outcome: 'none' }
  | { outcome: 'dropped'; cause: DropCause; reason: string }
  | {
      outcome: 'kept';
      /** Builds in its breakages, to take off its counts. */
      breakageBuilds: number;
      /** Builds it failed in on infrastructure only, to take off its failed builds. */
      infraFailures: readonly InfraFailure[];
      /** The branch it qualifies on without them. */
      flakiestBranch: FlakyTestFlakiestBranch;
      /** Its newest builds per branch without them, when it was checked on those. */
      recentBuilds?: RecentBuildsRow[];
    };

const breakagesReason = (breakages: readonly Breakage[]): string => {
  if (breakages.length === 1) {
    return `below the thresholds without its breakage, ${describeBreakage(breakages[0])}`;
  }
  const longest = breakages.reduce((a, b) => (b.builds.length > a.builds.length ? b : a));
  return (
    `below the thresholds without its ${breakages.length} breakages, ` +
    `the longest ${describeBreakage(longest)}`
  );
};

/** A build the test failed in on infrastructure only, with the branch it ran on. */
export interface InfraFailure extends JudgedScope {
  buildNumber: number;
}

/**
 * The builds the test failed in on infrastructure only, by build id, each once however many
 * setups it failed in. The builds of a breakage are left out: those are taken off the counts
 * altogether.
 */
const findInfraFailures = (
  setups: readonly SetupBuilds[],
  infraBuildIds: ReadonlySet<string>,
  breakageBuildIds: ReadonlySet<string>
): Map<string, InfraFailure> => {
  const failures = new Map<string, InfraFailure>();
  for (const { branch, pipeline, builds } of setups) {
    for (const { buildId, buildNumber, outcome } of builds) {
      if (outcome !== 'passed' && infraBuildIds.has(buildId) && !breakageBuildIds.has(buildId)) {
        failures.set(buildId, { branch, ...(pipeline ? { pipeline } : {}), buildNumber });
      }
    }
  }
  return failures;
};

/**
 * The setups with the builds the test failed in on infrastructure only as clean builds, as the
 * counts have them: the test ran there without failing itself. The builds of a breakage are left
 * as they are, like in `findInfraFailures`.
 */
const withInfraFailuresAsClean = (
  setups: readonly SetupBuilds[],
  infraBuildIds: ReadonlySet<string>,
  breakageBuildIds: ReadonlySet<string>
): SetupBuilds[] =>
  setups.map((setup) => ({
    ...setup,
    builds: setup.builds.map((build) => {
      if (!infraBuildIds.has(build.buildId) || breakageBuildIds.has(build.buildId)) {
        return build;
      }
      const { failedAt, failedDaysAgo, ...clean } = build;
      return clean;
    }),
  }));

/**
 * The per-branch counts without the infra failures: each is a build that no longer counts as
 * failed. It still counts as a build of its branch, or of its pipeline when judged on its own.
 */
export const branchCountsWithoutInfraFailures = <T extends BranchCounts>(
  counts: readonly T[],
  infraFailures: readonly InfraFailure[]
): T[] => {
  const failuresByScope = new Map<string, number>();
  for (const failure of infraFailures) {
    const key = scopeKey(failure);
    failuresByScope.set(key, (failuresByScope.get(key) ?? 0) + 1);
  }
  return counts.map((row) => ({
    ...row,
    failedBuilds: row.failedBuilds - (failuresByScope.get(scopeKey(row)) ?? 0),
  }));
};

/**
 * The per-branch stats of a test without its infra failures, the way it was judged, so the issue
 * shows what it was reported for. The builds of its breakages stay in, as documented on the schema.
 */
export const branchStatsWithoutInfraFailures = (
  stats: readonly FlakyTestBranchStats[],
  infraFailures: readonly InfraFailure[]
): FlakyTestBranchStats[] =>
  infraFailures.length === 0
    ? [...stats]
    : branchCountsWithoutInfraFailures(stats, infraFailures).map((row) => ({
        ...row,
        buildFailRate: row.builds > 0 ? row.failedBuilds / row.builds : 0,
      }));

const infraFailuresReason = (infraFailures: readonly InfraFailure[]): string => {
  const builds = infraFailures
    .map(({ buildNumber }) => buildNumber)
    .sort((a, b) => a - b)
    .map((number) => `#${number}`)
    .join(', ');
  return infraFailures.length === 1
    ? `below the thresholds without its infra failure (build ${builds})`
    : `below the thresholds without its ${infraFailures.length} infra failures (builds ${builds})`;
};

/**
 * Checks the history of a flaky test, its builds in every setup where it failed, for what the
 * build counts miss. A breakage, builds in a row failing every attempt too many to be chance, has
 * one cause rather than being flakiness: a test in one up to its latest build is broken right now,
 * and one that clears the thresholds only with its past breakages is not flaky. Neither is one that
 * clears them only with its infra failures, the builds where every failure matches an infra
 * failure rule (`infraBuildIds`): those don't count as failed builds. A test that stopped failing
 * on every branch it qualifies on, for long enough to tell, is fixed. All four are dropped; any
 * other test with breakages or infra failures is kept, counted without them. `recentBuilds` are
 * its newest builds per branch, for the recent builds rule.
 */
export const checkFlakyTest = (
  setups: readonly SetupBuilds[],
  branchCounts: readonly BranchCountsRow[],
  thresholds: BuildThresholds,
  now: Date,
  infraBuildIds: ReadonlySet<string> = new Set(),
  recentBuilds: readonly RecentBuildsRow[] = []
): FlakyTestCheck => {
  const breakages = setups.flatMap(findBreakages);
  const ongoing = breakages.find((breakage) => breakage.ongoing);
  if (ongoing) {
    return {
      outcome: 'dropped',
      cause: 'broken',
      reason: `broken right now, ${describeBreakage(ongoing)}`,
    };
  }
  const breakageBuildIds = new Set(
    breakages.flatMap(({ builds }) => builds.map(({ buildId }) => buildId))
  );
  const infraFailuresByBuild = findInfraFailures(setups, infraBuildIds, breakageBuildIds);
  const infraFailures = [...infraFailuresByBuild.values()];
  // The newest builds lose the same failures as the counts: breakages and infra failures
  const notFlakiness = new Set([...breakageBuildIds, ...infraFailuresByBuild.keys()]);
  const withoutBreakages = withRecentBuilds(
    branchCountsWithout(branchCounts, breakages),
    recentBuilds,
    breakageBuildIds
  );
  const qualifying = qualifyingBranches(
    withRecentBuilds(
      branchCountsWithoutInfraFailures(withoutBreakages, infraFailures),
      recentBuilds,
      notFlakiness
    ),
    thresholds
  );
  if (qualifying.length === 0) {
    // Flaky without its breakages alone: the infra failures are what it clears the thresholds with
    if (infraFailures.length > 0 && qualifyingBranches(withoutBreakages, thresholds).length > 0) {
      return { outcome: 'dropped', cause: 'infra', reason: infraFailuresReason(infraFailures) };
    }
    return breakages.length === 0
      ? { outcome: 'none' }
      : { outcome: 'dropped', cause: 'breakages', reason: breakagesReason(breakages) };
  }

  const lastFailureByScope = new Map(
    lastFailures(withInfraFailuresAsClean(setups, infraBuildIds, breakageBuildIds)).map(
      (lastFailure) => [scopeKey(lastFailure), lastFailure]
    )
  );
  const fixes = qualifying.map((branch) => {
    const lastFailure = lastFailureByScope.get(scopeKey(branch));
    const { buildFailRate } = branch;
    return lastFailure && looksFixed(lastFailure, buildFailRate, now)
      ? { lastFailure, missedFailures: lastFailure.cleanBuilds * buildFailRate }
      : undefined;
  });
  if (fixes.every((fix) => fix !== undefined)) {
    const leastFixed = fixes.reduce((a, b) => (b.missedFailures < a.missedFailures ? b : a));
    return {
      outcome: 'dropped',
      cause: 'fixed',
      reason: `fixed, ${describeFix(leastFixed.lastFailure)}`,
    };
  }

  return breakages.length === 0 && infraFailures.length === 0
    ? { outcome: 'none' }
    : {
        outcome: 'kept',
        breakageBuilds: breakageBuildIds.size,
        infraFailures,
        flakiestBranch: qualifying[0],
        ...(recentBuilds.length > 0
          ? {
              recentBuilds: recentBuilds.map((recent) => ({
                ...recent,
                failedBuildIds: recent.failedBuildIds.filter((id) => !notFlakiness.has(id)),
              })),
            }
          : {}),
      };
};

/**
 * A qualifying test is flaky when it had at least one clean pass or recovered on an in-run
 * retry anywhere in the window; otherwise it is simply broken.
 */
export const classifyTest = (
  stats: Pick<TestStatsRow, 'runs' | 'fails' | 'retryFlakes'>
): FlakyTestClassification => {
  const passes = stats.runs - stats.fails;
  return passes > 0 || stats.retryFlakes > 0 ? 'flaky' : 'consistently-failing';
};

type Rankable = Pick<FlakyTestEntry, 'failedBuilds' | 'buildFailRate' | 'lastFailedAt'> &
  Partial<Pick<FlakyTestEntry, 'flakiestBranch'>>;

/** The rate the test qualified on; the diluted total for reports written before it existed. */
const rankingRate = (entry: Rankable): number =>
  entry.flakiestBranch?.buildFailRate ?? entry.buildFailRate;

/**
 * Most failed builds first; ties broken by the build failure rate on the flakiest branch, then
 * by most recent failure.
 */
export const compareByFailedBuilds = (a: Rankable, b: Rankable): number =>
  b.failedBuilds - a.failedBuilds ||
  rankingRate(b) - rankingRate(a) ||
  b.lastFailedAt.getTime() - a.lastFailedAt.getTime();

export const rankTests = <T extends Rankable>(entries: readonly T[]): T[] =>
  [...entries].sort(compareByFailedBuilds);

/** An entry before the per-test lookups (latest run, branch and target stats, failures) are attached. */
type AggregatedEntry = Omit<
  FlakyTestEntry,
  'latestRun' | 'byBranch' | 'byTarget' | 'sampleFailures' | 'errors'
>;

const toEntry = (
  stats: TestStatsRow,
  flakiestBranch: FlakyTestFlakiestBranch | undefined,
  metadata: TestMetadataRow | undefined
): AggregatedEntry => ({
  testId: stats.testId,
  framework: stats.framework,
  title: metadata?.title ?? '(unknown)',
  suiteTitle: metadata?.suiteTitle,
  filePath: metadata?.filePath ?? '(unknown)',
  configPath: metadata?.configPath,
  configCategory: metadata?.configCategory,
  owners: metadata?.owners ?? [],
  areas: metadata?.areas ?? [],
  runs: stats.runs,
  fails: stats.fails,
  passes: stats.runs - stats.fails,
  retryFlakes: stats.retryFlakes,
  builds: stats.builds,
  failedBuilds: stats.failedBuilds,
  buildFailRate: stats.builds > 0 ? stats.failedBuilds / stats.builds : 0,
  failedBranches: stats.failedBranches,
  flakiestBranch,
  firstFailedAt: stats.firstFailedAt,
  lastFailedAt: stats.lastFailedAt,
});

/** Number of tests per branch they qualified on (`describeScope`), largest count first. */
export const countByFlakiestBranch = (
  entries: ReadonlyArray<{ flakiestBranch?: Pick<FlakyTestFlakiestBranch, 'branch' | 'pipeline'> }>
): Record<string, number> => {
  const counts = new Map<string, number>();
  for (const { flakiestBranch } of entries) {
    if (!flakiestBranch) continue;
    const label = describeScope(flakiestBranch);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].sort(([, a], [, b]) => b - a));
};

/** `main: 167, 9.5: 19` */
export const formatCounts = (counts: Readonly<Partial<Record<string, number>>>): string =>
  Object.entries(counts)
    .filter(([, count]) => count !== undefined)
    .map(([key, count]) => `${key}: ${count}`)
    .join(', ');

const groupByFramework = <T extends { framework: TestFramework }>(
  items: readonly T[]
): Map<TestFramework, T[]> => {
  const groups = new Map<TestFramework, T[]>();
  for (const item of items) {
    groups.set(item.framework, [...(groups.get(item.framework) ?? []), item]);
  }
  return groups;
};

const elapsed = (startedAt: number): string =>
  `${((performance.now() - startedAt) / 1000).toFixed(1)}s`;

/**
 * Failures are rare, so everything starts from them: find files with failures, aggregate
 * per-test execution and build counts scoped to those files, check the thresholds branch by
 * branch, then decorate the highest ranked ones with metadata, per-branch and per-pipeline
 * stats and recent failure samples.
 */
const buildReport = async (
  es: ESClient,
  options: FlakyTestReportOptions,
  log: ToolingLog
): Promise<FlakyTestReport> => {
  if (!Number.isInteger(options.lookbackDays) || options.lookbackDays < 1) {
    throw new Error(`lookbackDays must be a positive integer, got ${options.lookbackDays}`);
  }
  if (options.classifications.length === 0) {
    throw new Error(
      `classifications must include at least one of: ${FLAKY_TEST_CLASSIFICATIONS.join(', ')}`
    );
  }

  const { frameworks } = options;
  const thresholds = { ...options.thresholds };
  if (thresholds.prLookbackDays !== undefined) {
    thresholds.prLookbackDays = Math.min(thresholds.prLookbackDays, options.lookbackDays);
  }
  const classifications = new Set<FlakyTestClassification>(options.classifications);
  const to = options.now ?? new Date();
  const from = new Date(to.getTime() - options.lookbackDays * 24 * 60 * 60 * 1000);
  const scope: FlakyTestQueryScope = {
    from,
    to,
    pipelines: options.pipelines,
    judgedTogether: options.judgedTogether,
    branches: options.branches,
  };

  const warnIfTruncated = (label: string, rowCount: number) => {
    if (rowCount >= ESQL_ROW_LIMIT) {
      log.warning(`${label} hit the ${ESQL_ROW_LIMIT} row limit; results may be incomplete`);
    }
  };

  let startedAt = performance.now();
  const failingFiles = await fetchFailingFiles(es, scope, frameworks);
  warnIfTruncated('Failing files query', failingFiles.length);
  log.info(`Found ${failingFiles.length} test files with failures in ${elapsed(startedAt)}`);

  const stats: TestStatsRow[] = [];
  for (const [framework, files] of groupByFramework(failingFiles)) {
    startedAt = performance.now();
    const rows = await fetchTestStats(
      es,
      scope,
      framework,
      files.map((file) => file.filePath)
    );
    warnIfTruncated(`Test stats query for ${framework}`, rows.length);
    log.info(
      `Aggregated ${rows.length} failing ${framework} tests across ${
        files.length
      } test files in ${elapsed(startedAt)}`
    );
    stats.push(...rows);
  }

  // The recent builds rule may ask for fewer failed builds than the thresholds over the window
  const recentRule = recentBuildsRule(thresholds);
  const countThresholds = recentRule
    ? {
        ...thresholds,
        minFailedBuilds: Math.min(thresholds.minFailedBuilds, recentRule.minRecentFailedBuilds),
      }
    : thresholds;

  // Totals are a cheap first cut: a branch never has more builds than the total
  const candidates = stats.filter((row) => {
    const classification = classifyTest(row);
    return mayQualify(row, countThresholds) && classifications.has(classification);
  });

  // The thresholds proper apply per branch, before ranking, so the caps are filled with tests
  // that are flaky on at least one branch rather than only in the diluted total
  const qualified: Array<{ row: TestStatsRow; flakiestBranch: FlakyTestFlakiestBranch }> = [];
  let branchCounts = new Map<string, BranchCountsRow[]>();
  let recentBuilds = new Map<string, RecentBuildsRow[]>();
  if (candidates.length > 0) {
    startedAt = performance.now();
    branchCounts = await fetchBranchCounts(es, scope, candidates, countThresholds);
    if (recentRule) {
      // Also for a branch above the thresholds: its breakages and infra failures may take it below
      const needRecentBuilds = candidates.filter(({ testId }) =>
        (branchCounts.get(testId) ?? []).some((counts) =>
          mayQualify(counts, { ...thresholds, minFailedBuilds: recentRule.minRecentFailedBuilds })
        )
      );
      recentBuilds = await fetchRecentBuilds(es, scope, needRecentBuilds, recentRule);
    }
    let belowThresholds = 0;
    let onRecentBuilds = 0;
    for (const row of candidates) {
      const flakiestBranch = flakiestQualifyingBranch(
        withRecentBuilds(branchCounts.get(row.testId) ?? [], recentBuilds.get(row.testId) ?? []),
        thresholds
      );
      if (!flakiestBranch) {
        belowThresholds += 1;
      } else {
        qualified.push({ row, flakiestBranch });
        onRecentBuilds += clearsWindowThresholds(flakiestBranch, thresholds) ? 0 : 1;
      }
    }
    const qualifiedByBranch = countByFlakiestBranch(qualified);
    log.info(
      `Checked ${candidates.length} tests branch by branch in ${elapsed(startedAt)}: ` +
        `${qualified.length} qualify (${formatCounts(qualifiedByBranch) || 'none'}), ` +
        (recentRule
          ? `${onRecentBuilds} of them only on ${onRecentBuilds === 1 ? 'its' : 'their'} newest ` +
            `builds (${recentRule.minRecentFailedBuilds} failed of the newest ` +
            `${recentRule.recentBuilds} on a branch), `
          : '') +
        `${belowThresholds} clear the thresholds on no single branch`
    );
  }

  let metadata = new Map<string, TestMetadataRow>();
  if (qualified.length > 0) {
    startedAt = performance.now();
    metadata = await fetchTestMetadata(es, scope, frameworks);
    warnIfTruncated('Test metadata query', metadata.size);
    log.info(`Fetched metadata for ${metadata.size} failing tests in ${elapsed(startedAt)}`);
  }

  // Checked before ranking, like the thresholds, so the caps are filled with flaky tests
  const flakyRows = qualified.map(({ row }) => row).filter((row) => classifyTest(row) === 'flaky');
  const leftOut = new Set<string>();
  const dropped: Record<DropCause, number> = { broken: 0, breakages: 0, infra: 0, fixed: 0 };
  const keptWithBreakages = new Map<string, Extract<FlakyTestCheck, { outcome: 'kept' }>>();
  // Per test checked for breakages, the days no retry rescued, by `scopeKey`
  const unrecoveredDays = new Map<string, Map<string, number[]>>();
  if (flakyRows.length > 0) {
    startedAt = performance.now();
    const [{ byTest, truncated }, infraBuilds] = await Promise.all([
      fetchSetupBuilds(es, scope, flakyRows),
      fetchInfraFailureBuilds(es, scope, flakyRows),
    ]);
    warnIfTruncated('Infra failure builds query', infraBuilds.size);
    const unchecked = new Set(truncated);
    for (const row of flakyRows) {
      if (!unchecked.has(row.testId)) {
        unrecoveredDays.set(row.testId, unrecoveredDaysByScope(byTest.get(row.testId) ?? []));
      }
    }
    if (truncated.length > 0) {
      log.warning(
        `Setup builds query hit the ${ESQL_ROW_LIMIT} row limit; ` +
          `kept ${truncated.length} tests without checking them for breakages or fixes`
      );
    }
    for (const row of flakyRows) {
      const check = checkFlakyTest(
        byTest.get(row.testId) ?? [],
        branchCounts.get(row.testId) ?? [],
        thresholds,
        scope.to,
        infraBuilds.get(row.testId),
        recentBuilds.get(row.testId)
      );
      const { filePath, title } = metadata.get(row.testId) ?? {};
      const name = `${filePath ?? row.testId} › ${title ?? '(unknown)'}`;
      if (check.outcome === 'dropped') {
        leftOut.add(row.testId);
        dropped[check.cause] += 1;
        log.info(`Dropped ${name} from the report: ${check.reason}`);
      } else if (check.outcome === 'kept') {
        keptWithBreakages.set(row.testId, check);
        const { breakageBuilds } = check;
        const infraFailures = check.infraFailures.length;
        const takenOff = [
          breakageBuilds > 0 && `the ${breakageBuilds} builds of its breakages off its counts`,
          infraFailures > 0 &&
            `${infraFailures} infra ${infraFailures === 1 ? 'failure' : 'failures'} ` +
              `off its failed builds`,
        ].filter(Boolean);
        log.info(
          `Kept ${name}, flaky even without its breakages and infra failures; ` +
            `took ${takenOff.join(' and ')}`
        );
      }
    }
    const unchanged = flakyRows.length - leftOut.size - keptWithBreakages.size;
    log.info(
      `Checked ${flakyRows.length} flaky tests for breakages (builds in a row failing every ` +
        `attempt, too many to be chance), infra failures (builds where every failure matches ` +
        `an infra failure rule) and fixes in ${elapsed(startedAt)}: ` +
        `dropped ${leftOut.size} from the report (${dropped.broken} broken right now, ` +
        `${dropped.breakages} flaky only because of their breakages, ` +
        `${dropped.infra} flaky only because of their infra failures, ` +
        `${dropped.fixed} fixed: no failures in enough builds since their last one); ` +
        `kept ${keptWithBreakages.size} that are flaky even without their breakages and infra ` +
        `failures, counted without them; ` +
        `${unchanged} unchanged`
    );
  }

  const flaky = new Map<string, AggregatedEntry>();
  const consistentlyFailing: AggregatedEntry[] = [];
  for (const { row, flakiestBranch } of qualified) {
    if (leftOut.has(row.testId)) continue;
    const kept = keptWithBreakages.get(row.testId);
    const entry = kept
      ? toEntry(
          {
            ...row,
            builds: row.builds - kept.breakageBuilds,
            failedBuilds: row.failedBuilds - kept.breakageBuilds - kept.infraFailures.length,
          },
          kept.flakiestBranch,
          metadata.get(row.testId)
        )
      : toEntry(row, flakiestBranch, metadata.get(row.testId));
    if (classifyTest(row) === 'flaky') {
      flaky.set(row.testId, entry);
    } else {
      consistentlyFailing.push(entry);
    }
  }

  const prScope = pullRequestScope(scope, thresholds.prLookbackDays);
  if (classifications.has('flaky') && thresholds.minFailedPRs) {
    const signal = timeoutSignal(5 * 60 * 1000);
    try {
      const tests = await fetchPullRequestTests(es, { ...prScope, signal }, frameworks, {
        window: { from, to, lookbackDays: options.lookbackDays },
        thresholds,
      });
      for (const { row, metadata: details, failures } of tests) {
        const entry = flaky.get(row.testId) ?? toEntry(row, undefined, details);
        flaky.set(row.testId, { ...entry, pullRequestFailures: failures });
      }
      log.info(
        `${tests.length} tests contributed to suites failing in at least ${thresholds.minFailedPRs} distinct PRs`
      );
    } catch (error) {
      // Keep branch reporting available if PR discovery fails.
      log.warning(`PR rule unavailable: ${error.message}`);
    } finally {
      signal.dispose();
    }
  }

  const cap = (entries: readonly AggregatedEntry[]) => entries.slice(0, thresholds.maxTests);
  const rankedFlaky = cap(rankTests([...flaky.values()]));
  const rankedConsistentlyFailing = cap(
    rankTests(consistentlyFailing.filter(({ testId }) => !flaky.has(testId)))
  );
  const admitted = [...rankedFlaky, ...rankedConsistentlyFailing];
  const branchTests = admitted.filter((entry) => entry.flakiestBranch);
  const prTests = rankedFlaky.filter((entry) => !entry.flakiestBranch);

  // The per-test lookups are independent, so they run concurrently and each logs its own time
  const timed = async <T>(label: string, lookup: Promise<T>): Promise<T> => {
    const lookupStartedAt = performance.now();
    const result = await lookup;
    log.info(`Fetched ${label} for ${admitted.length} tests in ${elapsed(lookupStartedAt)}`);
    return result;
  };

  let branchStats = new Map<string, FlakyTestBranchStats[]>();
  let targetStats = new Map<string, FlakyTestTargetStats[]>();
  let samples = new Map<string, FlakyTestSampleFailure[]>();
  let errors = new Map<string, FlakyTestError[]>();
  let pipelineStats = new Map<string, FlakyTestPipelineStats[]>();
  if (admitted.length > 0) {
    [branchStats, targetStats, samples, errors, pipelineStats] = await Promise.all([
      timed('per-branch stats', fetchBranchStats(es, scope, branchTests)),
      timed('per-target stats', fetchTargetStats(es, scope, branchTests)),
      timed(
        'failure samples',
        fetchSampleFailures(
          es,
          scope,
          branchTests.map((entry) => entry.testId),
          options.samplesPerTest
        )
      ),
      timed('distinct errors', fetchTestErrors(es, scope, admitted)),
      timed('per-pipeline stats', fetchFilePipelineStats(es, scope, admitted)),
    ]);
  }

  if (prTests.length > 0) {
    try {
      const [targets, failures] = await Promise.all([
        fetchTargetStats(es, { ...prScope, judgedTogether: [] }, prTests),
        fetchSampleFailures(
          es,
          prScope,
          prTests.map(({ testId }) => testId),
          options.samplesPerTest
        ),
      ]);
      for (const [id, rows] of targets) targetStats.set(id, rows);
      for (const [id, sample] of failures) samples.set(id, sample);
    } catch (error) {
      log.warning(`PR targets and samples unavailable: ${error.message}`);
    }
  }

  const judgedBranchStats = (testId: string): FlakyTestBranchStats[] => {
    const kept = keptWithBreakages.get(testId);
    const rows = withRecentBuilds(
      branchStatsWithoutInfraFailures(branchStats.get(testId) ?? [], kept?.infraFailures ?? []),
      kept?.recentBuilds ?? recentBuilds.get(testId) ?? []
    );
    const days = unrecoveredDays.get(testId);
    return days
      ? rows.map((row) => ({ ...row, unrecoveredDaysAgo: days.get(scopeKey(row)) ?? [] }))
      : rows;
  };

  const decorate = (entry: AggregatedEntry): FlakyTestEntry => ({
    ...entry,
    latestRun: latestRunAcrossBranches(branchStats.get(entry.testId)),
    byBranch: judgedBranchStats(entry.testId),
    byTarget: targetStats.get(entry.testId) ?? [],
    sampleFailures: samples.get(entry.testId) ?? [],
    errors: errors.get(entry.testId) ?? [],
  });

  // One file entry per (path, framework) over the tests of both lists, in ranking order
  const files = new Map<string, FlakyTestFileStats>();
  for (const { filePath, framework, testId } of admitted) {
    const key = fileStatsKey(framework, filePath);
    const file = files.get(key) ?? {
      filePath,
      framework,
      testIds: [],
      byPipeline: pipelineStats.get(key) ?? [],
    };
    file.testIds.push(testId);
    files.set(key, file);
  }

  const flakyByFramework: Partial<Record<TestFramework, number>> = {};
  for (const entry of rankedFlaky) {
    flakyByFramework[entry.framework] = (flakyByFramework[entry.framework] ?? 0) + 1;
  }

  return FlakyTestReportSchema.parse({
    schemaVersion: FLAKY_TEST_REPORT_SCHEMA_VERSION,
    generatedAt: new Date(),
    window: { lookbackDays: options.lookbackDays, from, to },
    scope: {
      pipelines: options.pipelines,
      ...(options.judgedTogether ? { judgedTogether: options.judgedTogether } : {}),
      branches: options.branches,
      frameworks,
      classifications: options.classifications,
    },
    thresholds,
    summary: {
      totalFlaky: rankedFlaky.length,
      totalConsistentlyFailing: rankedConsistentlyFailing.length,
      flakyByFramework,
      flakyByBranch: countByFlakiestBranch(rankedFlaky),
    },
    flaky: rankedFlaky.map(decorate),
    consistentlyFailing: rankedConsistentlyFailing.map(decorate),
    files: [...files.values()],
  });
};

/** Flaky test report backed by the Scout test events data stream, mirroring `ScoutTestConfigStats`. */
export class ScoutFlakyTests {
  constructor(public data: FlakyTestReport) {}

  writeToFile(outputPath: string): void {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(this.data, null, 2));
  }

  static fromFile(reportPath: string): ScoutFlakyTests {
    if (!fs.existsSync(reportPath)) {
      throw new Error(
        `Failed while trying to parse flaky tests file: path ${reportPath} does not exist`
      );
    }

    const report: { schemaVersion?: number } = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    // An older report would otherwise fail on whichever field changed shape
    if (report.schemaVersion !== FLAKY_TEST_REPORT_SCHEMA_VERSION) {
      throw new Error(
        `Flaky tests file ${reportPath} has schema version ${report.schemaVersion}, expected ` +
          `${FLAKY_TEST_REPORT_SCHEMA_VERSION}; regenerate it with \`node scripts/scout discover-flaky-tests\``
      );
    }

    return new ScoutFlakyTests(FlakyTestReportSchema.parse(report));
  }

  static async fromElasticsearch(
    es: ESClient,
    options: FlakyTestReportOptions,
    log: ToolingLog
  ): Promise<ScoutFlakyTests> {
    return new ScoutFlakyTests(await buildReport(es, options, log));
  }
}
