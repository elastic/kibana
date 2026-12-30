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
import { ESQL_ROW_LIMIT, inList, quoteEsqlString } from '../flaky_tests/esql';
import { buildExecutionModels } from '../flaky_tests/execution_model';
import {
  ERROR_MESSAGE_CHARACTERS,
  errorHeadExpression,
  groupByExecutionModel,
  runEsql,
  UNKNOWN_SUITE_TITLE,
} from '../flaky_tests/queries';
import type { TestFramework } from '../flaky_tests/schema';
import type { BuildRun } from './rule';

/** The builds the runs come from: one pipeline and branch, from a point in time on. */
export interface RecentRunsScope {
  pipeline: string;
  branch: string;
  /** Read only the builds of this `SCOUT_TEST_RUN_SCOPE`; absent, all of them. */
  runScope?: string;
  since: Date;
  /** Times the pipeline's jobs retry a test failure, `DEFAULT_JOB_RETRIES` unless given. */
  jobRetries?: number;
}

/** A config file and Scout target; a build runs a test once per setup. */
export interface TestSetup {
  configPath?: string;
  /** What the config runs (`ui-test`, `api-test`, ...), when the events record it. */
  configCategory?: string;
  targetMode?: string;
  targetType?: string;
}

/** A test's runs in one setup, one per build, oldest first. */
export interface TestSetupRuns {
  testId: string;
  /** Title of the enclosing describe blocks, when the framework reports one. */
  suiteTitle?: string;
  setup: TestSetup;
  runs: BuildRun[];
}

/**
 * A busy pipeline runs a test in a setup around 70 times a day and a Scout test runs in up to
 * four setups, so a few days of history for this many tests stays under the row limit.
 */
const TESTS_PER_QUERY = 5;

/**
 * Test jobs retry once on a test failure, on top of the retries for a lost agent, so the second
 * attempt that reports a test is the last one that can. A single report, even from a retried
 * job, may still be followed by another attempt.
 */
const DEFAULT_JOB_RETRIES = 1;

/**
 * Per build, test and setup, how the test's runs went and how many job attempts reported it,
 * for the given tests of one execution model, with the suite title and config category the
 * events record for them.
 */
