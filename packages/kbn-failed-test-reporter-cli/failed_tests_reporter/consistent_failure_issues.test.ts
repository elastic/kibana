/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { computeTestID } from '@kbn/scout-reporting';
import { ToolingLog } from '@kbn/tooling-log';
import { replacedIssueComment } from '../flaky_test_issues/replace_per_test_issues';
import {
  FLAKY_TEST_SUITE_METADATA_PREFIX,
  readFlakySuiteIssueMetadata,
} from '../flaky_test_issues/issue_body';
import {
  MAX_NEW_ISSUES_PER_JOB,
  reportConsistentFailureIssues,
  type ConsistentFailureIssuesOptions,
} from './consistent_failure_issues';
import { failingPostedAt, renderFailingSuiteIssueBody } from './failing_suite_issue';
import type { TestFailure } from './get_failures';
import type { ScoutTestFailureExtended } from './get_scout_failures';
import type { GithubApi, GithubIssue } from './github_api';
import { getIssueMetadata, updateIssueMetadata } from './issue_metadata';

const log = new ToolingLog();
const build = { pipeline: 'kibana-on-merge', branch: 'main' };

const SPEC = 'x-pack/platform/plugins/shared/discover/test/scout/ui/tests/esql.spec.ts';
const BUILDS_URL = 'https://buildkite.com/elastic/kibana-on-merge/builds';
const FTR_FILE = 'x-pack/platform/test/functional/apps/discover/group1/_discover.ts';
const FTR_NAME = 'discover app discover test shows results';
const FTR_TEST_ID = computeTestID(FTR_FILE, FTR_NAME);

const scoutFailure = (
  id: string,
  name: string,
  overrides: Partial<ScoutTestFailureExtended> = {}
): ScoutTestFailureExtended => ({
  classname: 'Discover ES|QL mode',
  name,
  time: '1.5',
  failure: 'Error: boom\n    at esql.spec.ts:10',
  likelyIrrelevant: false,
  errorMessage: `Error: ${name} boom`,
  owners: '@elastic/kibana-data-discovery',
  id,
  target: 'local-stateful-classic',
  location: SPEC,
  duration: 1500,
  ...overrides,
});

const ftrFailure: TestFailure = {
  classname: `Chrome X-Pack UI Functional Tests.${FTR_FILE.replace(/\./g, '·')}`,
  name: FTR_NAME,
  time: '2',
  failure: 'Error: ftr boom\n    at _discover.ts:20',
  likelyIrrelevant: false,
  owners: '@elastic/kibana-data-discovery,@elastic/appex-qa',
  testType: 'ftr',
};

const cypressFailure: TestFailure = {
  classname:
    'Cypress Tests.x-pack/solutions/security/plugins/security_solution/cypress/e2e/foo·cy·ts',
  name: 'foo does bar',
  time: '1',
  failure: 'boom',
  likelyIrrelevant: false,
  testType: 'cypress',
};

/** One row of the recent runs query: a build's runs of a test in one setup. */
const row = (testId: string, buildNumber: number, overrides: Record<string, unknown> = {}) => ({
  test_id: testId,
  config_path: 'x-pack/platform/plugins/shared/discover/test/scout/ui/playwright.config.ts',
  target_mode: 'stateful-classic',
  target_type: 'local',
  build: buildNumber,
  passed: 1,
  failed: 0,
  recovered: 0,
  skipped: 0,
  attempts: null,
  last_at: '2026-10-16T10:00:00.000Z',
  build_url: `https://buildkite.com/elastic/kibana-on-merge/builds/${buildNumber}`,
  failed_job_id: null,
  commit: `commit-${buildNumber}`,
  suite_title: 'Discover ES|QL mode',
  config_category: 'ui-test',
  ...overrides,
});

/** Twenty passes, then a test that failed every attempt of the builds since, in the job `job-<build>`. */
const brokenSince = (testId: string, from: number, to: number, overrides = {}) => [
  ...Array.from({ length: 20 }, (_, index) => row(testId, from - 20 + index, overrides)),
  ...Array.from({ length: to - from + 1 }, (_, index) =>
    row(testId, from + index, {
      passed: 0,
      failed: 2,
      attempts: 2,
      failed_job_id: `job-${from + index}`,
      ...overrides,
    })
  ),
];

/** One row of the run errors query: an error a test failed with in a build, on one target. */
const errorRow = (
  testId: string,
  buildNumber: number,
  message: string,
  overrides: Record<string, unknown> = {}
) => ({
  test_id: testId,
  target_mode: 'stateful-classic',
  head: message.split('\n')[0],
  build: buildNumber,
  last_at: '2026-10-16T10:00:00.000Z',
  build_url: `https://buildkite.com/elastic/kibana-on-merge/builds/${buildNumber}`,
  job_id: `job-${buildNumber}`,
  message,
  ...overrides,
});

/**
 * Rows go out as they come in, the queries themselves are covered in @kbn/scout-reporting: the
 * recent runs to the query for them, the errors to the one that reads the error messages.
 */
const mockEs = (
  rows: Array<Record<string, unknown>>,
  errors: Array<Record<string, unknown>> = []
) => {
  const esql = jest.fn().mockImplementation(({ query }: { query: string }) => ({
    toRecords: async () => ({
      records: (query.includes('event.error.message') ? errors : rows).filter((record) =>
        query.includes(`"${record.test_id}"`)
      ),
    }),
  }));
  return { es: { helpers: { esql } } as any, esql };
};

const issue = (
  number: number,
  body: string,
  overrides: Partial<GithubIssue> = {}
): GithubIssue => ({
  number,
  id: 1000 + number,
  html_url: `https://github.com/elastic/appex-qa-ai/issues/${number}`,
  node_id: `node-${number}`,
  title: `Issue ${number}`,
  labels: [],
  body,
  state: 'open',
  ...overrides,
});

