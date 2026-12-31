/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Client as ESClient } from '@elastic/elasticsearch';
import { SCOUT_TEST_EVENTS_INDEX_PATTERN } from '@kbn/scout-info';
import type { BuildOutcome, SetupBuilds } from './breakages';
import {
  INFRA_FAILURE_RULES,
  type InfraFailureRule,
  type InfraFailureRunner,
  type InfraFailureSource,
} from '../infra_failure_rules';
import { ESQL_ROW_LIMIT, inList, likeContaining, quoteEsqlString } from './esql';
import { buildExecutionModels } from './execution_model';
import { scopeKey, type JudgedScope } from './judged_scope';
import type {
  FlakyTestBranchStats,
  FlakyTestError,
  FlakyTestPipelineStats,
  FlakyTestReportThresholds,
  FlakyTestSampleFailure,
  FlakyTestTargetStats,
  TestFramework,
} from './schema';

export interface FlakyTestQueryScope {
  /** For the PR rule, compare builds by target branch and count distinct head refs. */
  byPullRequestTarget?: boolean;
  signal?: AbortSignal;
  from: Date;
  to: Date;
  pipelines: string[];
  /** Pipelines judged together, per branch, the others each on their own; absent: all together. */
  judgedTogether?: string[];
  /** Empty means no branch filter. */
  branches: string[];
}

export interface FailingFile {
  framework: TestFramework;
  filePath: string;
}

export interface TestStatsRow {
  testId: string;
  framework: TestFramework;
  runs: number;
  fails: number;
  retryFlakes: number;
  builds: number;
  failedBuilds: number;
  failedBranches: number;
  firstFailedAt: Date;
  lastFailedAt: Date;
}

export interface TestMetadataRow {
  testId: string;
  title?: string;
  /** Title of the enclosing describe blocks; absent when the framework reports none. */
  suiteTitle?: string;
  filePath?: string;
  configPath?: string;
  configCategory?: string;
  owners: string[];
  areas: string[];
}

/** What the Jest reporter writes as the suite title of a test outside any describe block. */
export const UNKNOWN_SUITE_TITLE = 'unknown';

const asArray = (value: string | string[] | null | undefined): string[] => {
  if (value === null || value === undefined) return [];
  return Array.isArray(value) ? value : [value];
};

/** Tests split by execution model, so each group can be queried the way its framework requires. */
export const groupByExecutionModel = (
  tests: ReadonlyArray<{ testId: string; framework: TestFramework }>
): Array<{ frameworks: readonly TestFramework[]; testIds: string[] }> =>
  buildExecutionModels([...new Set(tests.map((test) => test.framework))]).map((model) => ({
    frameworks: model.frameworks,
    testIds: tests
      .filter((test) => model.frameworks.includes(test.framework))
      .map((test) => test.testId),
  }));

const branchField = (scope: FlakyTestQueryScope): string =>
  scope.byPullRequestTarget ? 'buildkite.target_branch' : 'buildkite.branch';

const scopeClauses = (scope: FlakyTestQueryScope): string[] => {
  const clauses = [
    `@timestamp >= ${quoteEsqlString(scope.from.toISOString())}`,
    `@timestamp < ${quoteEsqlString(scope.to.toISOString())}`,
  ];
  if (scope.pipelines.length > 0) {
    clauses.push(`buildkite.pipeline.slug IN (${inList(scope.pipelines)})`);
  }
  if (scope.byPullRequestTarget) {
    clauses.push(
      'buildkite.branch IS NOT NULL',
      'buildkite.branch != ""',
      'buildkite.target_branch IS NOT NULL'
    );
  }
  if (scope.branches.length > 0) {
    const branch = branchField(scope);
    clauses.push(`${branch} IN (${inList(scope.branches)})`);
  }
  return clauses;
};

/** Whole days from `field` to the window's end: 0 is its last 24 hours. */
const daysAgo = (field: string, to: Date): string =>
  `DATE_DIFF("day", ${field}, TO_DATETIME(${quoteEsqlString(to.toISOString())}))`;

/**
 * What a test is judged by in the per-branch queries: the branch, and with `judgedTogether` set,
 * `judged_pipeline`, empty for a run of a pipeline judged together and the run's pipeline
 * otherwise. `eval` defines that column; both stay as they were when all are judged together.
 */
const judgedBy = (scope: FlakyTestQueryScope): { eval: string[]; by: string; branch: string } => {
  const branch = branchField(scope);
  const { judgedTogether } = scope;
  if (judgedTogether === undefined) {
    return { eval: [], by: branch, branch };
  }
  const judged =
    judgedTogether.length > 0
      ? `CASE(buildkite.pipeline.slug IN (${inList(judgedTogether)}), "", buildkite.pipeline.slug)`
      : 'buildkite.pipeline.slug';
  return { eval: [`judged_pipeline = ${judged}`], by: `${branch}, judged_pipeline`, branch };
};

/** The pipeline a row is judged in, from `judged_pipeline`; undefined for those judged together. */
const judgedPipeline = (value: string | null | undefined): string | undefined => value || undefined;

/**
 * Failure filter across all requested frameworks. Failures are a tiny fraction of events, so
 * queries using only this filter are cheap even without further scoping.
 */
const anyFailureFilter = (frameworks: readonly TestFramework[]): string =>
  `(${buildExecutionModels(frameworks)
    .map((model) => model.failureFilter)
    .join(' OR ')})`;

// Compare each failure to its own merge base before grouping retries into builds.
const FRESH_MERGE_BASE =
  'buildkite.merge_base_timestamp >= @timestamp - 24 hours AND buildkite.merge_base_timestamp <= @timestamp';

// Only fetch full histories for suites that can still qualify before exclusions.
export const buildPullRequestCandidatesQuery = (
  scope: FlakyTestQueryScope,
  frameworks: readonly TestFramework[],
  minimum: number,
  minimumFresh: number,
  since: Date
): string =>
  [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[...scopeClauses(scope), anyFailureFilter(frameworks), 'test.file.path IS NOT NULL', 'test.id IS NOT NULL'].join(' AND ')}`,
    'EVAL suite_name = TRIM(COALESCE(suite.title.keyword, ""))',
    `EVAL suite_name = CASE(suite_name == ${quoteEsqlString(UNKNOWN_SUITE_TITLE)}, "", suite_name)`,
    'STATS head_refs = VALUES(buildkite.branch),' +
      ` fresh_refs = VALUES(CASE(${FRESH_MERGE_BASE}, buildkite.branch, NULL)),` +
      ' test_ids = VALUES(test.id), last_failure = MAX(@timestamp) BY reporter.type, test.file.path, suite_name',
    `WHERE MV_COUNT(head_refs) >= ${minimum} AND MV_COUNT(fresh_refs) >= ${minimumFresh}` +
      ` AND last_failure >= ${quoteEsqlString(since.toISOString())}`,
    'KEEP reporter.type, test.file.path, suite_name, test_ids',
    'RENAME reporter.type AS framework, test.file.path AS file_path',
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');

/** Files with at least one failed execution in the window, per framework. */
export const buildFailingFilesQuery = (
  scope: FlakyTestQueryScope,
  frameworks: readonly TestFramework[]
): string =>
  [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[...scopeClauses(scope), anyFailureFilter(frameworks)].join(' AND ')}`,
    'STATS fails = COUNT(*) BY test.file.path, reporter.type',
    'RENAME test.file.path AS file_path, reporter.type AS framework',
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');

/**
 * Per-test execution and build counts for one framework, scoped to the given files. Scoping is
 * what keeps this affordable: an unscoped aggregation by `test.id` spans close to a million
 * groups and does not return in reasonable time.
 */