export const buildRecentRunsQuery = (
  scope: RecentRunsScope,
  frameworks: readonly TestFramework[],
  testIds: readonly string[]
): string => {
  const [model] = buildExecutionModels(frameworks);

  return [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[
      `@timestamp >= ${quoteEsqlString(scope.since.toISOString())}`,
      `buildkite.pipeline.slug == ${quoteEsqlString(scope.pipeline)}`,
      `buildkite.branch == ${quoteEsqlString(scope.branch)}`,
      // runs that record no scope stay in: they cannot be told apart
      ...(scope.runScope
        ? [`(test_run.scope == ${quoteEsqlString(scope.runScope)} OR test_run.scope IS NULL)`]
        : []),
      model.runFilter,
      `test.id IN (${inList(testIds)})`,
    ].join(' AND ')}`,
    // A retry flake is a failure that passed on an in-run retry, so it is taken out of `failed`
    `EVAL is_execution = CASE(${model.executionFilter}, 1, 0),` +
      ` recovered = ${model.retryFlakeExpression},` +
      ` failed = ${model.failedExpression} - recovered,` +
      ` passed = is_execution - failed - recovered,` +
      ` skipped = 1 - is_execution`,
    'STATS passed = SUM(passed),' +
      ' failed = SUM(failed),' +
      ' recovered = SUM(recovered),' +
      ' skipped = SUM(skipped),' +
      ' attempts = COUNT_DISTINCT(TO_INTEGER(buildkite.retry_count)),' +
      ' last_at = MAX(@timestamp),' +
      ' build_url = MAX(buildkite.build.url),' +
      ' failed_job_id = LAST(buildkite.job_id, @timestamp) WHERE failed + recovered > 0,' +
      ' commit = MAX(buildkite.commit),' +
      ' suite_title = MAX(suite.title.keyword),' +
      ' config_category = MAX(test_run.config.category)' +
      ' BY test.id, test_run.config.file.path, test_run.target.mode, test_run.target.type,' +
      ' buildkite.build.number',
    'RENAME test.id AS test_id,' +
      ' test_run.config.file.path AS config_path,' +
      ' test_run.target.mode AS target_mode,' +
      ' test_run.target.type AS target_type,' +
      ' buildkite.build.number AS build',
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');
};

interface RecentRunRow extends Record<string, unknown> {
  test_id: string;
  config_path: string | null;
  target_mode: string | null;
  target_type: string | null;
  build: number;
  passed: number;
  failed: number;
  recovered: number;
  skipped: number;
  attempts: number | null;
  last_at: string;
  build_url: string | null;
  failed_job_id: string | null;
  commit: string | null;
  suite_title: string | null;
  config_category: string | null;
}

const chunk = <T>(values: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(values.length / size) }, (_, index) =>
    values.slice(index * size, (index + 1) * size)
  );

/**
 * Reads from the Scout test events how each given test did in every build of the pipeline and
 * branch since `scope.since`. The result has one entry per test and setup (config file and
 * target), with one `BuildRun` per build: how many of its runs passed, failed every attempt or
 * recovered on a retry, oldest build first.
 *
 * Tests are queried in batches, per execution model, since Playwright and the other frameworks
 * record outcomes differently. A build is marked settled once its last job attempt reported the
 * test, right away on a pipeline without job retries. Throws when a query hits the row limit, as a
 * cut-off history would pass for a shorter one.
 */
export const fetchRecentRuns = async (
  es: ESClient,
  scope: RecentRunsScope,
  tests: ReadonlyArray<{ testId: string; framework: TestFramework }>
): Promise<TestSetupRuns[]> => {
  const results = await Promise.all(
    groupByExecutionModel(tests).flatMap(({ frameworks, testIds }) =>
      chunk(testIds, TESTS_PER_QUERY).map((batch) =>
        runEsql<RecentRunRow>(es, buildRecentRunsQuery(scope, frameworks, batch))
      )
    )
  );
  if (results.some((records) => records.length >= ESQL_ROW_LIMIT)) {
    throw new Error(`Recent runs query hit the ${ESQL_ROW_LIMIT} row limit; use a later since`);
  }

  const bySetup = new Map<string, TestSetupRuns>();
  // oldest build first, so a test moved to another describe block keeps its latest title
  for (const row of results.flat().sort((a, b) => a.build - b.build)) {
    const key = [row.test_id, row.config_path, row.target_mode, row.target_type].join('\n');
    const entry = bySetup.get(key) ?? {
      testId: row.test_id,
      setup: {
        configPath: row.config_path ?? undefined,
        configCategory: row.config_category ?? undefined,
        targetMode: row.target_mode ?? undefined,
        targetType: row.target_type ?? undefined,
      },
      runs: [],
    };
    if (row.suite_title && row.suite_title !== UNKNOWN_SUITE_TITLE) {
      entry.suiteTitle = row.suite_title;
    }
    entry.runs.push({
      build: row.build,
      buildUrl: row.build_url ?? undefined,
      jobId: row.failed_job_id ?? undefined,
      commit: row.commit ?? undefined,
      lastAt: new Date(row.last_at),
      passed: row.passed,
      failed: row.failed,
      recovered: row.recovered,
      skipped: row.skipped,
      settled: (row.attempts ?? 0) > (scope.jobRetries ?? DEFAULT_JOB_RETRIES),
    });
    bySetup.set(key, entry);
  }
  return [...bySetup.values()];
};

/** An error a test failed with in one build, on one Scout target. */
export interface RunError {
  testId: string;
  targetMode?: string;
  build: number;
  /** The start of the message without its ids and numbers, which tells one error from another. */
  key: string;
  /** The message of the build's newest failure with the error, cut to a bounded length. */
  message: string;
  lastAt: Date;
  buildUrl?: string;
  /** The job that last failed with it. */
  jobId?: string;
}

/**
 * The distinct errors of the given tests per build and target, on the pipeline and branch since
 * `scope.since`. Failures are attempt-level `test-end` documents with a message, for every
 * framework, and messages that differ only in an id or a number count as one error, as in the
 * flaky test report.
 */
export const buildRunErrorsQuery = (
  scope: RecentRunsScope,
  frameworks: readonly TestFramework[],
  testIds: readonly string[]
): string =>
  [
    `FROM ${SCOUT_TEST_EVENTS_INDEX_PATTERN}`,
    `WHERE ${[
      `@timestamp >= ${quoteEsqlString(scope.since.toISOString())}`,
      `buildkite.pipeline.slug == ${quoteEsqlString(scope.pipeline)}`,
      `buildkite.branch == ${quoteEsqlString(scope.branch)}`,
      ...(scope.runScope
        ? [`(test_run.scope == ${quoteEsqlString(scope.runScope)} OR test_run.scope IS NULL)`]
        : []),
      'event.action == "test-end"',
      `reporter.type IN (${inList(frameworks)})`,
      'test.status IN ("failed", "timedOut")',
      'event.error.message IS NOT NULL',
      'TRIM(event.error.message) != ""',
      `test.id IN (${inList(testIds)})`,
    ].join(' AND ')}`,
    'EVAL lines = SPLIT(event.error.message, "\\n"),' +
      ` head = ${errorHeadExpression()},` +
      ` message = LEFT(event.error.message, ${ERROR_MESSAGE_CHARACTERS})`,
    'STATS last_at = MAX(@timestamp),' +
      ' build_url = MAX(buildkite.build.url),' +
      ' job_id = LAST(buildkite.job_id, @timestamp),' +
      ' message = LAST(message, @timestamp)' +
      ' BY test.id, test_run.target.mode, head, buildkite.build.number',
    'RENAME test.id AS test_id,' +
      ' test_run.target.mode AS target_mode,' +
      ' buildkite.build.number AS build',
    `LIMIT ${ESQL_ROW_LIMIT}`,
  ].join(' | ');

interface RunErrorRow extends Record<string, unknown> {
  test_id: string;
  target_mode: string | null;
  head: string | null;
  build: number;
  last_at: string;
  build_url: string | null;
  job_id: string | null;
  message: string | null;
}

/**
 * Reads from the Scout test events the errors each given test failed with, per build and target,
 * on the pipeline and branch since `scope.since`: what tells whether a test that broke fails the
 * same way everywhere. Oldest build first. Throws when a query hits the row limit.
 */
export const fetchRunErrors = async (
  es: ESClient,
  scope: RecentRunsScope,
  tests: ReadonlyArray<{ testId: string; framework: TestFramework }>
): Promise<RunError[]> => {
  const frameworks = [...new Set(tests.map(({ framework }) => framework))];
  const results = await Promise.all(
    chunk(
      tests.map(({ testId }) => testId),
      TESTS_PER_QUERY
    ).map((batch) => runEsql<RunErrorRow>(es, buildRunErrorsQuery(scope, frameworks, batch)))
  );
  if (results.some((records) => records.length >= ESQL_ROW_LIMIT)) {
    throw new Error(`Run errors query hit the ${ESQL_ROW_LIMIT} row limit; use a later since`);
  }
  return results
    .flat()
    .flatMap((row) =>
      row.head === null
        ? []
        : [
            {
              testId: row.test_id,
              targetMode: row.target_mode ?? undefined,
              build: row.build,
              key: row.head,
              message: row.message ?? '',
              lastAt: new Date(row.last_at),
              buildUrl: row.build_url ?? undefined,
              jobId: row.job_id ?? undefined,
            },
          ]
    )
    .sort((a, b) => a.build - b.build || a.lastAt.getTime() - b.lastAt.getTime());
};