const mockGithub = (issues: GithubIssue[] = []) => {
  const listIssues = jest
    .fn()
    .mockImplementation(async ({ state }: { state: string }) =>
      issues.filter((listed) => listed.state === state)
    );
  const createIssue = jest.fn().mockImplementation(async (title: string, body: string) => ({
    number: 500,
    id: 1500,
    html_url: 'https://github.com/elastic/appex-qa-ai/issues/500',
    node_id: 'node-500',
    body,
  }));
  const getIssue = jest
    .fn()
    .mockImplementation(async (number: number) =>
      issues.find((listed) => listed.number === number)
    );
  const editIssue = jest.fn();
  const addIssueComment = jest.fn();
  const closeAsDuplicate = jest.fn();
  return {
    github: {
      listIssues,
      createIssue,
      getIssue,
      editIssue,
      addIssueComment,
      closeAsDuplicate,
    } as unknown as GithubApi,
    listIssues,
    createIssue,
    getIssue,
    editIssue,
    addIssueComment,
    closeAsDuplicate,
  };
};

/** A per-test issue as `report_failed_tests` files it for a Scout test of the ES|QL spec. */
const perTestIssue = (number: number, testId: string, overrides: Partial<GithubIssue> = {}) =>
  issue(
    number,
    `A test failed on a tracked branch\n\n| Test ID | ${testId} |\n| Location | ${SPEC} |\n\n` +
      `<!-- kibanaCiData = ${JSON.stringify({
        'failed-test': {
          'test.class': 'Discover ES|QL mode',
          'test.name': 'x',
          'test.type': 'scout',
        },
      })} -->`,
    overrides
  );

/** A failing suite issue the check filed for `test-1` of the ES|QL spec, on `kibana-on-merge` `main`. */
const failingSuiteIssue = (
  postedAt: Date,
  overrides: Partial<GithubIssue> = {},
  owners: string[] = []
) => {
  const run = (number: number) => ({
    build: number,
    lastAt: new Date('2026-10-15T10:00:00.000Z'),
    passed: 0,
    failed: 2,
    recovered: 0,
    skipped: 0,
    settled: true,
  });
  return issue(
    42,
    renderFailingSuiteIssueBody(
      {
        filePath: SPEC,
        framework: 'playwright',
        suiteTitle: 'Discover ES|QL mode',
        owners,
        tests: [{ testId: 'test-1', title: 'Discover ES|QL mode shows results' }],
        failingBuilds: [run(90), run(91)],
        failures: [{ builds: [run(90), run(91)] }],
        errors: [],
        erroredRuns: 0,
      },
      { pipeline: 'kibana-on-merge', branch: 'main', postedAt }
    ),
    overrides
  );
};

/** The issues a suite issue's body lists as previously tracking it. */
const previousIssuesOf = (body: string): number[] | undefined =>
  getIssueMetadata(body, 'suite.previousIssues', undefined, FLAKY_TEST_SUITE_METADATA_PREFIX);