export const buildTestStatsQuery = (
  scope: FlakyTestQueryScope,
  framework: TestFramework,
  filePaths: readonly string[]
): string => {
  const [model] = buildExecutionModels([framework]);

  return [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[
      ...scopeClauses(scope),
      model.executionFilter,
      `test.file.path IN (${inList(filePaths)})`,
    ].join(' AND ')}`,
    `EVAL failed = ${model.failedExpression}, retry_flake = ${model.retryFlakeExpression}`,
    'STATS runs = COUNT(*),' +
      ' fails = SUM(failed),' +
      ' retry_flakes = SUM(retry_flake),' +
      ' builds = COUNT_DISTINCT(buildkite.build.id),' +
      ' failed_builds = COUNT_DISTINCT(CASE(failed == 1, buildkite.build.id, NULL)),' +
      ' failed_branches = COUNT_DISTINCT(CASE(failed == 1, buildkite.branch, NULL)),' +
      ' first_failed_at = MIN(CASE(failed == 1, @timestamp, NULL)),' +
      ' last_failed_at = MAX(CASE(failed == 1, @timestamp, NULL))' +
      ' BY test.id, reporter.type',
    'WHERE fails > 0',
    'RENAME test.id AS test_id, reporter.type AS framework',
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');
};

/**
 * Per-branch build counts and latest run for the given tests of one execution model. Counts only
 * consider executions, while the latest run is the newest run document of any status so that
 * skipped tests are reported as such. Only ever run for a few hundred tests, so the `test.id`
 * filter keeps it affordable; `LAST` is the expensive part, which is why Playwright attempts are
 * left out and only its per-run `test-outcome` documents are scanned.
 */
// Skipped Playwright runs may carry no status at all
const RUN_STATUS =
  'CASE(test.outcome == "flaky", "flaky", test.outcome == "skipped", "skipped", test.status)';

export const buildBranchStatsQuery = (
  scope: FlakyTestQueryScope,
  frameworks: readonly TestFramework[],
  testIds: readonly string[]
): string => {
  const [model] = buildExecutionModels(frameworks);
  const judged = judgedBy(scope);

  return [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[...scopeClauses(scope), model.runFilter, `test.id IN (${inList(testIds)})`].join(
      ' AND '
    )}`,
    `EVAL ${[
      `is_execution = CASE(${model.executionFilter}, 1, 0)`,
      `failed = CASE(is_execution == 1 AND ${model.failedExpression} == 1, 1, 0)`,
      `status = ${RUN_STATUS}`,
      `days_ago = ${daysAgo('@timestamp', scope.to)}`,
      ...judged.eval,
    ].join(', ')}`,
    'STATS builds = COUNT_DISTINCT(CASE(is_execution == 1, buildkite.build.id, NULL)),' +
      ' failed_builds = COUNT_DISTINCT(CASE(failed == 1, buildkite.build.id, NULL)),' +
      ' failed_days_ago = VALUES(CASE(failed == 1, days_ago, NULL)),' +
      ' ran_days_ago = VALUES(CASE(is_execution == 1, days_ago, NULL)),' +
      ' last_failed_at = MAX(CASE(failed == 1, @timestamp, NULL)),' +
      ' last_failed_build_url = LAST(buildkite.build.url, @timestamp) WHERE failed == 1,' +
      ' last_failed_job_id = LAST(buildkite.job_id, @timestamp) WHERE failed == 1,' +
      ' latest_execution_at = MAX(CASE(is_execution == 1, @timestamp, NULL)),' +
      ' latest_status = LAST(status, @timestamp),' +
      ' latest_at = MAX(@timestamp),' +
      ' latest_build_url = LAST(buildkite.build.url, @timestamp),' +
      ' latest_job_id = LAST(buildkite.job_id, @timestamp)' +
      ` BY test.id, ${judged.by}`,
    `RENAME test.id AS test_id, ${judged.branch} AS branch`,
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');
};

/**
 * A pipeline, run scope, config file and Scout target, as one string; a build runs a test once
 * per setup.
 */
const SETUP_EXPRESSION = `CONCAT(${[
  'buildkite.pipeline.slug',
  'test_run.scope',
  'test_run.config.file.path',
  'test_run.target.mode',
  'test_run.target.type',
]
  .map((field) => `COALESCE(${field}, "-")`)
  .join(', " ", ')})`;

/** Per test and branch, how many setups ran it and skipped it last. */
export const buildBranchSetupsQuery = (
  scope: FlakyTestQueryScope,
  frameworks: readonly TestFramework[],
  testIds: readonly string[]
): string => {
  const [model] = buildExecutionModels(frameworks);
  const judged = judgedBy(scope);

  return [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[...scopeClauses(scope), model.runFilter, `test.id IN (${inList(testIds)})`].join(
      ' AND '
    )}`,
    `EVAL ${[`status = ${RUN_STATUS}`, `setup = ${SETUP_EXPRESSION}`, ...judged.eval].join(', ')}`,
    // a setup names its pipeline, so grouping by the judged pipeline too splits no setup
    `STATS latest_status = LAST(status, @timestamp) BY test.id, ${judged.by}, setup`,
    'STATS setups = COUNT(*), skipped_setups = SUM(CASE(latest_status == "skipped", 1, 0))' +
      ` BY test.id, ${judged.by}`,
    `RENAME test.id AS test_id, ${judged.branch} AS branch`,
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');
};

/** The build count thresholds a branch has to clear before its failure rate matters. */
export type BranchCountThresholds = Pick<
  FlakyTestReportThresholds,
  'minBuilds' | 'minFailedBuilds'
>;

/**
 * Per-branch execution and build counts for the given tests of one execution model. This is
 * what the thresholds are checked against, branch by branch; it runs for every test that
 * clears the thresholds on its totals, before ranking. Branches below the build count thresholds
 * are dropped in the query: they cannot qualify a test, and leaving them out is what keeps the
 * result small when pull request pipelines, with a branch per PR, are in scope. Counts only, so
 * it stays cheap; the expensive latest-run lookup is left to `buildBranchStatsQuery`, which only
 * runs for the tests that make the report.
 */
export const buildBranchCountsQuery = (
  scope: FlakyTestQueryScope,
  frameworks: readonly TestFramework[],
  testIds: readonly string[],
  thresholds: BranchCountThresholds
): string => {
  const [model] = buildExecutionModels(frameworks);
  const judged = judgedBy(scope);

  return [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[
      ...scopeClauses(scope),
      model.executionFilter,
      `test.id IN (${inList(testIds)})`,
    ].join(' AND ')}`,
    `EVAL ${[`failed = ${model.failedExpression}`, ...judged.eval].join(', ')}`,
    'STATS builds = COUNT_DISTINCT(buildkite.build.id),' +
      ' failed_builds = COUNT_DISTINCT(CASE(failed == 1, buildkite.build.id, NULL))' +
      ` BY test.id, ${judged.by}`,
    `WHERE builds >= ${thresholds.minBuilds} AND failed_builds >= ${thresholds.minFailedBuilds}`,
    `RENAME test.id AS test_id, ${judged.branch} AS branch`,
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');
};

/**
 * Descriptive fields per failing test, read from failure documents only so the query stays
 * cheap regardless of how many passes there are.
 */
export const buildTestMetadataQuery = (
  scope: FlakyTestQueryScope,
  frameworks: readonly TestFramework[],
  testIds?: readonly string[]
): string =>
  [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[...scopeClauses(scope), anyFailureFilter(frameworks), ...(testIds ? [`test.id IN (${inList(testIds)})`] : [])].join(' AND ')}`,
    // The text field: not every index has the `.keyword` sub-field
    'STATS title = MAX(test.title),' +
      ' suite_title = MAX(suite.title.keyword),' +
      ' file_path = MAX(test.file.path),' +
      ' config_path = MAX(test_run.config.file.path),' +
      ' config_category = MAX(test_run.config.category),' +
      ' owners = VALUES(test.file.owner),' +
      ' areas = VALUES(test.file.area)' +
      ' BY test.id',
    'RENAME test.id AS test_id',
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');

export const runEsql = async <T extends object>(
  es: ESClient,
  query: string,
  signal?: AbortSignal
): Promise<T[]> => {
  const { records } = await es.helpers.esql({ query }, { signal }).toRecords<T>();
  return records;
};

export const fetchFailingFiles = async (
  es: ESClient,
  scope: FlakyTestQueryScope,
  frameworks: readonly TestFramework[]
): Promise<FailingFile[]> => {
  const records = await runEsql<{ file_path: string | null; framework: TestFramework }>(
    es,
    buildFailingFilesQuery(scope, frameworks)
  );

  return records
    .filter((record) => record.file_path !== null && frameworks.includes(record.framework))
    .map((record) => ({ framework: record.framework, filePath: record.file_path as string }));
};

export const fetchTestStats = async (
  es: ESClient,
  scope: FlakyTestQueryScope,
  framework: TestFramework,
  filePaths: readonly string[]
): Promise<TestStatsRow[]> => {
  if (filePaths.length === 0) {
    return [];
  }

  const records = await runEsql<{
    test_id: string;
    framework: TestFramework;
    runs: number;
    fails: number;
    retry_flakes: number;
    builds: number;
    failed_builds: number;
    failed_branches: number;
    first_failed_at: string;
    last_failed_at: string;
  }>(es, buildTestStatsQuery(scope, framework, filePaths), scope.signal);

  return records.map((record) => ({
    testId: record.test_id,
    framework: record.framework,
    runs: record.runs,
    fails: record.fails,
    retryFlakes: record.retry_flakes,
    builds: record.builds,
    failedBuilds: record.failed_builds,
    failedBranches: record.failed_branches,
    firstFailedAt: new Date(record.first_failed_at),
    lastFailedAt: new Date(record.last_failed_at),
  }));
};

export const fetchTestMetadata = async (
  es: ESClient,
  scope: FlakyTestQueryScope,
  frameworks: readonly TestFramework[],
  testIds?: readonly string[]
): Promise<Map<string, TestMetadataRow>> => {
  const records = await runEsql<{
    test_id: string;
    title: string | null;
    suite_title: string | null;
    file_path: string | null;
    config_path: string | null;
    config_category: string | null;
    owners: string | string[] | null;
    areas: string | string[] | null;
  }>(es, buildTestMetadataQuery(scope, frameworks, testIds), scope.signal);

  return new Map(
    records.map((record) => [
      record.test_id,
      {
        testId: record.test_id,
        title: record.title ?? undefined,
        suiteTitle:
          record.suite_title && record.suite_title !== UNKNOWN_SUITE_TITLE
            ? record.suite_title
            : undefined,
        filePath: record.file_path ?? undefined,
        configPath: record.config_path ?? undefined,
        configCategory: record.config_category ?? undefined,
        owners: asArray(record.owners),
        areas: asArray(record.areas),
      },
    ])
  );
};

/** `VALUES` gives a single value as itself and none as null. */
const sortedDays = (value: number | number[] | null | undefined): number[] | undefined =>
  value === null || value === undefined
    ? undefined
    : (Array.isArray(value) ? [...value] : [value]).sort((a, b) => a - b);

/**
 * Per-branch build counts, latest run and whether every setup skipped it, for the given tests,
 * most failed builds first. Tests are grouped by execution model so that each one is counted the
 * way its framework requires.
 */
export const fetchBranchStats = async (
  es: ESClient,
  scope: FlakyTestQueryScope,
  tests: ReadonlyArray<{ testId: string; framework: TestFramework }>
): Promise<Map<string, FlakyTestBranchStats[]>> => {
  const results = await Promise.all(
    groupByExecutionModel(tests).map(({ frameworks, testIds }) =>
      runEsql<{
        test_id: string;
        branch: string | null;
        judged_pipeline?: string | null;
        builds: number;
        failed_builds: number;
        failed_days_ago?: number | number[] | null;
        ran_days_ago?: number | number[] | null;
        last_failed_at: string | null;
        last_failed_build_url: string | null;
        last_failed_job_id: string | null;
        latest_execution_at: string | null;
        latest_status: string | null;
        latest_at: string | null;
        latest_build_url: string | null;
        latest_job_id: string | null;
      }>(es, buildBranchStatsQuery(scope, frameworks, testIds), scope.signal)
    )
  );

  // Setup: pipeline + config + Scout target. Only tests whose latest run is a skip are checked
  const candidates = new Set(
    results
      .flat()
      .filter((record) => record.branch !== null && record.latest_status === 'skipped')
      .map((record) => record.test_id)
  );
  const setupResults = await Promise.all(
    groupByExecutionModel(tests.filter(({ testId }) => candidates.has(testId))).map(
      ({ frameworks, testIds }) =>
        runEsql<{
          test_id: string;
          branch: string | null;
          judged_pipeline?: string | null;
          setups: number;
          skipped_setups: number;
        }>(es, buildBranchSetupsQuery(scope, frameworks, testIds), scope.signal)
    )
  );

  const branchKey = (testId: string, scoped: JudgedScope): string =>
    `${testId}\n${scopeKey(scoped)}`;
  const skipped = new Map<string, boolean>();
  for (const record of setupResults.flat()) {
    if (record.branch !== null) {
      skipped.set(
        branchKey(record.test_id, {
          branch: record.branch,
          pipeline: judgedPipeline(record.judged_pipeline),
        }),
        record.setups > 0 && record.skipped_setups === record.setups
      );
    }
  }

  const byTest = new Map<string, FlakyTestBranchStats[]>();
  for (const record of results.flat()) {
    if (record.branch === null) continue;
    const scoped = { branch: record.branch, pipeline: judgedPipeline(record.judged_pipeline) };
    const stats = byTest.get(record.test_id) ?? [];
    stats.push({
      branch: record.branch,
      ...(scoped.pipeline ? { pipeline: scoped.pipeline } : {}),
      builds: record.builds,
      failedBuilds: record.failed_builds,
      buildFailRate: record.builds > 0 ? record.failed_builds / record.builds : 0,
      lastFailedAt: record.last_failed_at ? new Date(record.last_failed_at) : undefined,
      lastFailedBuildUrl: record.last_failed_build_url || undefined,
      lastFailedJobId: record.last_failed_job_id || undefined,
      latestExecutionAt: record.latest_execution_at
        ? new Date(record.latest_execution_at)
        : undefined,
      latestRun:
        record.latest_status && record.latest_at
          ? {
              status: record.latest_status,
              timestamp: new Date(record.latest_at),
              buildUrl: record.latest_build_url || undefined,
              jobId: record.latest_job_id || undefined,
            }
          : undefined,
      skipped:
        record.latest_status === 'skipped' &&
        skipped.get(branchKey(record.test_id, scoped)) === true,
      failedDaysAgo: sortedDays(record.failed_days_ago),
      ranDaysAgo: sortedDays(record.ran_days_ago),
    });
    byTest.set(record.test_id, stats);
  }
  for (const stats of byTest.values()) {
    stats.sort((a, b) => b.failedBuilds - a.failedBuilds || b.builds - a.builds);
  }
  return byTest;
};

/** Build counts of one test on one branch, or one branch of a pipeline judged on its own. */
export interface BranchCountsRow extends JudgedScope {
  builds: number;
  failedBuilds: number;
}

/**
 * Per-branch build counts of the branches clearing the count thresholds, keyed by test id, most
 * failed builds first. A test whose rows were cut off by the row limit would pass for one that
 * qualifies on no branch, so unlike the lookups that only add detail this one fails rather than
 * return a truncated result.
 */
export const fetchBranchCounts = async (
  es: ESClient,
  scope: FlakyTestQueryScope,
  tests: ReadonlyArray<{ testId: string; framework: TestFramework }>,
  thresholds: BranchCountThresholds
): Promise<Map<string, BranchCountsRow[]>> => {
  if (tests.length === 0) {
    return new Map();
  }

  const results = await Promise.all(
    groupByExecutionModel(tests).map(({ frameworks, testIds }) =>
      runEsql<{
        test_id: string;
        branch: string | null;
        judged_pipeline?: string | null;
        builds: number;
        failed_builds: number;
      }>(es, buildBranchCountsQuery(scope, frameworks, testIds, thresholds))
    )
  );
  if (results.some((records) => records.length >= ESQL_ROW_LIMIT)) {
    throw new Error(
      `Per-branch counts query hit the ${ESQL_ROW_LIMIT} row limit; narrow the scope with --branches`
    );
  }

  const byTest = new Map<string, BranchCountsRow[]>();
  for (const record of results.flat()) {
    if (record.branch === null) continue;
    const rows = byTest.get(record.test_id) ?? [];
    const pipeline = judgedPipeline(record.judged_pipeline);
    rows.push({
      branch: record.branch,
      ...(pipeline ? { pipeline } : {}),
      builds: record.builds,
      failedBuilds: record.failed_builds,
    });
    byTest.set(record.test_id, rows);
  }
  for (const rows of byTest.values()) {
    rows.sort((a, b) => b.failedBuilds - a.failedBuilds || b.builds - a.builds);
  }
  return byTest;
};

/** The recent builds rule: failed builds needed among the newest builds of a branch. */
export type RecentBuildsThresholds = Required<
  Pick<FlakyTestReportThresholds, 'recentBuilds' | 'minRecentFailedBuilds'>
>;

/**
 * Per branch, the newest `recentBuilds` builds of the given tests of one execution model and the
 * ones among them that failed, for the branches with at least `minRecentFailedBuilds` of those.
 */
export const buildRecentBuildsQuery = (
  scope: FlakyTestQueryScope,
  frameworks: readonly TestFramework[],
  testIds: readonly string[],
  { recentBuilds, minRecentFailedBuilds }: RecentBuildsThresholds
): string => {
  const [model] = buildExecutionModels(frameworks);
  const judged = judgedBy(scope);

  return [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[
      ...scopeClauses(scope),
      model.executionFilter,
      `test.id IN (${inList(testIds)})`,
    ].join(' AND ')}`,
    `EVAL ${[`failed = ${model.failedExpression}`, ...judged.eval].join(', ')}`,
    'STATS failed = MAX(failed), ran_at = MIN(@timestamp)' +
      ` BY test.id, ${judged.by}, buildkite.build.id`,
    `INLINE STATS newest = TOP(ran_at, ${recentBuilds}, "desc") BY test.id, ${judged.by}`,
    'WHERE ran_at >= MV_MIN(newest)',
    'STATS builds = COUNT(*), failed_builds = SUM(failed),' +
      ' failed_build_ids = VALUES(CASE(failed == 1, buildkite.build.id, NULL))' +
      ` BY test.id, ${judged.by}`,
    `WHERE failed_builds >= ${minRecentFailedBuilds}`,
    `RENAME test.id AS test_id, ${judged.branch} AS branch`,
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');
};