const NOW = new Date('2026-10-16T10:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;

const report = (
  overrides: Partial<ConsistentFailureIssuesOptions> & Pick<ConsistentFailureIssuesOptions, 'es'>
) =>
  reportConsistentFailureIssues({
    log,
    failures: [],
    github: mockGithub().github,
    repo: 'elastic/appex-qa-ai',
    build,
    replacePerTestIssues: false,
    dryRun: false,
    ...overrides,
  });

describe('reportConsistentFailureIssues', () => {
  it('reads the history of the run scope the build declared, and names its environment', async () => {
    const { es, esql } = mockEs(brokenSince('test-1', 101, 102));
    const { github, createIssue } = mockGithub();

    await report({
      es,
      github,
      build: {
        pipeline: 'kibana-es-forward-compatibility-testing-9-dot-x',
        branch: '8.19',
        runScope: 'es-forward-compatibility-9.7',
      },
      failures: [scoutFailure('test-1', 'shows results')],
      now: NOW,
    });

    expect(esql.mock.calls[0][0].query).toContain(
      '(test_run.scope == "es-forward-compatibility-9.7" OR test_run.scope IS NULL)'
    );
    // the errors of the failing builds are read for the same scope
    expect(esql.mock.calls[1][0].query).toContain('event.error.message IS NOT NULL');
    expect(esql.mock.calls[1][0].query).toContain(
      '(test_run.scope == "es-forward-compatibility-9.7" OR test_run.scope IS NULL)'
    );
    expect(createIssue.mock.calls[0][1]).toContain(') on `8.19` with Elasticsearch 9.7**\n');
  });

  it('files one issue per file for the tests that broke', async () => {
    const { es } = mockEs(
      [
        ...brokenSince('test-1', 101, 102),
        ...brokenSince('test-2', 101, 102),
        ...brokenSince(FTR_TEST_ID, 101, 102, {
          config_path: 'x-pack/platform/test/functional/apps/discover/group1/config.ts',
          target_mode: 'unknown',
          target_type: 'unknown',
          suite_title: 'discover app discover test',
          config_category: 'ui-test',
        }),
        // flaky: failed, then passed on the job's retry, in both builds
        ...brokenSince('test-3', 101, 102).map((record) =>
          record.failed ? { ...record, passed: 1, failed: 1 } : record
        ),
      ],
      [
        errorRow('test-1', 101, 'Error: shows results boom'),
        errorRow('test-1', 102, 'Error: shows results boom'),
        errorRow('test-2', 101, 'Error: shows results boom'),
        errorRow('test-2', 102, 'Error: switches back boom'),
        // before the break: not one of its failures
        errorRow('test-2', 95, 'Error: an older failure'),
        errorRow(FTR_TEST_ID, 101, 'Error: ftr boom', { target_mode: 'unknown' }),
        errorRow(FTR_TEST_ID, 102, 'Error: ftr boom', { target_mode: 'unknown' }),
      ]
    );
    const { github, createIssue, listIssues } = mockGithub();

    const summary = await report({
      es,
      github,
      failures: [
        scoutFailure('test-1', 'shows results'),
        scoutFailure('test-2', 'switches back'),
        scoutFailure('test-3', 'is flaky'),
        ftrFailure,
        cypressFailure,
      ],
      now: NOW,
    });

    expect(listIssues).toHaveBeenCalledWith({ state: 'open', labels: ['failed-test'] });
    // a suite whose issue was closed lately gets it reopened, see below
    expect(listIssues).toHaveBeenCalledWith({
      state: 'closed',
      labels: ['failed-test'],
      since: new Date(NOW.getTime() - 30 * 24 * HOUR_MS),
    });
    expect(createIssue).toHaveBeenCalledTimes(2);
    const [[scoutTitle, scoutBody, scoutLabels], [ftrTitle, ftrBody, ftrLabels]] =
      createIssue.mock.calls;
    expect(scoutTitle).toBe('Failing Scout UI suite: Discover ES|QL mode');
    expect(scoutBody).toContain(
      `**2 failing tests in [\`Discover ES|QL mode\`](https://github.com/elastic/kibana/blob/main/${SPEC}) ` +
        'on `main`**\n'
    );
    expect(scoutBody).toContain('| `shows results` |\n');
    expect(scoutBody).toContain('| `switches back` |\n');
    expect(scoutBody).not.toContain('is flaky');
    expect(scoutBody).toContain('**Owners** `@elastic/kibana-data-discovery`\n');
    // the builds link to the job the tests failed in
    expect(scoutBody).toContain(
      '|  | Stateful&nbsp;·&nbsp;Local&nbsp;deployment |\n' +
        '|---|---|\n' +
        `| 16&nbsp;Oct&nbsp;(latest) | 🟥&nbsp;Failed&nbsp;in&nbsp;[#102](${BUILDS_URL}/102#job-102) |\n` +
        `| 16&nbsp;Oct | 🟥&nbsp;Failed&nbsp;in&nbsp;[#101](${BUILDS_URL}/101#job-101) |\n`
    );
    // the errors of the failing builds, by their share of the four failed runs
    expect(scoutBody).toContain(
      '### Errors\n\n' +
        `**75% of failed runs** (3 / 4) · Latest: [#102](${BUILDS_URL}/102#job-102), 16 Oct.\n\n` +
        '```text\nError: shows results boom\n```\n\n' +
        '<details>\n<summary>1 more error</summary>\n\n' +
        `**25% of failed runs** (1 / 4) · Latest: [#102](${BUILDS_URL}/102#job-102), 16 Oct. ` +
        'Hit by `switches back`.\n\n' +
        '```text\nError: switches back boom\n```\n\n</details>'
    );
    expect(scoutBody).not.toContain('an older failure');
    expect(scoutBody).toContain(
      `**Investigate [build #102](${BUILDS_URL}/102#job-102).** Is this a product bug or a ` +
        'problem with the test design? [Changes since it last passed]' +
        '(https://github.com/elastic/kibana/compare/commit-100...commit-101).'
    );
    expect(scoutLabels).toEqual(['failed-test']);
    // the issue is the break's first post, the next comes a day later at the earliest
    expect(failingPostedAt(scoutBody)).toEqual({ 'kibana-on-merge main': NOW.toISOString() });
    expect(ftrTitle).toBe('Failing FTR UI suite: discover app discover test');
    expect(ftrBody).toContain(
      `**1 failing test in [\`discover app discover test\`](https://github.com/elastic/kibana/blob/main/${FTR_FILE}) on \`main\`**`
    );
    expect(ftrBody).toContain('**Owners** `@elastic/kibana-data-discovery`, `@elastic/appex-qa`\n');
    // FTR records no target: the builds are in a column named after the pipeline
    expect(ftrBody).toContain(
      '|  | `kibana-on-merge` |\n' +
        '|---|---|\n' +
        `| 16&nbsp;Oct&nbsp;(latest) | 🟥&nbsp;Failed&nbsp;in&nbsp;[#102](${BUILDS_URL}/102#job-102) |\n`
    );
    expect(ftrBody).toContain(
      `**100% of failed runs** (2 / 2) · Latest: [#102](${BUILDS_URL}/102#job-102), 16 Oct.\n\n` +
        '```text\nError: ftr boom\n```'
    );
    expect(ftrLabels).toEqual(['failed-test']);
    expect(summary).toEqual({
      created: [
        { filePath: SPEC, url: 'https://github.com/elastic/appex-qa-ai/issues/500' },
        { filePath: FTR_FILE, url: 'https://github.com/elastic/appex-qa-ai/issues/500' },
      ],
      commented: [],
      tracked: [],
      skipped: [],
      replaced: [],
    });
  });

  it('shows what each target did in the failing builds, and which targets an error was seen on', async () => {
    const onCloud = (solution: string) => ({
      target_mode: `serverless-${solution}`,
      target_type: 'cloud',
    });
    const { es } = mockEs(
      [
        // failed every attempt on Search, passed on the retry in #102 on Observability
        ...brokenSince('test-1', 101, 102, onCloud('search')),
        ...brokenSince('test-1', 101, 102, onCloud('observability_complete')).map((record) =>
          record.build === 102 ? { ...record, passed: 1, failed: 1 } : record
        ),
        // broke a build later than the first test
        ...brokenSince('test-2', 102, 103, onCloud('search')),
      ],
      [
        ...[101, 102].map((number) =>
          errorRow('test-1', number, 'Error: no rows', { target_mode: 'serverless-search' })
        ),
        ...[102, 103].map((number) =>
          errorRow('test-2', number, 'Error: no rows', { target_mode: 'serverless-search' })
        ),
        ...[101, 102].map((number) =>
          errorRow('test-1', number, 'Error: timed out', {
            target_mode: 'serverless-observability_complete',
            last_at: '2026-10-15T10:00:00.000Z',
          })
        ),
      ]
    );
    const { github, createIssue } = mockGithub();

    await report({
      es,
      github,
      build: { pipeline: 'appex-qa-serverless-kibana-scout-tests', branch: 'main' },
      failures: [scoutFailure('test-1', 'shows results'), scoutFailure('test-2', 'switches back')],
    });

    const [[, body]] = createIssue.mock.calls;
    // the targets say that the builds ran on Elastic Cloud
    expect(body).toContain(') on `main`**\n');
    expect(body).toContain(
      '|  | Serverless&nbsp;Observability&nbsp;(complete)&nbsp;·&nbsp;MKI | ' +
        'Serverless&nbsp;Search&nbsp;·&nbsp;MKI |\n' +
        '|---|---|---|\n' +
        // the build only the second test failed in
        `| 16&nbsp;Oct&nbsp;(latest) | - | 🟥&nbsp;Failed&nbsp;in&nbsp;[#103](${BUILDS_URL}/103#job-103) |\n` +
        `| 16&nbsp;Oct | 🟨&nbsp;Passed&nbsp;on&nbsp;retry&nbsp;in&nbsp;[#102](${BUILDS_URL}/102#job-102) | ` +
        `🟥&nbsp;Failed&nbsp;in&nbsp;[#102](${BUILDS_URL}/102#job-102) |\n` +
        `| 16&nbsp;Oct | 🟥&nbsp;Failed&nbsp;in&nbsp;[#101](${BUILDS_URL}/101#job-101) | ` +
        `🟥&nbsp;Failed&nbsp;in&nbsp;[#101](${BUILDS_URL}/101#job-101) |\n`
    );
    expect(body).toContain(
      `**67% of failed runs** (4 / 6) · Latest: [#103](${BUILDS_URL}/103#job-103), 16 Oct. ` +
        'Seen on Serverless Search.\n\n```text\nError: no rows\n```'
    );
    expect(body).toContain(
      `**33% of failed runs** (2 / 6) · Latest: [#102](${BUILDS_URL}/102#job-102), 15 Oct. ` +
        'Hit by `shows results`. Seen on Serverless Observability (complete).\n\n' +
        '```text\nError: timed out\n```'
    );
    expect(body).toContain(`**Investigate [build #103](${BUILDS_URL}/103#job-103).**`);
  });

  it('files nothing when no test broke', async () => {
    const { es } = mockEs([
      // failed every attempt of this build only
      ...brokenSince('test-1', 102, 102),
      // failed every attempt a few builds ago too: not a clean history
      ...brokenSince('test-2', 101, 102).map((record) =>
        record.build === 95 ? { ...record, passed: 0, failed: 2, attempts: 2 } : record
      ),
    ]);
    const { github, createIssue, listIssues } = mockGithub();

    const summary = await report({
      es,
      github,
      failures: [
        scoutFailure('test-1', 'failed in this build'),
        scoutFailure('test-2', 'failed before'),
      ],
    });

    expect(listIssues).not.toHaveBeenCalled();
    expect(createIssue).not.toHaveBeenCalled();
    expect(summary).toEqual({
      created: [],
      commented: [],
      tracked: [],
      skipped: [],
      replaced: [],
    });
  });

  it('files an issue once a build failed every attempt and another failed, whatever its retry does', async () => {
    // kibana-on-merge #118331 failed every attempt, #118332 passed on retry: the check runs in
    // #118332 when its first attempt fails, and not again once the retry passes
    const rows = brokenSince('test-1', 118331, 118332).map((record) =>
      record.build === 118332 ? { ...record, failed: 1, attempts: 1 } : record
    );
    const { github, createIssue } = mockGithub();
    const info = jest.spyOn(log, 'info');

    const summary = await report({
      es: mockEs(rows).es,
      github,
      failures: [scoutFailure('test-1', 'shows results')],
      now: NOW,
    });

    expect(summary.created).toHaveLength(1);
    const [[title, body]] = createIssue.mock.calls;
    expect(body).toContain(
      `| 16&nbsp;Oct&nbsp;(latest) | ⏳&nbsp;Retry&nbsp;pending&nbsp;in&nbsp;[#118332](${BUILDS_URL}/118332#job-118332) |\n` +
        `| 16&nbsp;Oct | 🟥&nbsp;Failed&nbsp;in&nbsp;[#118331](${BUILDS_URL}/118331#job-118331) |\n`
    );
    expect(body).toContain(
      '[Changes since it last passed](https://github.com/elastic/kibana/compare/commit-118330...commit-118331).'
    );
    expect(info).toHaveBeenCalledWith(
      `${SPEC} › Discover ES|QL mode shows results (x-pack/platform/plugins/shared/discover/test/scout/ui/playwright.config.ts on stateful-classic): ` +
        'a break, failing builds: #118331 failed, #118332 pending, last passed before in #118330'
    );
    info.mockRestore();

    // the next failing build finds the same break, and the issue keeps it from being filed twice
    const filed = mockGithub([issue(500, body, { title })]);
    const later = await report({
      es: mockEs([
        ...rows.map((record) =>
          record.build === 118332 ? { ...record, passed: 1, failed: 1, attempts: 2 } : record
        ),
        row('test-1', 118333, { passed: 0, failed: 1, attempts: 1 }),
      ]).es,
      github: filed.github,
      failures: [scoutFailure('test-1', 'shows results')],
      now: new Date(NOW.getTime() + HOUR_MS),
    });
    expect(filed.createIssue).not.toHaveBeenCalled();
    expect(later.tracked).toEqual([
      { filePath: SPEC, url: 'https://github.com/elastic/appex-qa-ai/issues/500' },
    ]);
  });

  it('does not take a build whose retry has not reported the test as one that failed every attempt', async () => {
    // both builds failed their first attempt, neither retry has reported
    const pending = brokenSince('test-1', 101, 102).map((record) =>
      record.failed ? { ...record, failed: 1, attempts: 1 } : record
    );
    const none = await report({ es: mockEs(pending).es, failures: [scoutFailure('test-1', 'x')] });
    expect(none.created).toHaveLength(0);

    // the first failing build is still being retried when the next one failed every attempt
    const first = brokenSince('test-1', 101, 102).map((record) =>
      record.build === 101 ? { ...record, failed: 1, attempts: 1 } : record
    );
    const { github, createIssue } = mockGithub();
    const found = await report({
      es: mockEs(first).es,
      github,
      failures: [scoutFailure('test-1', 'x')],
    });
    expect(found.created).toHaveLength(1);
    expect(createIssue.mock.calls[0][1]).toContain(
      `| 16&nbsp;Oct&nbsp;(latest) | 🟥&nbsp;Failed&nbsp;in&nbsp;[#102](${BUILDS_URL}/102#job-102) |\n` +
        `| 16&nbsp;Oct | ⏳&nbsp;Retry&nbsp;pending&nbsp;in&nbsp;[#101](${BUILDS_URL}/101#job-101) |\n`
    );
  });

  it('counts a build on its one attempt without job retries, and links no commits outside elastic/kibana', async () => {
    const rows = brokenSince('test-1', 101, 102).map((record) =>
      record.failed ? { ...record, failed: 1, attempts: 1 } : record
    );
    const { github, createIssue } = mockGithub();

    const summary = await report({
      es: mockEs(rows).es,
      github,
      failures: [scoutFailure('test-1', 'shows results')],
      jobRetries: 0,
      kibanaCommits: false,
    });

    expect(summary.created).toHaveLength(1);
    const [[, body]] = createIssue.mock.calls;
    expect(body).toContain(`| 🟥&nbsp;Failed&nbsp;in&nbsp;[#102](${BUILDS_URL}/102#job-102) |\n`);
    expect(body).toContain('Is this a product bug or a problem with the test design?\n');
    expect(body).not.toContain('/compare/');
  });

  it('posts the break on the issue already about the suite instead of filing one, once a day per pipeline and branch', async () => {
    const { es } = mockEs(brokenSince('test-1', 101, 102));
    const failures = [scoutFailure('test-1', 'shows results')];
    const existing = failingSuiteIssue(new Date(NOW.getTime() - 25 * HOUR_MS));
    const { github, createIssue, editIssue, addIssueComment } = mockGithub([existing]);

    const summary = await report({ es, github, failures, now: NOW });

    expect(createIssue).not.toHaveBeenCalled();
    expect(addIssueComment).toHaveBeenCalledWith(
      42,
      '🔴 **1 test failing on `main`** in 2 builds since 16 Oct\n\n' +
        '|  | Stateful&nbsp;·&nbsp;Local&nbsp;deployment |\n' +
        '|---|---|\n' +
        `| 16&nbsp;Oct&nbsp;(latest) | 🟥&nbsp;Failed&nbsp;in&nbsp;[#102](${BUILDS_URL}/102#job-102) |\n` +
        `| 16&nbsp;Oct | 🟥&nbsp;Failed&nbsp;in&nbsp;[#101](${BUILDS_URL}/101#job-101) |\n` +
        `| 16&nbsp;Oct | 🟩&nbsp;Passed&nbsp;in&nbsp;[#100](${BUILDS_URL}/100) |\n\n` +
        '**Test:** `shows results`'
    );
    const [[number, { body, state }]] = editIssue.mock.calls;
    expect(number).toBe(42);
    expect(state).toBeUndefined();
    expect(failingPostedAt(body)).toEqual({ 'kibana-on-merge main': NOW.toISOString() });
    expect(summary.commented).toEqual([
      { filePath: SPEC, url: existing.html_url, reopened: false },
    ]);

    // the next builds find the same break: nothing more until a day has passed
    const posted = mockGithub([{ ...existing, body }]);
    const later = await report({
      es,
      github: posted.github,
      failures,
      now: new Date(NOW.getTime() + 10 * HOUR_MS),
    });
    expect(posted.addIssueComment).not.toHaveBeenCalled();
    expect(posted.editIssue).not.toHaveBeenCalled();
    expect(later.tracked).toEqual([{ filePath: SPEC, url: existing.html_url }]);

    // once the day has passed, the next post says the tests are still failing
    const nextDay = mockGithub([{ ...existing, body }]);
    await report({
      es,
      github: nextDay.github,
      failures,
      now: new Date(NOW.getTime() + 25 * HOUR_MS),
    });
    expect(nextDay.addIssueComment.mock.calls[0][1]).toContain(
      '🔴 **1 test still failing on `main`** in 2 builds since 16 Oct\n'
    );

    // the same break on another branch is posted on its own
    const otherBranch = await report({
      es,
      github: posted.github,
      failures,
      now: new Date(NOW.getTime() + 10 * HOUR_MS),
      build: { pipeline: 'kibana-on-merge', branch: '9.6' },
    });
    expect(otherBranch.commented).toHaveLength(1);
    expect(posted.addIssueComment.mock.calls[0][1]).toContain('on `9.6`');
  });

  it('posts the break once a day per run scope, so one Elasticsearch version does not hide another', async () => {
    const { es } = mockEs(brokenSince('test-1', 101, 102));
    const failures = [scoutFailure('test-1', 'shows results')];
    const forwardCompat = {
      pipeline: 'kibana-es-forward-compatibility-testing-9-dot-x',
      branch: '8.19',
    };
    const scoped = (minor: string) => ({
      ...forwardCompat,
      runScope: `es-forward-compatibility-${minor}`,
    });
    const key = (minor: string) =>
      `kibana-es-forward-compatibility-testing-9-dot-x 8.19 es-forward-compatibility-${minor}`;

    const filing = mockGithub();
    await report({ es, github: filing.github, failures, now: NOW, build: scoped('9.7') });
    const [[, filedBody]] = filing.createIssue.mock.calls;
    expect(failingPostedAt(filedBody)).toEqual({ [key('9.7')]: NOW.toISOString() });

    // the job of another Elasticsearch version finds the same break an hour later
    const later = new Date(NOW.getTime() + HOUR_MS);
    const filed = mockGithub([issue(42, filedBody)]);
    const other = await report({
      es,
      github: filed.github,
      failures,
      now: later,
      build: scoped('9.6'),
    });
    expect(other.commented).toHaveLength(1);
    expect(filed.addIssueComment.mock.calls[0][1]).toContain('with Elasticsearch 9.6');
    const [[, { body }]] = filed.editIssue.mock.calls;
    expect(failingPostedAt(body)).toEqual({
      [key('9.7')]: NOW.toISOString(),
      [key('9.6')]: later.toISOString(),
    });

    // each version still waits a day for its own next post
    const posted = mockGithub([issue(42, body)]);
    const again = await report({
      es,
      github: posted.github,
      failures,
      now: later,
      build: scoped('9.7'),
    });
    expect(posted.addIssueComment).not.toHaveBeenCalled();
    expect(again.tracked).toHaveLength(1);
  });

  it('takes a post recorded without the run scope as the last one of the scope', async () => {
    const { es } = mockEs(brokenSince('test-1', 101, 102));
    const failures = [scoutFailure('test-1', 'shows results')];
    const scopedBuild = { ...build, runScope: 'on-merge' };

    const recent = mockGithub([failingSuiteIssue(new Date(NOW.getTime() - 2 * HOUR_MS))]);
    const waiting = await report({
      es,
      github: recent.github,
      failures,
      now: NOW,
      build: scopedBuild,
    });
    expect(recent.addIssueComment).not.toHaveBeenCalled();
    expect(waiting.tracked).toHaveLength(1);

    const postedAt = new Date(NOW.getTime() - 25 * HOUR_MS);
    const old = mockGithub([failingSuiteIssue(postedAt)]);
    await report({ es, github: old.github, failures, now: NOW, build: scopedBuild });
    const [[, { body }]] = old.editIssue.mock.calls;
    expect(failingPostedAt(body)).toEqual({
      'kibana-on-merge main': postedAt.toISOString(),
      'kibana-on-merge main on-merge': NOW.toISOString(),
    });
  });

  it('records the post only once the comment is posted, so the next build posts a failed one', async () => {
    const { es } = mockEs(brokenSince('test-1', 101, 102));
    const existing = failingSuiteIssue(new Date(NOW.getTime() - 25 * HOUR_MS), {
      state: 'closed',
      state_reason: 'completed',
    });
    const { github, editIssue, addIssueComment } = mockGithub([existing]);
    addIssueComment.mockRejectedValueOnce(new Error('GitHub is down'));

    await expect(
      report({ es, github, failures: [scoutFailure('test-1', 'shows results')], now: NOW })
    ).rejects.toThrow('GitHub is down');
    // neither recorded as posted nor reopened without the comment
    expect(editIssue).not.toHaveBeenCalled();
  });

  it('adds the tests, branch and pipeline of a break to the issue, so /skip covers that branch too', async () => {
    const flakySuiteIssue = issue(
      43,
      updateIssueMetadata(
        'Flaky suite issue',
        {
          'suite.filePath': SPEC,
          'suite.title': 'Discover ES|QL mode',
          'suite.framework': 'playwright',
          'suite.testIds': ['test-0'],
          'suite.branches': ['main', '9.5'],
          'suite.pipelines': ['kibana-on-merge', 'appex-qa-stateful-kibana-scout-tests'],
          'report.generatedAt': '2026-10-15T11:00:00.000Z',
          'report.count': 3,
          'report.history': [],
        },
        FLAKY_TEST_SUITE_METADATA_PREFIX
      )
    );
    const { github, editIssue } = mockGithub([flakySuiteIssue]);

    await report({
      es: mockEs(brokenSince('test-1', 101, 102)).es,
      github,
      failures: [scoutFailure('test-1', 'shows results')],
      build: { pipeline: 'kibana-on-merge', branch: '9.6' },
      now: NOW,
    });

    const [[number, { body }]] = editIssue.mock.calls;
    expect(number).toBe(43);
    const recorded = readFlakySuiteIssueMetadata(body);
    expect(recorded?.['suite.branches']).toEqual(['main', '9.5', '9.6']);
    expect(recorded?.['suite.pipelines']).toEqual([
      'appex-qa-stateful-kibana-scout-tests',
      'kibana-on-merge',
    ]);
    expect(recorded?.['suite.testIds']).toEqual(['test-0', 'test-1']);
    // what the daily report recorded is kept
    expect(recorded?.['report.count']).toBe(3);
    expect(failingPostedAt(body)).toEqual({ 'kibana-on-merge 9.6': NOW.toISOString() });
  });

  it('reopens an issue about the suite closed lately, but leaves one closed as a duplicate alone', async () => {
    const failures = [scoutFailure('test-1', 'shows results')];
    // closed right after the last post: the reopen does not wait for the next day
    const postedAt = new Date(NOW.getTime() - 2 * HOUR_MS);
    const closed = failingSuiteIssue(postedAt, { state: 'closed', state_reason: 'completed' });
    const { github, createIssue, editIssue } = mockGithub([closed]);

    const summary = await report({
      es: mockEs(brokenSince('test-1', 101, 102)).es,
      github,
      failures,
      now: NOW,
    });

    expect(createIssue).not.toHaveBeenCalled();
    expect(editIssue).toHaveBeenCalledWith(42, expect.objectContaining({ state: 'open' }));
    expect(summary.commented).toEqual([{ filePath: SPEC, url: closed.html_url, reopened: true }]);

    const duplicate = mockGithub([{ ...closed, state_reason: 'duplicate' }]);
    const filed = await report({
      es: mockEs(brokenSince('test-1', 101, 102)).es,
      github: duplicate.github,
      failures,
      now: NOW,
    });
    expect(duplicate.editIssue).not.toHaveBeenCalled();
    expect(filed.created).toHaveLength(1);
  });

  it('waits for the next day on an issue another job reopened since it was listed', async () => {
    const postedAt = new Date(NOW.getTime() - 2 * HOUR_MS);
    const closed = failingSuiteIssue(postedAt, { state: 'closed', state_reason: 'completed' });
    const { github, getIssue, editIssue, addIssueComment } = mockGithub([closed]);
    getIssue.mockResolvedValue({ ...closed, state: 'open' });

    const summary = await report({
      es: mockEs(brokenSince('test-1', 101, 102)).es,
      github,
      failures: [scoutFailure('test-1', 'shows results')],
      now: NOW,
    });

    expect(addIssueComment).not.toHaveBeenCalled();
    expect(editIssue).not.toHaveBeenCalled();
    expect(summary.tracked).toEqual([{ filePath: SPEC, url: closed.html_url }]);
  });

  it('skips a suite whose every test has a per-test issue, but not one with a test without', async () => {
    const covered = await report({
      es: mockEs([...brokenSince('test-1', 101, 102), ...brokenSince('test-2', 101, 102)]).es,
      github: mockGithub([perTestIssue(1, 'test-1'), perTestIssue(2, 'test-2')]).github,
      failures: [scoutFailure('test-1', 'a'), scoutFailure('test-2', 'b')],
    });
    expect(covered.tracked).toHaveLength(1);
    expect(covered.created).toHaveLength(0);

    const { github, createIssue } = mockGithub([perTestIssue(1, 'test-1')]);
    const partlyCovered = await report({
      es: mockEs([...brokenSince('test-1', 101, 102), ...brokenSince('test-2', 101, 102)]).es,
      github,
      failures: [scoutFailure('test-1', 'a'), scoutFailure('test-2', 'b')],
    });
    expect(partlyCovered.created).toHaveLength(1);
    expect(createIssue.mock.calls[0][1]).toContain('Possibly related: #1.');

    // a closed per-test issue no longer tracks its test, the reporter reopens it on its own
    const closedPerTest = await report({
      es: mockEs(brokenSince('test-1', 101, 102)).es,
      github: mockGithub([{ ...perTestIssue(1, 'test-1'), state: 'closed' }]).github,
      failures: [scoutFailure('test-1', 'a')],
    });
    expect(closedPerTest.created).toHaveLength(1);
  });

  describe('replacing per-test issues', () => {
    const brokenTests = () => ({
      es: mockEs([...brokenSince('test-1', 101, 102), ...brokenSince('test-2', 101, 102)]).es,
      failures: [scoutFailure('test-1', 'a'), scoutFailure('test-2', 'b')],
      replacePerTestIssues: true,
    });

    it('files the suite issue even when every broken test has a per-test issue, and closes them as its duplicates', async () => {
      const { github, createIssue, addIssueComment, closeAsDuplicate } = mockGithub([
        perTestIssue(1, 'test-1'),
        perTestIssue(2, 'test-2'),
        perTestIssue(3, 'test-3'),
      ]);

      const summary = await report({ ...brokenTests(), github });

      expect(createIssue).toHaveBeenCalledTimes(1);
      const [, body] = createIssue.mock.calls[0];
      // next to the owners, as in a flaky suite issue
      expect(body).toContain(
        '**Owners** `@elastic/kibana-data-discovery` · Previously tracked in #1, #2.\n'
      );
      expect(body).toContain('Possibly related: #3.');
      expect(closeAsDuplicate.mock.calls).toEqual([
        [1, 1500],
        [2, 1500],
      ]);
      expect(addIssueComment.mock.calls).toEqual([
        [1, replacedIssueComment(500)],
        [2, replacedIssueComment(500)],
      ]);
      expect(summary.tracked).toEqual([]);
      expect(summary.replaced).toEqual([
        'https://github.com/elastic/appex-qa-ai/issues/1',
        'https://github.com/elastic/appex-qa-ai/issues/2',
      ]);
    });

    it('replaces them with the suite issue the break is posted on, even within the day', async () => {
      const existing = failingSuiteIssue(new Date(NOW.getTime() - 2 * HOUR_MS));
      const { github, createIssue, addIssueComment, closeAsDuplicate, editIssue } = mockGithub([
        existing,
        perTestIssue(3, 'test-1'),
      ]);

      const summary = await report({
        es: mockEs(brokenSince('test-1', 101, 102)).es,
        github,
        failures: [scoutFailure('test-1', 'shows results')],
        replacePerTestIssues: true,
        now: NOW,
      });

      expect(createIssue).not.toHaveBeenCalled();
      // the break was posted 2 hours ago, but the move is named right away
      expect(addIssueComment.mock.calls).toEqual([
        [42, expect.stringMatching(/^🔴 .*\n\nPreviously tracked in #3\.$/s)],
        [3, replacedIssueComment(42)],
      ]);
      expect(closeAsDuplicate).toHaveBeenCalledWith(3, 1042);
      expect(summary.commented).toEqual([
        { filePath: SPEC, url: existing.html_url, reopened: false },
      ]);
      expect(summary.tracked).toEqual([]);
      expect(summary.replaced).toEqual(['https://github.com/elastic/appex-qa-ai/issues/3']);
      const [[, { body }]] = editIssue.mock.calls;
      expect(body).toContain('\n\nPreviously tracked in #3.\n\n<!-- kibanaCiData');
      expect(previousIssuesOf(body)).toEqual([3]);
    });

    it('names the per-test issues it replaces in the break it posts', async () => {
      const existing = failingSuiteIssue(new Date(NOW.getTime() - 25 * HOUR_MS));
      const { github, addIssueComment, editIssue } = mockGithub([
        existing,
        perTestIssue(3, 'test-1'),
      ]);

      await report({
        es: mockEs(brokenSince('test-1', 101, 102)).es,
        github,
        failures: [scoutFailure('test-1', 'shows results')],
        replacePerTestIssues: true,
        now: NOW,
      });

      expect(addIssueComment.mock.calls).toEqual([
        [42, expect.stringMatching(/^🔴 .*\n\nPreviously tracked in #3\.$/s)],
        [3, replacedIssueComment(42)],
      ]);
      const [[, { body }]] = editIssue.mock.calls;
      expect(body).toContain('Previously tracked in #3.');
      expect(previousIssuesOf(body)).toEqual([3]);
    });

    it('lists them on the line of the owners of the issue it posts the break on', async () => {
      const existing = failingSuiteIssue(new Date(NOW.getTime() - 25 * HOUR_MS), {}, [
        'elastic/kibana-data-discovery',
      ]);
      const { github, editIssue } = mockGithub([existing, perTestIssue(3, 'test-1')]);

      await report({
        es: mockEs(brokenSince('test-1', 101, 102)).es,
        github,
        failures: [scoutFailure('test-1', 'shows results')],
        replacePerTestIssues: true,
        now: NOW,
      });

      const [[, { body }]] = editIssue.mock.calls;
      expect(body).toContain(
        '**Owners** `elastic/kibana-data-discovery` · Previously tracked in #3.\n\n|  | `kibana-on-merge` |'
      );
    });

    it('leaves the per-test issue of a skipped test open and out of the count', async () => {
      const { github, createIssue, closeAsDuplicate } = mockGithub([
        perTestIssue(1, 'test-1', { labels: [{ name: 'skipped-test' }] }),
      ]);

      await report({
        es: mockEs(brokenSince('test-1', 101, 102)).es,
        github,
        failures: [scoutFailure('test-1', 'a')],
        replacePerTestIssues: true,
      });

      expect(createIssue).toHaveBeenCalledTimes(1);
      expect(createIssue.mock.calls[0][1]).toContain('Possibly related: #1.');
      expect(closeAsDuplicate).not.toHaveBeenCalled();
    });
  });

  it('caps the issues a job files, most broken tests first', async () => {
    const files = Array.from({ length: MAX_NEW_ISSUES_PER_JOB + 1 }, (_, index) => `${index}`);
    const rows = files.flatMap((file) => brokenSince(`test-${file}`, 101, 102));
    const failures = files.map((file) =>
      scoutFailure(`test-${file}`, 'x', {
        location: `x-pack/test/scout/ui/tests/file_${file}.spec.ts`,
      })
    );
    // the last file has two broken tests, so it goes first
    rows.push(...brokenSince('test-extra', 101, 102));
    failures.push(
      scoutFailure('test-extra', 'y', {
        location: `x-pack/test/scout/ui/tests/file_${files.at(-1)}.spec.ts`,
      })
    );
    const { github, createIssue } = mockGithub();

    const summary = await report({ es: mockEs(rows).es, github, failures });

    expect(createIssue).toHaveBeenCalledTimes(MAX_NEW_ISSUES_PER_JOB);
    expect(summary.created[0].filePath).toBe(
      `x-pack/test/scout/ui/tests/file_${files.at(-1)}.spec.ts`
    );
    expect(summary.skipped).toEqual([
      `x-pack/test/scout/ui/tests/file_${MAX_NEW_ISSUES_PER_JOB - 1}.spec.ts`,
    ]);
  });

  it('files a Cypress break by the full title in its JUnit name', async () => {
    const file =
      'x-pack/solutions/security/plugins/security_solution/public/management/cypress/e2e/artifacts/event_filters.cy.ts';
    const { es } = mockEs(
      brokenSince(computeTestID(file, 'Event Filters edits a filter'), 101, 102, {
        config_path: null,
        target_mode: 'unknown',
        target_type: 'unknown',
        suite_title: 'Event Filters',
        config_category: null,
      })
    );
    const { github, createIssue } = mockGithub();

    const summary = await report({
      es,
      github,
      failures: [
        {
          ...cypressFailure,
          classname: `Security Solution Cypress.${file.replace(/\./g, '·')}`,
          // Security Solution's junit_transformer follows the full title with the test's own title
          name: 'Event Filters edits a filter edits a filter',
        },
      ],
    });

    expect(summary.created).toHaveLength(1);
    expect(createIssue.mock.calls[0][0]).toBe('Failing Cypress suite: Event Filters');
  });

  it('asks nothing when no failure has a test id', async () => {
    const { es, esql } = mockEs([]);

    const summary = await report({
      es,
      failures: [{ ...ftrFailure, classname: 'Chrome X-Pack UI Functional Tests' }],
    });

    expect(esql).not.toHaveBeenCalled();
    expect(summary).toEqual({
      created: [],
      commented: [],
      tracked: [],
      skipped: [],
      replaced: [],
    });
  });
});