/** The newest builds of one test on one branch, or one branch of a pipeline judged on its own. */
export interface RecentBuildsRow extends JudgedScope {
  builds: number;
  /** The builds among them the test failed in. */
  failedBuildIds: string[];
}

/**
 * The newest builds of the given tests on the branches clearing the recent builds rule, keyed by
 * test id. Fails on the row limit, like `fetchBranchCounts`.
 */
export const fetchRecentBuilds = async (
  es: ESClient,
  scope: FlakyTestQueryScope,
  tests: ReadonlyArray<{ testId: string; framework: TestFramework }>,
  thresholds: RecentBuildsThresholds
): Promise<Map<string, RecentBuildsRow[]>> => {
  if (tests.length === 0) {
    return new Map();
  }

  const results = await Promise.all(
    groupByExecutionModel(tests).map(({ frameworks, testIds }) =>
      runEsql<{
        test_id: string;
        branch: string | null;
        judged_pipeline?: string | null;
        builds: number;
        failed_build_ids: string | string[] | null;
      }>(es, buildRecentBuildsQuery(scope, frameworks, testIds, thresholds))
    )
  );
  if (results.some((records) => records.length >= ESQL_ROW_LIMIT)) {
    throw new Error(
      `Recent builds query hit the ${ESQL_ROW_LIMIT} row limit; narrow the scope with --branches`
    );
  }

  const byTest = new Map<string, RecentBuildsRow[]>();
  for (const record of results.flat()) {
    if (record.branch === null) continue;
    const pipeline = judgedPipeline(record.judged_pipeline);
    byTest.set(record.test_id, [
      ...(byTest.get(record.test_id) ?? []),
      {
        branch: record.branch,
        ...(pipeline ? { pipeline } : {}),
        builds: record.builds,
        failedBuildIds: asArray(record.failed_build_ids),
      },
    ]);
  }
  return byTest;
};

/**
 * One row per build of the given tests of one execution model, per branch and setup (pipeline,
 * scope, config file and Scout target): whether the test failed and passed in the build, on a
 * retry included, which tell its outcome. Over the same executions as the per-branch counts. Only setups where the test failed at least once: the others have no
 * breakage, and they are most of the rows.
 */
export const buildSetupBuildsQuery = (
  scope: FlakyTestQueryScope,
  frameworks: readonly TestFramework[],
  testIds: readonly string[]
): string => {
  const [model] = buildExecutionModels(frameworks);
  const judged = judgedBy(scope);

  return [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[
      ...scopeClauses(scope),
      model.executionFilter,
      `test.id IN (${inList(testIds)})`,
    ].join(' AND ')}`,
    `EVAL ${[
      `failed = ${model.failedExpression}`,
      `passed = ${model.passedExpression}`,
      `setup = ${SETUP_EXPRESSION}`,
      `days_ago = ${daysAgo('@timestamp', scope.to)}`,
      ...judged.eval,
    ].join(', ')}`,
    'STATS failed = MAX(failed), passed = MAX(passed), ran_at = MIN(@timestamp),' +
      (scope.byPullRequestTarget
        ? ` fresh_failure = MAX(CASE(failed == 1 AND ${FRESH_MERGE_BASE}, 1, 0)),`
        : '') +
      ' failed_at = MAX(CASE(failed == 1, @timestamp, NULL)),' +
      ' failed_days_ago = VALUES(CASE(failed == 1, days_ago, NULL))' +
      ` BY test.id, ${judged.by}, setup, buildkite.build.id, buildkite.build.number` +
      (scope.byPullRequestTarget ? ', buildkite.branch' : ''),
    `INLINE STATS setup_failed = MAX(failed) BY test.id, ${judged.branch}, setup`,
    'WHERE setup_failed == 1',
    'DROP setup_failed',
    'RENAME test.id AS test_id,' +
      ` ${judged.branch} AS branch,` +
      (scope.byPullRequestTarget ? ' buildkite.branch AS head_ref,' : '') +
      ' buildkite.build.id AS build_id,' +
      ' buildkite.build.number AS build_number',
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');
};

/**
 * A flaky test runs in up to about 1,200 builds over a week, counted across the setups where it
 * failed, on the busiest pipelines, so this many tests per query stays under the row limit.
 */
const TESTS_PER_SETUP_BUILDS_QUERY = 4;

const chunk = <T>(values: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(values.length / size) }, (_, index) =>
    values.slice(index * size, (index + 1) * size)
  );

/** A build's outcome, from whether the test failed and passed in it, on a retry included. */
const buildOutcome = ({ failed, passed }: { failed: number; passed: number }): BuildOutcome => {
  if (failed === 1) {
    return passed === 1 ? 'recovered' : 'failed';
  }
  return 'passed';
};

export interface SetupBuildsResult {
  /** Per test, its builds in each branch and setup where it failed, oldest first. */
  byTest: Map<string, SetupBuilds[]>;
  /** Tests whose query hit the row limit; their builds are left out, as they would have gaps. */
  truncated: string[];
}

/**
 * Reads every build of the given tests in each branch and setup where they failed, in batches per
 * execution model.
 */
export const fetchSetupBuilds = async (
  es: ESClient,
  scope: FlakyTestQueryScope,
  tests: ReadonlyArray<{ testId: string; framework: TestFramework }>
): Promise<SetupBuildsResult> => {
  const batchSize = scope.byPullRequestTarget ? 1 : TESTS_PER_SETUP_BUILDS_QUERY;
  const results = await Promise.all(
    groupByExecutionModel(tests).flatMap(({ frameworks, testIds }) =>
      chunk(testIds, batchSize).map(async (batch) => ({
        batch,
        records: await runEsql<{
          test_id: string;
          branch: string | null;
          judged_pipeline?: string | null;
          setup: string;
          build_id: string | null;
          build_number: number | null;
          failed: number;
          passed: number;
          ran_at: string;
          head_ref?: string;
          fresh_failure?: number;
          failed_at: string | null;
          failed_days_ago?: number | number[] | null;
        }>(es, buildSetupBuildsQuery(scope, frameworks, batch), scope.signal),
      }))
    )
  );

  const byTest = new Map<string, SetupBuilds[]>();
  const truncated: string[] = [];
  const bySetup = new Map<string, SetupBuilds>();
  for (const { batch, records } of results) {
    if (records.length >= ESQL_ROW_LIMIT) {
      truncated.push(...batch);
      continue;
    }
    for (const record of records) {
      if (record.branch === null || record.build_id === null || record.build_number === null) {
        continue;
      }
      const key = [record.test_id, record.branch, record.setup].join('\n');
      let setupBuilds = bySetup.get(key);
      if (!setupBuilds) {
        const pipeline = judgedPipeline(record.judged_pipeline);
        setupBuilds = {
          branch: record.branch,
          ...(pipeline ? { pipeline } : {}),
          setup: record.setup,
          builds: [],
        };
        bySetup.set(key, setupBuilds);
        byTest.set(record.test_id, [...(byTest.get(record.test_id) ?? []), setupBuilds]);
      }
      setupBuilds.builds.push({
        buildId: record.build_id,
        buildNumber: record.build_number,
        ...(record.head_ref
          ? { headRef: record.head_ref, freshFailure: record.fresh_failure === 1 }
          : {}),
        outcome: buildOutcome(record),
        ranAt: new Date(record.ran_at),
        failedAt: record.failed_at === null ? undefined : new Date(record.failed_at),
        failedDaysAgo: sortedDays(record.failed_days_ago),
      });
    }
  }
  for (const { builds } of bySetup.values()) {
    builds.sort((a, b) => a.buildNumber - b.buildNumber);
  }
  return { byTest, truncated };
};

/** The framework each runner of the infra failure rules reports its test events as. */
const INFRA_RULE_FRAMEWORKS: Readonly<Record<InfraFailureRunner, TestFramework>> = {
  scout: 'playwright',
  ftr: 'ftr',
};

/**
 * Where a failed attempt carries what the infra failure rules read. The error is in the stack
 * trace or, without one, in the message, so both are read. The console errors are mapped as
 * `keyword` in some indices and `text` in others, so they are cast, and joined as an attempt can
 * record several.
 */
const INFRA_RULE_SOURCES: Readonly<Record<InfraFailureSource, readonly string[]>> = {
  error: ['event.error.stack_trace', 'event.error.message'],
  consoleErrors: ['MV_CONCAT(test.console_errors::keyword, "\\n")'],
};

/** ES|QL for whether a failed attempt matches the rule, on the runs it applies to. */
const infraRuleCondition = ({ appliesTo, sources, substrings }: InfraFailureRule): string => {
  const runs = (Object.keys(appliesTo) as InfraFailureRunner[]).map((runner) => {
    const framework = `reporter.type == ${quoteEsqlString(INFRA_RULE_FRAMEWORKS[runner])}`;
    return appliesTo[runner] === 'cloud'
      ? `(${framework} AND test_run.target.type == "cloud")`
      : framework;
  });
  const matches = sources
    .flatMap((source) => INFRA_RULE_SOURCES[source])
    .flatMap((field) =>
      substrings.map((substring) => `${field} LIKE ${likeContaining(substring)}`)
    );
  return `((${runs.join(' OR ')}) AND (${matches.join(' OR ')}))`;
};

/**
 * Per test, the builds where every failed attempt matches an infra failure rule
 * (`INFRA_FAILURE_RULES`): the test failed there on infrastructure only. Failures are attempt-level
 * `test-end` documents, for every framework (Playwright's per-run outcome documents carry no
 * error). A build with one failure matching no rule is left out: that failure still counts.
 */
export const buildInfraFailureBuildsQuery = (
  scope: FlakyTestQueryScope,
  testIds: readonly string[]
): string =>
  [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[
      ...scopeClauses(scope),
      'event.action == "test-end"',
      `reporter.type IN (${inList(Object.values(INFRA_RULE_FRAMEWORKS))})`,
      'test.status IN ("failed", "timedOut")',
      `test.id IN (${inList(testIds)})`,
    ].join(' AND ')}`,
    `EVAL infra = CASE(${INFRA_FAILURE_RULES.map(infraRuleCondition).join(' OR ')}, 1, 0)`,
    'STATS failures = COUNT(*), infra_failures = SUM(infra) BY test.id, buildkite.build.id',
    'WHERE infra_failures == failures',
    'STATS build_ids = VALUES(buildkite.build.id) BY test.id',
    'RENAME test.id AS test_id',
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');

/** The ids of the builds each test failed in on infrastructure only, keyed by test id. */
export const fetchInfraFailureBuilds = async (
  es: ESClient,
  scope: FlakyTestQueryScope,
  tests: ReadonlyArray<{ testId: string; framework: TestFramework }>
): Promise<Map<string, Set<string>>> => {
  const frameworks = Object.values(INFRA_RULE_FRAMEWORKS);
  const testIds = tests
    .filter(({ framework }) => frameworks.includes(framework))
    .map(({ testId }) => testId);
  if (testIds.length === 0) {
    return new Map();
  }

  const records = await runEsql<{ test_id: string; build_ids: string | string[] | null }>(
    es,
    buildInfraFailureBuildsQuery(scope, testIds),
    scope.signal
  );
  return new Map(records.map((record) => [record.test_id, new Set(asArray(record.build_ids))]));
};

/** What the reporters record when a run has no Scout target; a missing field is grouped with it. */
const UNKNOWN_TARGET = 'unknown';

/** What the reporters record when a build declared no run scope. */
const UNDECLARED_SCOPE = 'unknown';

/**
 * Per-target build counts for the given tests of one execution model, any branch in scope. The
 * target is the Scout deployment the test ran against (`stateful-classic`, `serverless-search`,
 * ...) and where it ran (`local` or `cloud`); frameworks without a Scout target record the mode
 * `unknown`, and a document missing the fields is grouped with them. A pipeline judged on its own
 * has its own rows, as one running locally in another environment (FIPS mode) shares the targets
 * of those judged together. Over the same executions as the per-branch counts, plus the last failed
 * build.
 */
export const buildTargetStatsQuery = (
  scope: FlakyTestQueryScope,
  frameworks: readonly TestFramework[],
  testIds: readonly string[]
): string => {
  const [model] = buildExecutionModels(frameworks);
  const judged = judgedBy(scope);
  const byPipeline = scope.judgedTogether !== undefined;

  return [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[
      ...scopeClauses(scope),
      model.executionFilter,
      `test.id IN (${inList(testIds)})`,
    ].join(' AND ')}`,
    `EVAL ${[
      `failed = ${model.failedExpression}`,
      `target_mode = COALESCE(test_run.target.mode, "${UNKNOWN_TARGET}")`,
      `target_type = COALESCE(test_run.target.type, "${UNKNOWN_TARGET}")`,
      ...judged.eval,
      // one row per run scope of a pipeline judged on its own (an Elasticsearch version each)
      ...(byPipeline
        ? [
            'judged_scope = CASE(judged_pipeline == "", "",' +
              ` COALESCE(test_run.scope, "${UNDECLARED_SCOPE}"))`,
          ]
        : []),
    ].join(', ')}`,
    'STATS builds = COUNT_DISTINCT(buildkite.build.id),' +
      ' failed_builds = COUNT_DISTINCT(CASE(failed == 1, buildkite.build.id, NULL)),' +
      ' last_failed_at = MAX(CASE(failed == 1, @timestamp, NULL)),' +
      ' last_failed_build_url = LAST(buildkite.build.url, @timestamp) WHERE failed == 1,' +
      ' last_failed_job_id = LAST(buildkite.job_id, @timestamp) WHERE failed == 1' +
      ` BY test.id, target_mode, target_type${byPipeline ? ', judged_pipeline, judged_scope' : ''}`,
    'RENAME test.id AS test_id',
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');
};

/** Per-target build counts keyed by test id, most failed builds first. */
export const fetchTargetStats = async (
  es: ESClient,
  scope: FlakyTestQueryScope,
  tests: ReadonlyArray<{ testId: string; framework: TestFramework }>
): Promise<Map<string, FlakyTestTargetStats[]>> => {
  if (tests.length === 0) {
    return new Map();
  }

  const results = await Promise.all(
    groupByExecutionModel(tests).map(({ frameworks, testIds }) =>
      runEsql<{
        test_id: string;
        target_mode: string;
        target_type: string;
        judged_pipeline?: string | null;
        judged_scope?: string | null;
        builds: number;
        failed_builds: number;
        last_failed_at: string | null;
        last_failed_build_url: string | null;
        last_failed_job_id: string | null;
      }>(es, buildTargetStatsQuery(scope, frameworks, testIds))
    )
  );

  const byTest = new Map<string, FlakyTestTargetStats[]>();
  for (const record of results.flat()) {
    const stats = byTest.get(record.test_id) ?? [];
    const pipeline = judgedPipeline(record.judged_pipeline);
    stats.push({
      mode: record.target_mode,
      type: record.target_type,
      ...(pipeline ? { pipeline } : {}),
      ...(pipeline && record.judged_scope && record.judged_scope !== UNDECLARED_SCOPE
        ? { scope: record.judged_scope }
        : {}),
      builds: record.builds,
      failedBuilds: record.failed_builds,
      buildFailRate: record.builds > 0 ? record.failed_builds / record.builds : 0,
      lastFailedAt: record.last_failed_at ? new Date(record.last_failed_at) : undefined,
      lastFailedBuildUrl: record.last_failed_build_url || undefined,
      lastFailedJobId: record.last_failed_job_id || undefined,
    });
    byTest.set(record.test_id, stats);
  }
  for (const stats of byTest.values()) {
    stats.sort((a, b) => b.failedBuilds - a.failedBuilds || b.builds - a.builds);
  }
  return byTest;
};

/** Lines of the message that tell errors apart; Playwright names the locator on the second. */
const ERROR_HEAD_LINES = 3;
const ERROR_HEAD_CHARACTERS = 300;
/** The representative message is bounded; the longest seen so far was 24k characters. */
export const ERROR_MESSAGE_CHARACTERS = 12_000;

const UUID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** Stops at a space or a line break, so a URL ending one line cannot swallow the next. */
const URL_PATTERN = 'https?://[^ \\n]+';

/**
 * ES|QL for the normalised head of `event.error.message`: its first lines, with UUIDs, URLs and
 * numbers replaced by placeholders so that messages differing only in an id or a count group
 * together.
 */
export const errorHeadExpression = (): string => {
  const lines = Array.from({ length: ERROR_HEAD_LINES }, (_, index) =>
    index === 0 ? 'MV_FIRST(lines)' : `COALESCE(MV_SLICE(lines, ${index}, ${index}), "")`
  ).join(', "\\n", ');
  return (
    `REPLACE(REPLACE(REPLACE(LEFT(CONCAT(${lines}), ${ERROR_HEAD_CHARACTERS}),` +
    ` "${UUID_PATTERN}", "ID"), "${URL_PATTERN}", "URL"), "[0-9]+", "N")`
  );
};

interface QualifyingRuns {
  testId: string;
  setup: string;
  buildIds: readonly string[];
}

/**
 * The distinct errors of the given tests, per pipeline, across every pipeline and branch in the
 * window. Failures are attempt-level `test-end` documents with a message, for every framework
 * (Playwright attempts carry the error, its per-run outcome documents do not), counted as distinct
 * builds so that a retry that failed again counts once. Grouped by pipeline in the query and
 * folded per error afterwards; a build belongs to one pipeline, so the distinct build counts add
 * up. The build ids let a consumer count the builds of an error shared by several tests. The
 * representative message is the newest failure's, cut to a bounded length as text cannot be
 * aggregated whole.
 */
export const buildTestErrorsQuery = (
  window: Pick<FlakyTestQueryScope, 'from' | 'to'>,
  frameworks: readonly TestFramework[],
  testIds: readonly string[],
  qualifyingRuns?: readonly QualifyingRuns[]
): string =>
  [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[
      ...scopeClauses({ ...window, pipelines: [], branches: [] }),
      'event.action == "test-end"',
      `reporter.type IN (${inList(frameworks)})`,
      'test.status IN ("failed", "timedOut")',
      'event.error.message IS NOT NULL',
      'TRIM(event.error.message) != ""',
      `test.id IN (${inList(testIds)})`,
    ].join(' AND ')}`,
    ...(qualifyingRuns
      ? [
          `EVAL setup = ${SETUP_EXPRESSION}`,
          `WHERE ${qualifyingRuns
            .map(
              ({ testId, setup, buildIds }) =>
                `(test.id == ${quoteEsqlString(testId)} AND setup == ${quoteEsqlString(setup)} AND buildkite.build.id IN (${inList(buildIds)}))`
            )
            .join(' OR ')}`,
        ]
      : []),
    'EVAL lines = SPLIT(event.error.message, "\\n"),' +
      ` head = ${errorHeadExpression()},` +
      ` message = LEFT(event.error.message, ${ERROR_MESSAGE_CHARACTERS})`,
    'STATS builds = COUNT_DISTINCT(buildkite.build.id),' +
      ' build_ids = VALUES(buildkite.build.id),' +
      ' branches = VALUES(buildkite.branch),' +
      ' targets = VALUES(test_run.target.mode),' +
      ' first_failed_at = MIN(@timestamp),' +
      ' last_failed_at = MAX(@timestamp),' +
      ' last_failed_build_url = LAST(buildkite.build.url, @timestamp),' +
      ' last_failed_job_id = LAST(buildkite.job_id, @timestamp),' +
      ' message = LAST(message, @timestamp)' +
      ' BY test.id, head, buildkite.pipeline.slug',
    'RENAME test.id AS test_id, buildkite.pipeline.slug AS pipeline',
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');

interface TestErrorRow extends Record<string, unknown> {
  test_id: string;
  head: string | null;
  pipeline: string | null;
  builds: number;
  build_ids: string | string[] | null;
  branches: string | string[] | null;
  targets: string | string[] | null;
  first_failed_at: string;
  last_failed_at: string;
  last_failed_build_url: string | null;
  last_failed_job_id: string | null;
  message: string | null;
}

/** The per-pipeline rows of one error folded into one entry. */
const foldErrorRows = (key: string, rows: readonly TestErrorRow[]): FlakyTestError => {
  const newest = [...rows].sort((a, b) => b.last_failed_at.localeCompare(a.last_failed_at))[0];
  const byPipeline = rows
    .flatMap((row) =>
      row.pipeline
        ? [
            {
              pipeline: row.pipeline,
              buildsCount: row.builds,
              buildIds: [...asArray(row.build_ids)].sort(),
              lastFailedAt: new Date(row.last_failed_at),
              ...(row.last_failed_build_url
                ? { lastFailedBuildUrl: row.last_failed_build_url }
                : {}),
              ...(row.last_failed_job_id ? { lastFailedJobId: row.last_failed_job_id } : {}),
            },
          ]
        : []
    )
    .sort((a, b) => b.buildsCount - a.buildsCount || a.pipeline.localeCompare(b.pipeline));
  return {
    key,
    message: newest.message ?? '',
    buildsCount: rows.reduce((sum, row) => sum + row.builds, 0),
    byPipeline,
    branches: [...new Set(rows.flatMap((row) => asArray(row.branches)))].sort(),
    targets: [...new Set(rows.flatMap((row) => asArray(row.targets)))].sort(),
    firstFailedAt: new Date(
      rows.map((row) => row.first_failed_at).sort((a, b) => a.localeCompare(b))[0]
    ),
    lastFailedAt: new Date(newest.last_failed_at),
    lastFailedBuildUrl: newest.last_failed_build_url || undefined,
    lastFailedJobId: newest.last_failed_job_id || undefined,
  };
};

/** Distinct errors keyed by test id, most builds first. */
export const fetchTestErrors = async (
  es: ESClient,
  window: Pick<FlakyTestQueryScope, 'from' | 'to' | 'signal'>,
  tests: ReadonlyArray<{ testId: string; framework: TestFramework }>,
  qualifyingRuns?: readonly QualifyingRuns[]
): Promise<Map<string, FlakyTestError[]>> => {
  if (tests.length === 0) {
    return new Map();
  }
  const frameworks = [...new Set(tests.map((test) => test.framework))];
  const records = await runEsql<TestErrorRow>(
    es,
    buildTestErrorsQuery(
      window,
      frameworks,
      tests.map((test) => test.testId),
      qualifyingRuns
    ),
    window.signal
  );
  // A cut-off result would pass for complete failure totals, so this fails rather than publish it
  if (records.length >= ESQL_ROW_LIMIT) {
    throw new Error(
      `Distinct errors query hit the ${ESQL_ROW_LIMIT} row limit; narrow the scope with --lookbackDays`
    );
  }

  const rowsByTestAndKey = new Map<string, Map<string, TestErrorRow[]>>();
  for (const record of records) {
    if (record.head === null) continue;
    const byKey = rowsByTestAndKey.get(record.test_id) ?? new Map<string, TestErrorRow[]>();
    byKey.set(record.head, [...(byKey.get(record.head) ?? []), record]);
    rowsByTestAndKey.set(record.test_id, byKey);
  }

  const byTest = new Map<string, FlakyTestError[]>();
  for (const [testId, byKey] of rowsByTestAndKey) {
    byTest.set(
      testId,
      [...byKey.entries()]
        .map(([key, rows]) => foldErrorRows(key, rows))
        .sort((a, b) => b.buildsCount - a.buildsCount || a.key.localeCompare(b.key))
    );
  }
  return byTest;
};

/**
 * Per-file, per-pipeline build counts for the given tests of one execution model, across every
 * pipeline and branch in the window: the report scope narrows which tests qualify, this shows
 * where else they hurt. A build counts once however many of the file's tests failed in it. The
 * framework is part of the grouping as a file is reported per framework, and one path may be
 * run by more than one within the window.
 */
export const buildFilePipelineStatsQuery = (
  window: Pick<FlakyTestQueryScope, 'from' | 'to'>,
  frameworks: readonly TestFramework[],
  testIds: readonly string[]
): string => {
  const [model] = buildExecutionModels(frameworks);

  return [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[
      ...scopeClauses({ ...window, pipelines: [], branches: [] }),
      model.executionFilter,
      `test.id IN (${inList(testIds)})`,
    ].join(' AND ')}`,
    `EVAL failed = ${model.failedExpression}, days_ago = ${daysAgo('@timestamp', window.to)}`,
    'STATS builds = COUNT_DISTINCT(buildkite.build.id),' +
      ' failed_builds = COUNT_DISTINCT(CASE(failed == 1, buildkite.build.id, NULL)),' +
      ' failed_branches = COUNT_DISTINCT(CASE(failed == 1, buildkite.branch, NULL)),' +
      ' failed_branch_names = VALUES(CASE(failed == 1, buildkite.branch, NULL)),' +
      ' failed_days_ago = VALUES(CASE(failed == 1, days_ago, NULL)),' +
      ' ran_days_ago = VALUES(days_ago),' +
      ' last_failed_at = MAX(CASE(failed == 1, @timestamp, NULL)),' +
      ' last_failed_build_url = LAST(buildkite.build.url, @timestamp) WHERE failed == 1,' +
      ' last_failed_job_id = LAST(buildkite.job_id, @timestamp) WHERE failed == 1,' +
      ' last_failed_step_label = LAST(buildkite.step.label, @timestamp) WHERE failed == 1' +
      ' BY test.file.path, reporter.type, buildkite.pipeline.slug',
    'WHERE failed_builds > 0',
    'RENAME test.file.path AS file_path, reporter.type AS framework, buildkite.pipeline.slug AS pipeline',
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');
};

/**
 * Per file and pipeline, over the same builds as `buildFilePipelineStatsQuery`, the days with a
 * build where a test of the file failed every attempt in a setup, a Buildkite retry of the job
 * included: the failures no retry rescued. Every day it failed on in such a build counts, as a
 * retry can fail the day after the first attempt. Grouped by test first, so that one test passing
 * does not hide another failing.
 */
export const buildFileUnrecoveredDaysQuery = (
  window: Pick<FlakyTestQueryScope, 'from' | 'to'>,
  frameworks: readonly TestFramework[],
  testIds: readonly string[]
): string => {
  const [model] = buildExecutionModels(frameworks);

  return [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[
      ...scopeClauses({ ...window, pipelines: [], branches: [] }),
      model.executionFilter,
      `test.id IN (${inList(testIds)})`,
    ].join(' AND ')}`,
    `EVAL failed = ${model.failedExpression}, passed = ${model.passedExpression},` +
      ` setup = ${SETUP_EXPRESSION}, days_ago = ${daysAgo('@timestamp', window.to)}`,
    'STATS failed = MAX(failed), passed = MAX(passed),' +
      ' failed_days_ago = VALUES(CASE(failed == 1, days_ago, NULL))' +
      ' BY test.id, test.file.path, reporter.type, buildkite.pipeline.slug, setup, buildkite.build.id',
    'WHERE failed == 1 AND passed == 0',
    'STATS unrecovered_days_ago = VALUES(failed_days_ago)' +
      ' BY test.file.path, reporter.type, buildkite.pipeline.slug',
    'RENAME test.file.path AS file_path, reporter.type AS framework, buildkite.pipeline.slug AS pipeline',
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');
};

/** Key of a file's stats: the report has one file entry per framework and path. */
export const fileStatsKey = (framework: TestFramework, filePath: string): string =>
  `${framework}\n${filePath}`;

/** Per-pipeline stats keyed by `fileStatsKey`, most failed builds first. */
export const fetchFilePipelineStats = async (
  es: ESClient,
  window: Pick<FlakyTestQueryScope, 'from' | 'to'>,
  tests: ReadonlyArray<{ testId: string; framework: TestFramework }>
): Promise<Map<string, FlakyTestPipelineStats[]>> => {
  if (tests.length === 0) {
    return new Map();
  }

  const groups = groupByExecutionModel(tests);
  const [results, unrecoveredResults] = await Promise.all([
    Promise.all(
      groups.map(({ frameworks, testIds }) =>
        runEsql<{
          file_path: string | null;
          framework: TestFramework;
          pipeline: string | null;
          builds: number;
          failed_builds: number;
          failed_branches: number;
          failed_branch_names: string | string[] | null;
          failed_days_ago?: number | number[] | null;
          ran_days_ago?: number | number[] | null;
          last_failed_at: string | null;
          last_failed_build_url: string | null;
          last_failed_job_id: string | null;
          last_failed_step_label: string | null;
        }>(es, buildFilePipelineStatsQuery(window, frameworks, testIds))
      )
    ),
    Promise.all(
      groups.map(({ frameworks, testIds }) =>
        runEsql<{
          file_path: string | null;
          framework: TestFramework;
          pipeline: string | null;
          unrecovered_days_ago: number | number[] | null;
        }>(es, buildFileUnrecoveredDaysQuery(window, frameworks, testIds))
      )
    ),
  ]);

  const pipelineKey = (framework: TestFramework, filePath: string, pipeline: string) =>
    `${fileStatsKey(framework, filePath)}\n${pipeline}`;
  const unrecovered = new Map<string, number[]>();
  for (const record of unrecoveredResults.flat()) {
    if (record.file_path === null || record.pipeline === null) continue;
    unrecovered.set(
      pipelineKey(record.framework, record.file_path, record.pipeline),
      sortedDays(record.unrecovered_days_ago) ?? []
    );
  }

  const byFile = new Map<string, FlakyTestPipelineStats[]>();
  for (const record of results.flat()) {
    if (record.file_path === null || record.pipeline === null) continue;
    const key = fileStatsKey(record.framework, record.file_path);
    const stats = byFile.get(key) ?? [];
    stats.push({
      pipeline: record.pipeline,
      builds: record.builds,
      failedBuilds: record.failed_builds,
      buildFailRate: record.builds > 0 ? record.failed_builds / record.builds : 0,
      failedBranches: record.failed_branches,
      failedBranchNames: asArray(record.failed_branch_names).sort(),
      lastFailedAt: record.last_failed_at ? new Date(record.last_failed_at) : undefined,
      lastFailedBuildUrl: record.last_failed_build_url || undefined,
      lastFailedJobId: record.last_failed_job_id || undefined,
      lastFailedStepLabel: record.last_failed_step_label || undefined,
      failedDaysAgo: sortedDays(record.failed_days_ago),
      ranDaysAgo: sortedDays(record.ran_days_ago),
      unrecoveredDaysAgo:
        unrecovered.get(pipelineKey(record.framework, record.file_path, record.pipeline)) ?? [],
    });
    byFile.set(key, stats);
  }
  for (const stats of byFile.values()) {
    stats.sort((a, b) => b.failedBuilds - a.failedBuilds || b.builds - a.builds);
  }
  return byFile;
};

const scopeFilter = (scope: FlakyTestQueryScope): object[] => {
  const filter: object[] = [
    { range: { '@timestamp': { gte: scope.from.toISOString(), lt: scope.to.toISOString() } } },
  ];
  if (scope.pipelines.length > 0) {
    filter.push({ terms: { 'buildkite.pipeline.slug': scope.pipelines } });
  }
  if (scope.branches.length > 0) {
    const branch = branchField(scope);
    filter.push({ terms: { [branch]: scope.branches } });
  }
  if (scope.byPullRequestTarget) {
    filter.push(
      { exists: { field: 'buildkite.branch' } },
      { exists: { field: 'buildkite.target_branch' } }
    );
  }
  return filter;
};

interface LatestHitsBuckets<TSource> {
  by_test: {
    buckets: Array<{
      key: string;
      latest: { hits: { hits: Array<{ _source?: TSource }> } };
    }>;
  };
}

/** Latest `size` documents per test id, newest first. */
const searchLatestPerTest = async <TSource>(
  es: ESClient,
  filter: object[],
  testIds: readonly string[],
  size: number,
  sourceFields: readonly string[]
): Promise<Map<string, TSource[]>> => {
  const response = await es.search<TSource, LatestHitsBuckets<TSource>>({
    index: SCOUT_TEST_EVENTS_INDEX_PATTERN,
    size: 0,
    query: { bool: { filter } },
    aggs: {
      by_test: {
        terms: { field: 'test.id', size: testIds.length },
        aggs: {
          latest: {
            top_hits: { size, sort: [{ '@timestamp': 'desc' }], _source: [...sourceFields] },
          },
        },
      },
    },
  });

  return new Map(
    (response.aggregations?.by_test.buckets ?? []).map((bucket) => [
      bucket.key,
      bucket.latest.hits.hits.flatMap((hit) => (hit._source ? [hit._source] : [])),
    ])
  );
};

interface SampleFailureSource {
  '@timestamp': string;
  event?: { error?: { message?: string } };
  buildkite?: { build?: { url?: string }; job_id?: string; step?: { label?: string } };
}

/**
 * Most recent failure messages per test. Error messages are mapped as `text` and cannot be
 * aggregated in ES|QL, so this uses a `terms` + `top_hits` search over attempt-level `test-end`
 * failures instead (attempt failures carry the error for every framework, including Playwright).
 */
export const fetchSampleFailures = async (
  es: ESClient,
  scope: FlakyTestQueryScope,
  testIds: readonly string[],
  samplesPerTest: number
): Promise<Map<string, FlakyTestSampleFailure[]>> => {
  if (testIds.length === 0 || samplesPerTest <= 0) {
    return new Map();
  }

  const hits = await searchLatestPerTest<SampleFailureSource>(
    es,
    [
      ...scopeFilter(scope),
      { term: { 'event.action': 'test-end' } },
      { terms: { 'test.status': ['failed', 'timedOut'] } },
      { terms: { 'test.id': testIds } },
    ],
    testIds,
    samplesPerTest,
    [
      '@timestamp',
      'event.error.message',
      'buildkite.build.url',
      'buildkite.job_id',
      'buildkite.step.label',
    ]
  );

  const samples = new Map<string, FlakyTestSampleFailure[]>();
  for (const [testId, sources] of hits) {
    samples.set(
      testId,
      sources.flatMap((source) => {
        const message = source.event?.error?.message?.trim();
        if (!message) return [];
        return [
          {
            message,
            buildUrl: source.buildkite?.build?.url || undefined,
            jobId: source.buildkite?.job_id || undefined,
            stepLabel: source.buildkite?.step?.label || undefined,
            timestamp: new Date(source['@timestamp']),
          },
        ];
      })
    );
  }

  return samples;
};
