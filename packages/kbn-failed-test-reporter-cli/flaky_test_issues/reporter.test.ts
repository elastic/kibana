/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getOwningTeamsForPath } from '@kbn/code-owners';
import { ToolingLog } from '@kbn/tooling-log';
import type {
  GithubApi,
  GithubIssue,
  ListIssuesOptions,
} from '../failed_tests_reporter/github_api';
import { getIssueMetadata, updateIssueMetadata } from '../failed_tests_reporter/issue_metadata';
import { replacedIssueComment } from './replace_per_test_issues';
import {
  FLAKY_TEST_SUITE_METADATA_PREFIX,
  readFlakySuiteIssueMetadata,
  renderFlakySuiteIssueBody,
} from './issue_body';
import {
  issueLabels,
  reportFlakySuiteIssues,
  type ReportFlakySuiteIssuesOptions,
} from './reporter';
import { groupIntoSuites } from './suites';
import {
  fileWideIssue,
  flakyReport,
  flakyTest,
  GENERATED_AT,
  githubIssue,
  SUITE_PATH,
} from './test_fixtures';

// The team registry stays the real one; only the CODEOWNERS lookup is controlled
jest.mock('@kbn/code-owners', () => ({
  ...jest.requireActual('@kbn/code-owners'),
  getOwningTeamsForPath: jest.fn(),
}));

const getOwningTeamsForPathMock = getOwningTeamsForPath as jest.MockedFunction<
  typeof getOwningTeamsForPath
>;

beforeEach(() => {
  getOwningTeamsForPathMock.mockReset().mockReturnValue([]);
});

const log = new ToolingLog();
const CLOSED_SINCE = new Date('2025-09-09T09:04:41.000Z');
const TARGET_REPO = 'elastic/appex-qa-ai';
const TRACKING_REPO = 'elastic/kibana';

/** A fake API serving the listings from one set of issues. */
const createGithubApi = (issues: GithubIssue[] = []) => {
  const api = {
    getRequestCount: jest.fn(() => 0),
    listIssues: jest.fn(async ({ state }: ListIssuesOptions) =>
      issues.filter((issue) => state === 'all' || issue.state === state)
    ),
    createIssue: jest.fn(async (title: string, body: string, _labels?: string[]) => ({
      number: 900,
      id: 1900,
      html_url: 'https://github.com/elastic/kibana/issues/900',
      node_id: 'n900',
      title,
      body,
    })),
    addIssueComment: jest.fn(async (_number: number, _body: string) => {}),
    editIssue: jest.fn(
      async (_number: number, _changes: { body: string; state?: GithubIssue['state'] }) => {}
    ),
    editIssueBodyAndEnsureOpen: jest.fn(async (_number: number, _body: string) => {}),
    addIssueLabels: jest.fn(async (_number: number, _labels: string[]) => {}),
    closeAsDuplicate: jest.fn(async (_number: number, _duplicateOf: number) => {}),
  };
  return api as typeof api & GithubApi;
};

/** The tracking repository's client, serving its own issues; it must never be written to. */
const trackingRepo = (issues: GithubIssue[] = []) => ({
  github: createGithubApi(issues),
  repo: TRACKING_REPO,
});

const run = (
  github: ReturnType<typeof createGithubApi>,
  overrides: Partial<ReportFlakySuiteIssuesOptions> & Pick<ReportFlakySuiteIssuesOptions, 'report'>
) =>
  reportFlakySuiteIssues({
    github,
    log,
    githubRepo: TARGET_REPO,
    closedSince: CLOSED_SINCE,
    maxNewIssues: 10,
    recentFailureHours: 24,
    omitSkippedTests: true,
    updateIssues: true,
    commentCooldownDays: 3,
    reopenGraceHours: 24,
    replacePerTestIssues: false,
    dryRun: false,
    ...overrides,
  });

/** A suite issue as this reporter files it, from an older report generated at `filedAt`. */
const suiteIssue = (
  number: number,
  overrides: Partial<GithubIssue> = {},
  filedAt = new Date('2026-09-01T09:00:00.000Z')
) => {
  const report = flakyReport([flakyTest({ builds: 400, failedBuilds: 30 })]);
  const [suite] = groupIntoSuites(report.flaky);
  return githubIssue({
    number,
    title: 'Flaky Scout UI suite: Default status alert',
    body: renderFlakySuiteIssueBody(suite, { report: { ...report, generatedAt: filedAt } }),
    ...overrides,
  });
};

/** A per-test issue as `report_failed_tests` files it for a Scout test of the suite. */
const scoutTestIssue = (number: number, testId: string, overrides: Partial<GithubIssue> = {}) =>
  githubIssue({
    number,
    title: `Failing test: Suite - test ${testId}`,
    body: updateIssueMetadata(`| Test ID | ${testId} |\n| Location | ${SUITE_PATH} |`, {
      'test.class': 'Suite',
      'test.name': `test ${testId}`,
      'test.type': 'scout',
    }),
    ...overrides,
  });

/** An issue about another test that happens to name the suite's file. */
const fileMention = (number: number) =>
  githubIssue({
    number,
    title: 'Failing test: other - test',
    body: `| Location | ${SUITE_PATH} |`,
  });

/** The report entry the per-test issues are about. */
const trackedTest = (overrides: Parameters<typeof flakyTest>[0] = {}) =>
  flakyTest({ testId: 'pw-1', ...overrides });

/** A flaky test whose newest failure on its branch is at `lastFailedAt`. */
const lastFailed = (lastFailedAt: string, overrides: Parameters<typeof flakyTest>[0] = {}) =>
  flakyTest({
    ...overrides,
    byBranch: [{ ...flakyTest().byBranch[0], lastFailedAt: new Date(lastFailedAt) }],
  });

/** The issues a suite issue's body lists as previously tracking it. */
const previousIssuesOf = (body: string): number[] | undefined =>
  getIssueMetadata(body, 'suite.previousIssues', undefined, FLAKY_TEST_SUITE_METADATA_PREFIX);

const expectNoWrites = (github: ReturnType<typeof createGithubApi>) => {
  expect(github.createIssue).not.toHaveBeenCalled();
  expect(github.addIssueComment).not.toHaveBeenCalled();
  expect(github.editIssue).not.toHaveBeenCalled();
  expect(github.editIssueBodyAndEnsureOpen).not.toHaveBeenCalled();
  expect(github.addIssueLabels).not.toHaveBeenCalled();
  expect(github.closeAsDuplicate).not.toHaveBeenCalled();
};

describe('reportFlakySuiteIssues', () => {
  const sevenPRs = [1, 2, 3, 4, 5, 6, 7];
  const prTest = (
    testId: string,
    branches: number[],
    skipped = false,
    lastFailedAt = GENERATED_AT
  ) => ({
    ...flakyTest({ testId, title: testId, byBranch: [], flakiestBranch: undefined }),
    pullRequestFailures: {
      headRefs: branches.map((id) => `owner:branch-${id}`),
      freshHeadRefs: branches.slice(0, 2).map((id) => `owner:branch-${id}`),
      targetBranches: ['main'],
      lastFailedAt,
      skipped,
    },
  });
  const prReport = (...tests: ReturnType<typeof flakyTest>[]) => {
    const report = flakyReport(tests);
    report.thresholds.minFailedPRs = 7;
    report.thresholds.prLookbackDays = 5;
    return report;
  };

  it('files one issue for seven distinct PRs across tests without branch failures', async () => {
    const github = createGithubApi();
    const report = prReport(prTest('a', [1, 2, 3]), prTest('b', [3, 4, 5, 6, 7]));
    const summary = await run(github, { report });
    expect(summary.counts.created).toBe(1);
    expect(github.createIssue).toHaveBeenCalledTimes(1);
    const body = github.createIssue.mock.calls[0][1];
    expect(body).toContain('**7 distinct PRs** over the last 5 days.');
    expect(body).toContain('In 4 of those PRs, the merge base was at most 24 hours old');
    expect(body).toContain('No failure messages were recorded for this suite.');
    expect(readFlakySuiteIssueMetadata(body)).toMatchObject({
      'suite.testIds': ['a', 'b'],
      'suite.branches': ['main'],
      'suite.pipelines': ['kibana-pull-request'],
    });
  });

  it('ranks errors by distinct qualifying PRs and links the latest contributing job', async () => {
    const github = createGithubApi();
    const [error] = flakyTest().errors;
    const example = (testId: string, ids: number[], day: number) => {
      const test = prTest(testId, ids);
      const shared = {
        ...error,
        message: `timeout on ${testId}`,
        branches: ids.map((id) => `owner:branch-${id}`),
        lastFailedAt: new Date(`2026-09-0${day}T08:00:00Z`),
        lastFailedBuildUrl: `https://buildkite.com/elastic/kibana-pull-request/builds/1000${day}`,
        lastFailedJobId: `job-${testId}`,
      };
      return {
        ...test,
        errors: [{ ...shared, message: 'unrelated newer failure', lastFailedAt: GENERATED_AT }],
        pullRequestFailures: {
          ...test.pullRequestFailures,
          errors: [
            { ...shared, key: 'once', branches: ['owner:branch-3'], message: 'one PR' },
            shared,
          ],
        },
      };
    };
    const report = prReport(example('a', [1, 2, 3], 8), example('b', [3, 4, 5, 6, 7], 9));
    await run(github, { report });
    const body = github.createIssue.mock.calls[0][1];
    expect(body).toContain(
      '### Errors\n\n**Seen in 7 different PRs** · Latest: ' +
        '[kibana-pull-request #10009](https://buildkite.com/elastic/kibana-pull-request/builds/10009#job-b), 9 Sep.'
    );
    expect(body).toContain('timeout on b');
    expect(body).toContain('<summary>1 more error</summary>\n\n**Seen in 1 PR**');
    expect(body).not.toContain('unrelated newer failure');
    expect(body).not.toContain('were excluded');
  });

  it('keeps additional branch errors and shows a shared error once when both rules qualify', async () => {
    const github = createGithubApi();
    const test = prTest('a', sevenPRs);
    const [error] = test.errors;
    const report = prReport(
      {
        ...test,
        pullRequestFailures: {
          ...test.pullRequestFailures,
          errors: [
            { ...error, branches: test.pullRequestFailures.headRefs, message: 'shared timeout' },
          ],
        },
      },
      flakyTest({ errors: [error, { ...error, key: 'other', message: 'branch failure' }] })
    );
    await run(github, { report });
    const body = github.createIssue.mock.calls[0][1];
    expect(body).toContain('shared timeout');
    expect(body).toContain('branch failure');
    expect(body).toContain('<summary>1 more error</summary>');
    expect(body).not.toContain('were excluded');
  });

  it('uses qualifying PR failures for comments and reopens after the grace period', async () => {
    const report = prReport(prTest('a', sevenPRs));
    for (const state of ['open', 'closed'] as const) {
      const github = createGithubApi([
        suiteIssue(42, { state, closed_at: '2026-09-06T09:00:00Z' }),
      ]);
      const summary = await run(github, { report });
      expect(summary.actions).toMatchObject([{ action: 'updated', reopened: state === 'closed' }]);
      expect(github.createIssue).not.toHaveBeenCalled();
      expect(github.addIssueComment.mock.calls[0][1]).toContain(
        '**7 distinct PRs** over the last 5 days. In 2 of those PRs'
      );
    }
    const github = createGithubApi([
      suiteIssue(42, { state: 'closed', closed_at: '2026-09-09T01:00:00Z' }),
    ]);
    await run(github, { report });
    expectNoWrites(github);
  });

  it('rechecks the threshold after omissions and keeps independent branch qualifications', async () => {
    const github = createGithubApi();
    const report = prReport(prTest('a', [1, 2, 3, 4, 5, 6]), prTest('b', [7], true));
    const summary = await run(github, { report });
    expect(summary.actions).toMatchObject([{ action: 'skipped', reason: 'below-pr-threshold' }]);
    expectNoWrites(github);
    report.flaky.push(flakyTest());
    await run(github, { report });
    expect(github.createIssue).toHaveBeenCalledTimes(1);
    expect(github.createIssue.mock.calls[0][1]).not.toContain('distinct PRs');
  });

  it('rechecks distinct PRs with a recent merge base after excluding skipped tests', async () => {
    const github = createGithubApi();
    const test = prTest('a', sevenPRs);
    test.pullRequestFailures.freshHeadRefs = ['owner:branch-1'];
    const report = prReport(test, prTest('b', [1, 2], true));
    await run(github, { report });
    expectNoWrites(github);
    await run(github, { report, omitSkippedTests: false });
    expect(github.createIssue.mock.calls[0][1]).toContain('In 2 of those PRs');
  });

  it('does not refresh an issue when the only recent PR failure was skipped', async () => {
    const github = createGithubApi([suiteIssue(42)]);
    const report = prReport(
      prTest('a', sevenPRs, false, new Date('2026-09-06T09:00:00Z')),
      prTest('b', [8], true)
    );
    await run(github, { report });
    expectNoWrites(github);
    await run(github, { report, omitSkippedTests: false });
    expect(github.addIssueComment.mock.calls[0][1]).toContain('**8 distinct PRs**');
  });

  it('shares the issue cap and deduplicates suites that qualify both ways', async () => {
    const github = createGithubApi();
    const report = prReport(flakyTest(), prTest('a', sevenPRs), {
      ...prTest('b', [8, 9, 10, 11, 12, 13, 14]),
      suiteTitle: 'Other',
    });
    const summary = await run(github, { report, maxNewIssues: 1 });
    expect(summary.actions).toMatchObject([
      { action: 'created' },
      { action: 'skipped', reason: 'max-new-issues' },
    ]);
    expect(github.createIssue).toHaveBeenCalledTimes(1);
    expect(github.createIssue.mock.calls[0][1]).toContain('**7 distinct PRs**');
  });

  it('lists every open failed-test issue and the closed ones updated since the horizon', async () => {
    const github = createGithubApi([
      githubIssue({ number: 1, state: 'open' }),
      githubIssue({ number: 2, state: 'closed' }),
    ]);

    const summary = await run(github, { report: flakyReport([]) });

    expect(github.listIssues).toHaveBeenNthCalledWith(1, {
      state: 'open',
      labels: ['failed-test'],
    });
    expect(github.listIssues).toHaveBeenNthCalledWith(2, {
      state: 'closed',
      labels: ['failed-test'],
      since: CLOSED_SINCE,
      sort: 'updated',
      direction: 'asc',
    });
    expect(summary).toEqual({
      generatedAt: GENERATED_AT,
      dryRun: false,
      githubRepo: TARGET_REPO,
      suites: 0,
      omittedTests: 0,
      issues: { open: 1, closed: 1, closedSince: CLOSED_SINCE },
      counts: { created: 0, updated: 0, skipped: 0, failed: 0 },
      actions: [],
    });
  });

  describe('suites without an issue', () => {
    it('creates a suite issue, linking issues that only mention the file', async () => {
      const github = createGithubApi([fileMention(7)]);

      const summary = await run(github, { report: flakyReport([flakyTest()]) });

      expect(github.createIssue).toHaveBeenCalledTimes(1);
      const [title, body, labels] = github.createIssue.mock.calls[0];
      expect(title).toBe('Flaky Scout UI suite: Default status alert');
      expect(body).toContain('Possibly related: #7.');
      expect(readFlakySuiteIssueMetadata(body)?.['suite.filePath']).toBe(SUITE_PATH);
      // 49 failed builds on `main`
      expect(labels).toEqual(['failed-test', 'impact:high']);
      expect(summary.counts.created).toBe(1);
      expect(summary.actions).toEqual([
        {
          action: 'created',
          filePath: SUITE_PATH,
          suiteTitle: 'Default status alert',
          issue: {
            number: 900,
            url: 'https://github.com/elastic/kibana/issues/900',
            title,
            state: 'open',
          },
        },
      ]);
    });

    it('files one issue per describe block of a file', async () => {
      const github = createGithubApi();
      const report = flakyReport([
        flakyTest({ testId: 'a', suiteTitle: 'first describe', failedBuilds: 9 }),
        flakyTest({ testId: 'b', suiteTitle: 'second describe', failedBuilds: 40 }),
      ]);

      const summary = await run(github, { report });

      expect(github.createIssue).toHaveBeenCalledTimes(2);
      expect(github.createIssue.mock.calls.map(([title]) => title)).toEqual([
        'Flaky Scout UI suite: second describe',
        'Flaky Scout UI suite: first describe',
      ]);
      expect(summary.actions.map(({ suiteTitle }) => suiteTitle)).toEqual([
        'second describe',
        'first describe',
      ]);
    });

    it('lets an issue filed for the untitled tests of a file cover its describe blocks in the same run', async () => {
      const github = createGithubApi();
      const report = flakyReport([
        flakyTest({
          testId: 'top',
          title: 'top-level test',
          suiteTitle: undefined,
          failedBuilds: 40,
        }),
        flakyTest({ testId: 'in-a', title: 'nested test', suiteTitle: 'A', failedBuilds: 9 }),
      ]);

      const summary = await run(github, { report });

      // the untitled suite's issue is about the whole file, as on the next run
      expect(github.createIssue).toHaveBeenCalledTimes(1);
      expect(summary.actions.map(({ action, suiteTitle }) => [action, suiteTitle])).toEqual([
        ['created', undefined],
        ['skipped', 'A'],
      ]);
      expect(summary.actions[1]).toMatchObject({
        reason: 'tracked',
        issue: { number: 900 },
        match: 'suite',
      });
    });

    it('creates at most --max-new-issues, worst suites first, and skips the rest', async () => {
      const github = createGithubApi();
      const report = flakyReport([
        flakyTest({ testId: 'low', filePath: 'low.spec.ts', failedBuilds: 2 }),
        flakyTest({ testId: 'high', filePath: 'high.spec.ts', failedBuilds: 40 }),
        flakyTest({ testId: 'mid', filePath: 'mid.spec.ts', failedBuilds: 10 }),
      ]);

      const summary = await run(github, { report, maxNewIssues: 2 });

      expect(github.createIssue).toHaveBeenCalledTimes(2);
      expect(summary.actions.map(({ action, filePath }) => [action, filePath])).toEqual([
        ['created', 'high.spec.ts'],
        ['created', 'mid.spec.ts'],
        ['skipped', 'low.spec.ts'],
      ]);
      expect(summary.actions[2]).toMatchObject({ reason: 'max-new-issues' });
    });

    it('warns that the suites --max-new-issues left out only get an issue once they fail again', async () => {
      const warning = jest.spyOn(log, 'warning');
      const report = flakyReport([
        flakyTest({ testId: 'a', filePath: 'a.spec.ts', failedBuilds: 40 }),
        flakyTest({ testId: 'b', filePath: 'b.spec.ts', failedBuilds: 10 }),
      ]);

      await run(createGithubApi(), { report, maxNewIssues: 1 });
      expect(warning).toHaveBeenCalledWith(expect.stringContaining('1 suites got no issue'));

      warning.mockClear();
      await run(createGithubApi(), { report, maxNewIssues: 1, recentFailureHours: 0 });
      expect(warning).not.toHaveBeenCalled();
      warning.mockRestore();
    });

    describe('that last failed a while ago', () => {
      // The report window ends at 09:04:41 on 2026-09-09
      const STALE = '2026-09-08T09:00:00.000Z';
      const JUST_RECENT = '2026-09-08T09:04:41.000Z';

      it('files no issue for a suite that last failed more than --recent-failure-hours before the report, without spending a slot on it', async () => {
        const github = createGithubApi();
        const report = flakyReport([
          lastFailed(STALE, { testId: 'stale', filePath: 'stale.spec.ts', failedBuilds: 40 }),
          flakyTest({ testId: 'recent', filePath: 'recent.spec.ts', failedBuilds: 10 }),
        ]);

        const summary = await run(github, { report, maxNewIssues: 1 });

        expect(github.createIssue).toHaveBeenCalledTimes(1);
        expect(summary.actions).toEqual([
          {
            action: 'skipped',
            filePath: 'stale.spec.ts',
            suiteTitle: 'Default status alert',
            reason: 'no-recent-failure',
            lastFailedAt: new Date(STALE),
          },
          expect.objectContaining({ action: 'created', filePath: 'recent.spec.ts' }),
        ]);
      });

      it('files it when the failure is --recent-failure-hours old to the second', async () => {
        const github = createGithubApi();

        const summary = await run(github, { report: flakyReport([lastFailed(JUST_RECENT)]) });

        expect(summary.counts).toMatchObject({ created: 1, skipped: 0 });
      });

      it('goes by the newest failure of its tests', async () => {
        const github = createGithubApi();
        const report = flakyReport([
          lastFailed(STALE, { testId: 'stale' }),
          flakyTest({ testId: 'recent', title: 'another test' }),
        ]);

        const summary = await run(github, { report });

        expect(summary.counts).toMatchObject({ created: 1, skipped: 0 });
      });

      it('files it whenever it last failed with --recent-failure-hours 0', async () => {
        const github = createGithubApi();

        const summary = await run(github, {
          report: flakyReport([lastFailed(STALE)]),
          recentFailureHours: 0,
        });

        expect(summary.counts).toMatchObject({ created: 1, skipped: 0 });
      });

      it('still refreshes the issue the suite already has', async () => {
        const github = createGithubApi([suiteIssue(42)]);

        const summary = await run(github, { report: flakyReport([lastFailed(STALE)]) });

        expect(github.createIssue).not.toHaveBeenCalled();
        expect(summary.actions[0]).toMatchObject({ action: 'updated', issue: { number: 42 } });
      });
    });

    it('records a failed creation and carries on with the next suite', async () => {
      const github = createGithubApi();
      github.createIssue.mockRejectedValueOnce(new Error('422 Validation Failed'));
      const report = flakyReport([
        flakyTest({ testId: 'a', filePath: 'a.spec.ts', failedBuilds: 40 }),
        flakyTest({ testId: 'b', filePath: 'b.spec.ts', failedBuilds: 10 }),
      ]);

      const summary = await run(github, { report });

      expect(summary.counts).toMatchObject({ created: 1, failed: 1 });
      expect(summary.actions[0]).toEqual({
        action: 'failed',
        filePath: 'a.spec.ts',
        suiteTitle: 'Default status alert',
        attempted: 'create',
        error: '422 Validation Failed',
      });
    });
  });

  describe('suites with an issue in the target repository', () => {
    it('skips a suite that has an open suite issue when issue updates are off', async () => {
      const issue = suiteIssue(42);
      const github = createGithubApi([issue]);

      const summary = await run(github, {
        report: flakyReport([flakyTest()]),
        updateIssues: false,
      });

      expectNoWrites(github);
      expect(summary.actions).toEqual([
        {
          action: 'skipped',
          filePath: SUITE_PATH,
          suiteTitle: 'Default status alert',
          reason: 'tracked',
          issue: { number: 42, url: issue.html_url, title: issue.title, state: 'open' },
          match: 'suite',
        },
      ]);
    });

    it('skips a suite whose suite issue is closed rather than filing a second one', async () => {
      const github = createGithubApi([suiteIssue(42, { state: 'closed' })]);

      const summary = await run(github, { report: flakyReport([flakyTest()]) });

      expectNoWrites(github);
      expect(summary.actions[0]).toMatchObject({
        action: 'skipped',
        reason: 'tracked',
        issue: { number: 42, state: 'closed' },
        match: 'suite',
      });
    });

    it('skips only the describe block a suite issue is about, unless it is about the whole file', async () => {
      // `suiteIssue` is about the fixture's `Default status alert` describe
      const fileWide = fileWideIssue(44, { state: 'closed' });
      const github = createGithubApi([suiteIssue(42), fileWide]);
      const report = flakyReport([
        flakyTest({ testId: 'a', failedBuilds: 40 }),
        flakyTest({ testId: 'b', suiteTitle: 'another describe', failedBuilds: 9 }),
      ]);

      const summary = await run(github, { report, updateIssues: false });

      expect(github.createIssue).not.toHaveBeenCalled();
      expect(
        summary.actions.map((action) => [
          action.suiteTitle,
          action.action === 'skipped' ? action.issue?.number : undefined,
        ])
      ).toEqual([
        ['Default status alert', 42],
        ['another describe', 44],
      ]);
    });

    it('skips a suite one of whose tests has a per-test issue', async () => {
      const github = createGithubApi([scoutTestIssue(43, 'pw-1')]);

      const summary = await run(github, { report: flakyReport([trackedTest()]) });

      expectNoWrites(github);
      expect(summary.actions[0]).toMatchObject({
        action: 'skipped',
        reason: 'tracked',
        issue: { number: 43 },
        match: 'test',
      });
    });

    it('files the issue when only some of its tests have an issue, linking those', async () => {
      const github = createGithubApi([scoutTestIssue(43, 'pw-1')]);
      const report = flakyReport([
        trackedTest(),
        flakyTest({ testId: 'pw-2', title: 'another test' }),
      ]);

      const summary = await run(github, { report });

      expect(summary.actions[0]).toMatchObject({ action: 'created' });
      const [, body] = github.createIssue.mock.calls[0];
      expect(body).toContain('Possibly related: #43.');
    });

    it('records the strongest open match over a stronger closed one', async () => {
      const github = createGithubApi([
        suiteIssue(42, { state: 'closed' }),
        scoutTestIssue(43, 'pw-1'),
      ]);

      const summary = await run(github, { report: flakyReport([trackedTest()]) });

      expect(summary.actions[0]).toMatchObject({
        reason: 'tracked',
        issue: { number: 43, state: 'open' },
        match: 'test',
      });
    });
  });

  describe('issues closed before the test failed again', () => {
    // The fixture's newest failure is at 06:12 on 2026-09-09
    const closedBefore = { state: 'closed' as const, closed_at: '2026-09-05T00:00:00Z' };
    const closedAfter = { state: 'closed' as const, closed_at: '2026-09-09T08:00:00Z' };
    // 18 hours before the newest failure, e.g. by the merge of a fix that build didn't have yet
    const closedWithinGrace = { state: 'closed' as const, closed_at: '2026-09-08T12:00:00Z' };

    it('files a suite issue over a per-test issue closed before the test failed again, linking it', async () => {
      const previous = scoutTestIssue(43, 'pw-1', closedBefore);
      const github = createGithubApi([previous]);

      const summary = await run(github, { report: flakyReport([trackedTest()]) });

      expect(github.createIssue).toHaveBeenCalledTimes(1);
      const [, body] = github.createIssue.mock.calls[0];
      expect(body).toContain(' · Previously tracked in #43.\n\n### By branch');
      expect(body).not.toContain('Possibly related');
      expect(summary.actions).toEqual([
        {
          action: 'created',
          filePath: SUITE_PATH,
          suiteTitle: 'Default status alert',
          issue: expect.objectContaining({ number: 900 }),
          supersedes: [
            { number: 43, url: previous.html_url, title: previous.title, state: 'closed' },
          ],
        },
      ]);
    });

    it('keeps counting a per-test issue closed after the test last failed, or at an unknown time', async () => {
      const after = createGithubApi([scoutTestIssue(43, 'pw-1', closedAfter)]);
      const unknown = createGithubApi([scoutTestIssue(43, 'pw-1', { state: 'closed' })]);

      const summaries = [
        await run(after, { report: flakyReport([trackedTest()]) }),
        await run(unknown, { report: flakyReport([trackedTest()]) }),
      ];

      expectNoWrites(after);
      expectNoWrites(unknown);
      for (const summary of summaries) {
        expect(summary.actions[0]).toMatchObject({
          action: 'skipped',
          reason: 'tracked',
          issue: { number: 43, state: 'closed' },
        });
      }
    });

    it('judges each per-test issue by the failures of its own test', async () => {
      // pw-1 last failed before its issue was closed, pw-2 after
      const quietSince = new Date('2026-09-03T00:00:00.000Z');
      const [branch] = flakyTest().byBranch;
      const report = flakyReport([
        trackedTest({
          byBranch: [{ ...branch, lastFailedAt: quietSince }],
          lastFailedAt: quietSince,
        }),
        flakyTest({ testId: 'pw-2', title: 'another test' }),
      ]);
      const github = createGithubApi([
        scoutTestIssue(43, 'pw-1', closedBefore),
        scoutTestIssue(44, 'pw-2', closedBefore),
      ]);

      const summary = await run(github, { report });

      expect(summary.actions[0]).toMatchObject({
        action: 'created',
        supersedes: [expect.objectContaining({ number: 44 })],
      });
      const [, body] = github.createIssue.mock.calls[0];
      expect(body).toContain(' · Previously tracked in #44.\n\n### By branch');
      expect(body).toContain('Possibly related: #43.');
    });

    it('gives a describe block its own issue over a file-wide issue closed before it failed again', async () => {
      const github = createGithubApi([fileWideIssue(44, closedBefore)]);

      const summary = await run(github, { report: flakyReport([flakyTest()]) });

      expect(summary.actions[0]).toMatchObject({
        action: 'created',
        suiteTitle: 'Default status alert',
        supersedes: [expect.objectContaining({ number: 44, state: 'closed' })],
      });
    });

    it("reopens the suite's own closed issue rather than superseding it, and keeps it tracked with updates off", async () => {
      const refreshed = createGithubApi([suiteIssue(42, closedBefore)]);
      const frozen = createGithubApi([suiteIssue(42, closedBefore)]);

      const refreshedSummary = await run(refreshed, { report: flakyReport([flakyTest()]) });
      const frozenSummary = await run(frozen, {
        report: flakyReport([flakyTest()]),
        updateIssues: false,
      });

      expect(refreshed.createIssue).not.toHaveBeenCalled();
      expect(refreshed.editIssue).toHaveBeenCalledWith(42, {
        body: expect.any(String),
        state: 'open',
      });
      expect(refreshedSummary.actions[0]).toMatchObject({ action: 'updated', reopened: true });
      expectNoWrites(frozen);
      expect(frozenSummary.actions[0]).toMatchObject({
        action: 'skipped',
        reason: 'tracked',
        issue: { number: 42, state: 'closed' },
      });
    });

    it("reopens the suite's own closed issue even when one of its tests has an open per-test issue", async () => {
      // CI failures of the test are counted on the suite issue, closed or not
      const github = createGithubApi([
        suiteIssue(42, closedBefore),
        scoutTestIssue(43, flakyTest().testId),
      ]);

      const summary = await run(github, { report: flakyReport([flakyTest()]) });

      expect(github.createIssue).not.toHaveBeenCalled();
      expect(github.editIssue).toHaveBeenCalledWith(42, {
        body: expect.any(String),
        state: 'open',
      });
      expect(summary.actions[0]).toMatchObject({
        action: 'updated',
        reopened: true,
        issue: { number: 42 },
      });
    });

    it("keeps the suite's own issue closed when the suite only failed within --reopen-grace-hours of the close", async () => {
      const kept = createGithubApi([suiteIssue(42, closedWithinGrace)]);
      const reopened = createGithubApi([suiteIssue(42, closedWithinGrace)]);
      const info = jest.spyOn(log, 'info');

      const keptSummary = await run(kept, { report: flakyReport([flakyTest()]) });
      const reopenedSummary = await run(reopened, {
        report: flakyReport([flakyTest()]),
        reopenGraceHours: 12,
      });

      expectNoWrites(kept);
      expect(keptSummary.actions[0]).toMatchObject({
        action: 'skipped',
        reason: 'tracked',
        issue: { number: 42, state: 'closed' },
      });
      expect(info).toHaveBeenCalledWith(
        expect.stringContaining('keep #42 closed, the suite only failed in the 24 hours after')
      );
      expect(reopened.editIssue).toHaveBeenCalledWith(42, {
        body: expect.any(String),
        state: 'open',
      });
      expect(reopenedSummary.actions[0]).toMatchObject({ action: 'updated', reopened: true });
      info.mockRestore();
    });

    it('keeps counting a per-test issue whose test only failed within --reopen-grace-hours of the close', async () => {
      const kept = createGithubApi([scoutTestIssue(43, 'pw-1', closedWithinGrace)]);
      const superseded = createGithubApi([scoutTestIssue(43, 'pw-1', closedWithinGrace)]);

      const keptSummary = await run(kept, { report: flakyReport([trackedTest()]) });
      const supersededSummary = await run(superseded, {
        report: flakyReport([trackedTest()]),
        reopenGraceHours: 12,
      });

      expectNoWrites(kept);
      expect(keptSummary.actions[0]).toMatchObject({
        action: 'skipped',
        reason: 'tracked',
        issue: { number: 43, state: 'closed' },
      });
      expect(supersededSummary.actions[0]).toMatchObject({
        action: 'created',
        supersedes: [expect.objectContaining({ number: 43 })],
      });
    });
  });

  describe('replacing per-test issues', () => {
    const replacing = { replacePerTestIssues: true };

    it('files the suite issue over open per-test issues, and closes them as its duplicates', async () => {
      const perTest = scoutTestIssue(43, 'pw-1');
      const github = createGithubApi([perTest, fileMention(7)]);

      const summary = await run(github, { report: flakyReport([trackedTest()]), ...replacing });

      const [, body] = github.createIssue.mock.calls[0];
      expect(body).toContain(' · Previously tracked in #43.\n\n### By branch');
      expect(body).toContain('Possibly related: #7.');
      expect(github.closeAsDuplicate).toHaveBeenCalledTimes(1);
      expect(github.closeAsDuplicate).toHaveBeenCalledWith(43, 1900);
      expect(github.addIssueComment).toHaveBeenCalledWith(
        43,
        'Now tracked in #900, together with the other tests of its suite. New failures will be ' +
          'reported there, so this issue is closed as a duplicate.'
      );
      // closed first: the failed-test Slack alert and investigator skip comments on closed issues
      expect(github.closeAsDuplicate.mock.invocationCallOrder[0]).toBeLessThan(
        github.addIssueComment.mock.invocationCallOrder[0]
      );
      expect(summary.actions).toEqual([
        {
          action: 'created',
          filePath: SUITE_PATH,
          suiteTitle: 'Default status alert',
          issue: expect.objectContaining({ number: 900 }),
          replaced: [{ number: 43, url: perTest.html_url, title: perTest.title, state: 'closed' }],
        },
      ]);
    });

    it('replaces the per-test issues of its tests with the suite issue it refreshes', async () => {
      const github = createGithubApi([suiteIssue(42), scoutTestIssue(43, 'pw-1')]);

      const summary = await run(github, { report: flakyReport([trackedTest()]), ...replacing });

      expect(github.createIssue).not.toHaveBeenCalled();
      expect(github.closeAsDuplicate).toHaveBeenCalledWith(43, 1042);
      // the body lists it at the end of the line under its tests, the comment of this refresh names it
      const [[, { body }]] = github.editIssue.mock.calls;
      expect(body).toContain(
        '\n\n**Owners** `elastic/obs-signals-logs-team` · Previously tracked in #43.\n\n### By branch\n\n'
      );
      expect(previousIssuesOf(body)).toEqual([43]);
      expect(github.addIssueComment.mock.calls).toEqual([
        [42, expect.stringMatching(/\n\nPreviously tracked in #43\.$/)],
        [43, replacedIssueComment(42)],
      ]);
      expect(summary.actions[0]).toMatchObject({
        action: 'updated',
        issue: { number: 42 },
        replaced: [{ number: 43, state: 'closed' }],
      });
    });

    it('adds the per-test issues it replaces to the line of those its body already lists', async () => {
      const filed = suiteIssue(42);
      const github = createGithubApi([
        {
          ...filed,
          body: filed.body.replace(
            '\n\n### By branch',
            ' · Previously tracked in #40.\n\n### By branch'
          ),
        },
        scoutTestIssue(43, 'pw-1'),
      ]);

      await run(github, { report: flakyReport([trackedTest()]), ...replacing });

      const [[, { body }]] = github.editIssue.mock.calls;
      expect(body).toContain('` · Previously tracked in #40, #43.\n\n### By branch\n\n');
      expect(body.match(/Previously tracked in/g)).toHaveLength(1);
      expect(previousIssuesOf(body)).toEqual([40, 43]);
    });

    it('lists them in a paragraph of their own under tests without a line of owners', async () => {
      const filed = suiteIssue(42);
      const github = createGithubApi([
        { ...filed, body: filed.body.replace(/\n\n\*\*Owners\*\*[^\n]*/, '') },
        scoutTestIssue(43, 'pw-1'),
      ]);

      await run(github, { report: flakyReport([trackedTest()]), ...replacing });

      const [[, { body }]] = github.editIssue.mock.calls;
      // after the table of its tests, which a line cannot join
      expect(body).toContain(
        '· `kibana-on-merge` |\n\nPreviously tracked in #43.\n\n### By branch\n\n'
      );
    });

    it('names a per-test issue it replaces in a comment right away, even when none is due', async () => {
      // filed the day before: no comment is due yet
      const github = createGithubApi([
        suiteIssue(42, {}, new Date('2026-09-08T09:00:00.000Z')),
        scoutTestIssue(43, 'pw-1'),
      ]);

      const summary = await run(github, { report: flakyReport([trackedTest()]), ...replacing });

      expect(github.addIssueComment.mock.calls).toEqual([
        [42, expect.stringMatching(/\n\nPreviously tracked in #43\.$/)],
        [43, replacedIssueComment(42)],
      ]);
      expect(summary.actions[0]).toMatchObject({ action: 'updated', commented: true });
      // the comment restarts the cooldown
      const [[, { body }]] = github.editIssue.mock.calls;
      expect(previousIssuesOf(body)).toEqual([43]);
      expect(readFlakySuiteIssueMetadata(body)?.['report.commentedAt']).toBe(
        GENERATED_AT.toISOString()
      );
    });

    it('names a per-test issue in the next run when the comment naming it fails', async () => {
      const github = createGithubApi([
        suiteIssue(42, {}, new Date('2026-09-08T09:00:00.000Z')),
        scoutTestIssue(43, 'pw-1'),
      ]);
      github.addIssueComment.mockRejectedValueOnce(new Error('502 Bad Gateway'));
      const report = flakyReport([trackedTest()]);

      await run(github, { report, ...replacing });

      // the body already lists it, but the per-test issue is left open
      const [[, { body }]] = github.editIssue.mock.calls;
      expect(previousIssuesOf(body)).toEqual([43]);
      expect(github.closeAsDuplicate).not.toHaveBeenCalled();

      // the next day, no comment is due, but one names it before it is closed
      const next = createGithubApi([suiteIssue(42, { body }), scoutTestIssue(43, 'pw-1')]);
      await run(next, {
        report: { ...report, generatedAt: new Date('2026-09-10T09:04:41.000Z') },
        ...replacing,
      });

      expect(next.addIssueComment.mock.calls).toEqual([
        [42, expect.stringMatching(/\n\nPreviously tracked in #43\.$/)],
        [43, replacedIssueComment(42)],
      ]);
      expect(next.closeAsDuplicate).toHaveBeenCalledWith(43, 1042);
    });

    it('closes the Cypress per-test issue of a flaky test, whose name repeats the test title', async () => {
      const filePath =
        'x-pack/solutions/security/test/security_solution_cypress/e2e/timeline.cy.ts';
      const cypressTestIssue = (number: number, name: string) => {
        const className = `Security Solution Cypress.${filePath.replace(/\./g, '·')}`;
        return githubIssue({
          number,
          title: `Failing test: ${className} - ${name}`,
          body: updateIssueMetadata('A test failed on a tracked branch', {
            'test.class': className,
            'test.name': name,
          }),
        });
      };
      const hook = '"before each" hook for "opens"';
      const github = createGithubApi([
        cypressTestIssue(43, 'Timeline opens opens'),
        cypressTestIssue(44, `Timeline ${hook} ${hook}`),
      ]);

      const summary = await run(github, {
        report: flakyReport([
          flakyTest({ framework: 'cypress', filePath, suiteTitle: 'Timeline', title: 'opens' }),
        ]),
        ...replacing,
      });

      const [title, body] = github.createIssue.mock.calls[0];
      expect(title).toBe('Flaky Cypress suite: Timeline');
      expect(body).toContain(' · Previously tracked in #43.\n\n### By branch');
      // the hook's issue is about another failure: it stays open
      expect(body).toContain('Possibly related: #44.');
      expect(github.closeAsDuplicate.mock.calls).toEqual([[43, 1900]]);
      expect(github.addIssueComment.mock.calls).toEqual([[43, replacedIssueComment(900)]]);
      expect(summary.actions[0]).toMatchObject({
        action: 'created',
        replaced: [{ number: 43, state: 'closed' }],
      });
    });

    it('leaves per-test issues alone without the option', async () => {
      const github = createGithubApi([suiteIssue(42), scoutTestIssue(43, 'pw-1')]);

      await run(github, { report: flakyReport([trackedTest()]) });

      expect(github.editIssue).toHaveBeenCalledWith(42, expect.anything());
      expect(github.closeAsDuplicate).not.toHaveBeenCalled();
    });

    it('leaves the issue of a skipped test open, only linking it', async () => {
      const github = createGithubApi([
        scoutTestIssue(43, 'pw-1', { labels: [{ name: 'skipped-test' }] }),
      ]);

      const summary = await run(github, { report: flakyReport([trackedTest()]), ...replacing });

      expect(summary.actions[0]).toMatchObject({ action: 'created' });
      expect(github.createIssue.mock.calls[0][1]).toContain('Possibly related: #43.');
      expect(github.closeAsDuplicate).not.toHaveBeenCalled();
    });

    it('keeps counting a per-test issue closed after its test last failed', async () => {
      const github = createGithubApi([
        scoutTestIssue(43, 'pw-1', { state: 'closed', closed_at: '2026-09-09T08:00:00Z' }),
      ]);

      const summary = await run(github, { report: flakyReport([trackedTest()]), ...replacing });

      expectNoWrites(github);
      expect(summary.actions[0]).toMatchObject({ action: 'skipped', reason: 'tracked' });
    });

    it('keeps counting the per-test issues of the tracking repository, which it never writes to', async () => {
      const github = createGithubApi();
      const tracking = trackingRepo([scoutTestIssue(43, 'pw-1')]);

      const summary = await run(github, {
        report: flakyReport([trackedTest()]),
        tracking,
        ...replacing,
      });

      expectNoWrites(github);
      expectNoWrites(tracking.github);
      expect(summary.actions[0]).toMatchObject({ action: 'skipped', reason: 'tracked-upstream' });
    });

    it('leaves a per-test issue it fails to close open for the next run, without failing this one', async () => {
      const github = createGithubApi([scoutTestIssue(43, 'pw-1')]);
      github.closeAsDuplicate.mockRejectedValueOnce(new Error('422 Validation Failed'));

      const summary = await run(github, { report: flakyReport([trackedTest()]), ...replacing });

      expect(summary.counts).toMatchObject({ created: 1, failed: 0 });
      expect(summary.actions[0]).not.toHaveProperty('replaced');
      expect(github.addIssueComment).not.toHaveBeenCalled();
    });
  });

  describe('flaky tests skipped since', () => {
    const skippedTest = (overrides: Parameters<typeof flakyTest>[0] = {}) =>
      flakyTest({
        ...overrides,
        byBranch: [{ ...flakyTest().byBranch[0], skipped: true }],
      });

    const skippedOnMain = (ids: number[], prsSkipped = false) =>
      skippedTest({
        pullRequestFailures: {
          ...prTest('a', ids, prsSkipped).pullRequestFailures,
          targetBranches: ['9.5'],
        },
      });

    it('keeps seven active PRs targeting 9.5 when the same test is skipped on main', async () => {
      const github = createGithubApi();
      const report = prReport(skippedOnMain(sevenPRs));
      const summary = await run(github, { report });

      expect(summary.omittedTests).toBe(0);
      expect(github.createIssue).toHaveBeenCalledTimes(1);
      const [, body, labels] = github.createIssue.mock.calls[0];
      expect(body).toContain('**7 distinct PRs**');
      expect(readFlakySuiteIssueMetadata(body)?.['suite.branches']).toEqual(['9.5']);
      expect(labels).not.toContain('impact:high');
    });

    it('does not fall back to skipped main when the seventh PR was also skipped', async () => {
      const github = createGithubApi();
      const report = prReport(skippedOnMain([1, 2, 3, 4, 5, 6]), prTest('b', [7], true));
      const summary = await run(github, { report });

      expect(summary.actions).toMatchObject([{ action: 'skipped', reason: 'below-pr-threshold' }]);
      expectNoWrites(github);
    });

    it('omits a test skipped on both main and its PR targets unless skips are disabled', async () => {
      const github = createGithubApi();
      const report = prReport(skippedOnMain(sevenPRs, true));
      const summary = await run(github, { report });
      expect(summary.actions).toMatchObject([{ action: 'skipped', reason: 'all-tests-skipped' }]);
      expectNoWrites(github);

      await run(github, { report, omitSkippedTests: false });
      expect(
        readFlakySuiteIssueMetadata(github.createIssue.mock.calls[0][1])?.['suite.branches']
      ).toEqual(['main', '9.5']);
    });

    it('files no issue for a suite whose every flaky test was skipped, without spending a slot on it', async () => {
      const github = createGithubApi();
      const report = flakyReport([
        skippedTest(),
        flakyTest({ testId: 'n', filePath: 'new.spec.ts', failedBuilds: 9 }),
      ]);

      const summary = await run(github, { report, maxNewIssues: 1 });

      expect(github.createIssue).toHaveBeenCalledTimes(1);
      expect(summary.suites).toBe(2);
      expect(summary.omittedTests).toBe(1);
      expect(summary.actions).toEqual([
        {
          action: 'skipped',
          filePath: SUITE_PATH,
          suiteTitle: 'Default status alert',
          reason: 'all-tests-skipped',
        },
        expect.objectContaining({ action: 'created', filePath: 'new.spec.ts' }),
      ]);
    });

    it('leaves a skipped test out of its suite: it needs no issue and is not listed in one', async () => {
      const tracked = createGithubApi([scoutTestIssue(43, 'pw-1')]);
      const untracked = createGithubApi();
      const report = flakyReport([
        trackedTest(),
        skippedTest({ testId: 'pw-2', title: 'a skipped test' }),
      ]);

      const trackedSummary = await run(tracked, { report });
      await run(untracked, { report });

      expect(tracked.createIssue).not.toHaveBeenCalled();
      expect(trackedSummary.actions[0]).toMatchObject({ reason: 'tracked', issue: { number: 43 } });
      const [, body] = untracked.createIssue.mock.calls[0];
      expect(body).not.toContain('a skipped test');
      expect(readFlakySuiteIssueMetadata(body)?.['suite.testIds']).toEqual(['pw-1']);
    });

    it('keeps them with --no-omit-skipped-tests', async () => {
      const github = createGithubApi();

      const summary = await run(github, {
        report: flakyReport([skippedTest()]),
        omitSkippedTests: false,
      });

      expect(summary.omittedTests).toBe(0);
      expect(summary.actions[0]).toMatchObject({ action: 'created' });
    });
  });

  describe('suites with an issue of their own in the target repository', () => {
    const report = () => flakyReport([flakyTest()]);

    it("brings the issue's metadata up to the report, then comments with where it is still flaky, the text left as filed", async () => {
      const issue = suiteIssue(42);
      const github = createGithubApi([issue]);

      const summary = await run(github, { report: report() });

      expect(github.createIssue).not.toHaveBeenCalled();
      expect(github.editIssue).toHaveBeenCalledWith(42, { body: expect.any(String) });
      const [[, { body }]] = github.editIssue.mock.calls;
      expect(readFlakySuiteIssueMetadata(body)).toMatchObject({
        'report.generatedAt': GENERATED_AT.toISOString(),
        'report.count': 2,
        'report.history': [
          { generatedAt: '2026-09-01T09:00:00.000Z', builds: 400, failedBuilds: 30 },
          { generatedAt: GENERATED_AT.toISOString(), builds: 509, failedBuilds: 49 },
        ],
      });
      // The body keeps what the suite did when the issue was filed; this report is in the comment
      const textOf = (markdown: string) => markdown.split('\n\n<!-- kibanaCiData')[0];
      expect(textOf(body)).toBe(textOf(issue.body));
      expect(github.addIssueComment).toHaveBeenCalledWith(
        42,
        expect.stringMatching(
          /^Still flaky on `main`:\n\n- `creates default alert, triggers on down status, and recovers`: 10% of builds \(49 \/ 509\), last failed \[9 Sep\]\(.*\)$/
        )
      );
      // The failed-test alert a comment runs reads the metadata, so the body goes first
      expect(github.editIssue.mock.invocationCallOrder[0]).toBeLessThan(
        github.addIssueComment.mock.invocationCallOrder[0]
      );
      expect(summary.actions).toEqual([
        {
          action: 'updated',
          filePath: SUITE_PATH,
          suiteTitle: 'Default status alert',
          issue: { number: 42, url: issue.html_url, title: issue.title, state: 'open' },
          commented: true,
          reopened: false,
        },
      ]);
    });

    it('records the comment, so the next one waits out the cooldown', async () => {
      const github = createGithubApi([suiteIssue(42)]);

      await run(github, { report: report() });

      const [[, { body }]] = github.editIssue.mock.calls;
      expect(readFlakySuiteIssueMetadata(body)?.['report.commentedAt']).toBe(
        GENERATED_AT.toISOString()
      );
    });

    it('waits --comment-cooldown-days after the filing report or the last comment, then covers the failures since', async () => {
      // filed two days before the report, after which the suite failed again
      const filedAt = new Date('2026-09-07T10:00:00.000Z');
      const recent = createGithubApi([suiteIssue(42, {}, filedAt)]);
      const due = createGithubApi([suiteIssue(42, {}, filedAt)]);

      const summary = await run(recent, { report: report() });
      await run(due, { report: report(), commentCooldownDays: 2 });

      expect(recent.editIssue).toHaveBeenCalledTimes(1);
      expect(recent.addIssueComment).not.toHaveBeenCalled();
      expect(summary.actions[0]).toMatchObject({ action: 'updated', commented: false });
      // nothing is recorded without a comment: the filing report stays the last one posted
      const [[, { body }]] = recent.editIssue.mock.calls;
      expect(readFlakySuiteIssueMetadata(body)?.['report.commentedAt']).toBeUndefined();
      // two calendar days, even though the report ran earlier in the day than the filing one
      expect(due.addIssueComment).toHaveBeenCalledTimes(1);
    });

    it('refreshes the issue without a comment when the suite has not failed since the last report', async () => {
      // filed the day before, after the suite's newest failure
      const github = createGithubApi([suiteIssue(42, {}, new Date('2026-09-08T07:00:00.000Z'))]);

      const summary = await run(github, {
        report: flakyReport([lastFailed('2026-09-08T06:12:00.000Z')]),
      });

      expect(github.editIssue).toHaveBeenCalledTimes(1);
      expect(github.addIssueComment).not.toHaveBeenCalled();
      expect(summary.actions[0]).toMatchObject({ action: 'updated', commented: false });
    });

    it('leaves an issue with a report of the day alone when there is nothing to post', async () => {
      // filed earlier in the day, after the fixture's newest failure at 06:12
      const github = createGithubApi([suiteIssue(42, {}, new Date('2026-09-09T07:00:00.000Z'))]);

      const summary = await run(github, { report: report() });

      expectNoWrites(github);
      expect(summary.actions).toEqual([
        {
          action: 'skipped',
          filePath: SUITE_PATH,
          suiteTitle: 'Default status alert',
          reason: 'tracked',
          issue: expect.objectContaining({ number: 42 }),
          match: 'suite',
        },
      ]);
    });

    it('comments on an issue with a report of the day once a comment is due, without another snapshot', async () => {
      const issue = suiteIssue(42);
      const earlier = createGithubApi([issue]);
      // the day's first report records its snapshot, the cooldown is not up yet
      await run(earlier, {
        report: { ...report(), generatedAt: new Date('2026-09-09T01:04:41.000Z') },
        commentCooldownDays: 30,
      });
      const [[, { body: recorded }]] = earlier.editIssue.mock.calls;
      const github = createGithubApi([{ ...issue, body: recorded }]);

      await run(github, { report: report() });

      expect(github.addIssueComment).toHaveBeenCalledTimes(1);
      const [[, { body }]] = github.editIssue.mock.calls;
      expect(readFlakySuiteIssueMetadata(body)).toMatchObject({
        'report.generatedAt': GENERATED_AT.toISOString(),
        'report.commentedAt': GENERATED_AT.toISOString(),
        'report.count': 2,
        'report.history': [
          { generatedAt: '2026-09-01T09:00:00.000Z' },
          { generatedAt: '2026-09-09T01:04:41.000Z' },
        ],
      });
    });

    it('leaves an issue that already has the report alone, e.g. when the build is retried', async () => {
      const github = createGithubApi([suiteIssue(42, {}, GENERATED_AT)]);

      const summary = await run(github, { report: report() });

      expectNoWrites(github);
      expect(summary.actions[0]).toMatchObject({ action: 'skipped', reason: 'tracked' });
    });

    it('reopens a closed issue when the suite failed after it was closed', async () => {
      const github = createGithubApi([
        suiteIssue(42, { state: 'closed', closed_at: '2026-09-05T00:00:00Z' }),
      ]);

      const summary = await run(github, { report: report() });

      expect(github.editIssue).toHaveBeenCalledWith(42, {
        body: expect.any(String),
        state: 'open',
      });
      expect(github.addIssueComment).toHaveBeenCalledWith(
        42,
        expect.stringContaining('Flaky again after this issue was closed, on `main`:\n\n- ')
      );
      expect(summary.actions[0]).toMatchObject({
        action: 'updated',
        issue: { number: 42, state: 'open' },
        commented: true,
        reopened: true,
      });
    });

    it('leaves a closed issue closed when the suite has not failed since, or it is a duplicate', async () => {
      const github = createGithubApi([
        suiteIssue(42, { state: 'closed', closed_at: '2026-09-09T08:00:00Z' }),
      ]);
      const duplicate = createGithubApi([
        suiteIssue(42, {
          state: 'closed',
          closed_at: '2026-09-05T00:00:00Z',
          state_reason: 'duplicate',
        }),
      ]);

      const summaries = [
        await run(github, { report: report() }),
        await run(duplicate, { report: report() }),
      ];

      expectNoWrites(github);
      expectNoWrites(duplicate);
      for (const summary of summaries) {
        expect(summary.actions[0]).toMatchObject({
          action: 'skipped',
          reason: 'tracked',
          issue: { number: 42, state: 'closed' },
        });
      }
    });

    it('refreshes an open issue about the whole file once for all its flaky describe blocks, naming their tests', async () => {
      // e.g. a consistently failing issue filed for tests in several blocks: no report found it flaky
      const github = createGithubApi([fileWideIssue(44)]);
      const otherBlock = flakyTest({
        testId: 'b',
        suiteTitle: 'another describe',
        title: 'does b',
        failedBuilds: 9,
      });

      const summary = await run(github, { report: flakyReport([flakyTest(), otherBlock]) });

      expect(github.createIssue).not.toHaveBeenCalled();
      expect(github.editIssue).toHaveBeenCalledTimes(1);
      const [[number, { body }]] = github.editIssue.mock.calls;
      expect(number).toBe(44);
      const metadata = readFlakySuiteIssueMetadata(body);
      // still about the whole file
      expect(metadata?.['suite.title']).toBeUndefined();
      expect(metadata?.['suite.testIds']).toEqual([flakyTest().testId, 'b']);
      expect(metadata?.['report.count']).toBe(1);
      expect(github.addIssueComment).toHaveBeenCalledTimes(1);
      expect(github.addIssueComment.mock.calls[0][1]).toMatch(
        new RegExp(
          '^2 tests now flaky on `main`:\\n\\n' +
            '- `Default status alert creates default alert, triggers on down status, and recovers`: 10% of builds \\(49 / 509\\), last failed \\[9 Sep\\]\\(.*\\)\\n' +
            '- `another describe does b`: 10% of builds \\(49 / 509\\), last failed \\[9 Sep\\]\\(.*\\)\\n\\n' +
            'Adding the `impact:high` label because, .*$'
        )
      );
      expect(
        summary.actions.map((action) => [
          action.action,
          action.suiteTitle,
          action.action === 'updated' ? action.issue.number : undefined,
        ])
      ).toEqual([
        ['updated', 'Default status alert', 44],
        ['updated', 'another describe', 44],
      ]);
    });

    it("refreshes the describe block's own issue rather than an open issue about its whole file", async () => {
      const github = createGithubApi([suiteIssue(42), fileWideIssue(44)]);

      await run(github, { report: report() });

      expect(github.editIssue).toHaveBeenCalledTimes(1);
      expect(github.editIssue.mock.calls[0][0]).toBe(42);
      expect(github.addIssueComment).toHaveBeenCalledWith(
        42,
        expect.stringMatching(/^Still flaky on `main`/)
      );
    });

    it('records a failed update and carries on with the next suite', async () => {
      const github = createGithubApi([suiteIssue(42)]);
      github.editIssue.mockRejectedValueOnce(new Error('422 Validation Failed'));
      const otherSuite = flakyTest({ testId: 'n', filePath: 'new.spec.ts', failedBuilds: 9 });

      const summary = await run(github, { report: flakyReport([flakyTest(), otherSuite]) });

      expect(github.addIssueComment).not.toHaveBeenCalled();
      expect(summary.counts).toEqual({ created: 1, updated: 0, skipped: 0, failed: 1 });
      expect(summary.actions[0]).toMatchObject({
        action: 'failed',
        attempted: 'update',
        error: '422 Validation Failed',
        issue: { number: 42 },
      });
    });
  });

  describe('high impact suites', () => {
    /** Fails too few builds of `main` to be high impact, unlike the fixture's 49. */
    const calmTest = () =>
      flakyTest({
        byBranch: [{ ...flakyTest().byBranch[0], failedBuilds: 12, buildFailRate: 12 / 509 }],
      });
    // two days before the report: no comment is due yet
    const filedAt = new Date('2026-09-07T10:00:00.000Z');
    /** A suite issue filed while the suite was not high impact. */
    const calmIssue = () => {
      const report = flakyReport([calmTest()]);
      const [suite] = groupIntoSuites(report.flaky);
      return githubIssue({
        number: 42,
        title: 'Flaky Scout UI suite: Default status alert',
        body: renderFlakySuiteIssueBody(suite, { report: { ...report, generatedAt: filedAt } }),
      });
    };

    it('files the issue of a suite that is not high impact without the label', async () => {
      const github = createGithubApi();

      await run(github, { report: flakyReport([calmTest()]) });

      const [, body, labels] = github.createIssue.mock.calls[0];
      expect(labels).toEqual(['failed-test']);
      expect(readFlakySuiteIssueMetadata(body)?.['report.highImpactAt']).toBeUndefined();
    });

    it('labels the issue of a suite that became high impact, and says why in a comment even when none is due', async () => {
      const github = createGithubApi([calmIssue()]);

      const summary = await run(github, { report: flakyReport([flakyTest()]) });

      expect(github.addIssueLabels).toHaveBeenCalledWith(42, ['impact:high']);
      expect(github.addIssueComment).toHaveBeenCalledWith(
        42,
        expect.stringMatching(
          /^Still flaky on `main`:\n\n- .*\n\nAdding the `impact:high` label because, in the past 7 days, a test failed 49 builds on `main` \(threshold: 40\)\.$/
        )
      );
      const [[, { body }]] = github.editIssue.mock.calls;
      expect(readFlakySuiteIssueMetadata(body)).toMatchObject({
        'report.highImpactAt': GENERATED_AT.toISOString(),
        'report.commentedAt': GENERATED_AT.toISOString(),
      });
      // a failed edit leaves the label unrecorded, and the next run adds it again
      expect(github.addIssueLabels.mock.invocationCallOrder[0]).toBeLessThan(
        github.editIssue.mock.invocationCallOrder[0]
      );
      expect(summary.actions[0]).toMatchObject({ action: 'updated', commented: true });
    });

    it('adds the label once, so it stays off an issue it was removed from', async () => {
      // filed as high impact: the report that labelled it is on record
      const github = createGithubApi([suiteIssue(42, {}, filedAt)]);

      await run(github, { report: flakyReport([flakyTest()]) });

      expect(github.addIssueLabels).not.toHaveBeenCalled();
      expect(github.addIssueComment).not.toHaveBeenCalled();
      const [[, { body }]] = github.editIssue.mock.calls;
      expect(readFlakySuiteIssueMetadata(body)?.['report.highImpactAt']).toBe(
        filedAt.toISOString()
      );
    });

    it('leaves the issue of a suite that is not high impact unlabelled', async () => {
      const github = createGithubApi([calmIssue()]);

      await run(github, { report: flakyReport([calmTest()]) });

      expect(github.editIssue).toHaveBeenCalledTimes(1);
      expect(github.addIssueLabels).not.toHaveBeenCalled();
      expect(github.addIssueComment).not.toHaveBeenCalled();
    });
  });

  describe('suites tracked in the tracking repository', () => {
    it('does not file an issue for a single-test suite whose test has an open issue there', async () => {
      const github = createGithubApi();
      const tracking = trackingRepo([scoutTestIssue(123, 'pw-1')]);

      const summary = await run(github, { report: flakyReport([trackedTest()]), tracking });

      expectNoWrites(github);
      expectNoWrites(tracking.github);
      expect(summary.actions).toEqual([
        {
          action: 'skipped',
          filePath: SUITE_PATH,
          suiteTitle: 'Default status alert',
          reason: 'tracked-upstream',
          issue: {
            number: 123,
            url: 'https://github.com/elastic/kibana/issues/123',
            title: 'Failing test: Suite - test pw-1',
            state: 'open',
            repo: TRACKING_REPO,
          },
          match: 'test',
        },
      ]);
    });

    it('nor when that issue is closed', async () => {
      const github = createGithubApi();
      const tracking = trackingRepo([scoutTestIssue(123, 'pw-1', { state: 'closed' })]);

      const summary = await run(github, { report: flakyReport([trackedTest()]), tracking });

      expect(github.createIssue).not.toHaveBeenCalled();
      expect(summary.actions[0]).toMatchObject({
        reason: 'tracked-upstream',
        issue: { number: 123, state: 'closed', repo: TRACKING_REPO },
      });
    });

    it('files the issue when that issue was closed before the test failed again, without linking it', async () => {
      const github = createGithubApi();
      const tracking = trackingRepo([
        scoutTestIssue(123, 'pw-1', { state: 'closed', closed_at: '2026-09-05T00:00:00Z' }),
      ]);

      const summary = await run(github, { report: flakyReport([trackedTest()]), tracking });

      expect(github.createIssue).toHaveBeenCalledTimes(1);
      const [, body] = github.createIssue.mock.calls[0];
      expect(body).not.toContain('Previously tracked');
      expect(summary.actions[0]).toEqual(
        expect.not.objectContaining({ supersedes: expect.anything() })
      );
      expect(summary.actions[0]).toMatchObject({ action: 'created' });
    });

    it('files the issue when the tracking repository only mentions the file, without linking it', async () => {
      const github = createGithubApi();
      const tracking = trackingRepo([fileMention(7)]);

      const summary = await run(github, { report: flakyReport([flakyTest()]), tracking });

      expect(summary.actions[0]).toMatchObject({ action: 'created' });
      const [, body] = github.createIssue.mock.calls[0];
      // `#7` would point at the wrong issue in the target repository
      expect(body).not.toContain('Possibly related');
    });

    it('does not spend a creation slot on a suite tracked there', async () => {
      const github = createGithubApi();
      const tracking = trackingRepo([scoutTestIssue(123, 'pw-1')]);
      const report = flakyReport([
        trackedTest({ failedBuilds: 49 }),
        flakyTest({ testId: 'other', filePath: 'other.spec.ts', failedBuilds: 10 }),
      ]);

      const summary = await run(github, { report, tracking, maxNewIssues: 1 });

      expect(summary.actions.map(({ action, filePath }) => [action, filePath])).toEqual([
        ['skipped', SUITE_PATH],
        ['created', 'other.spec.ts'],
      ]);
    });

    it('reports a suite tracked in both repositories by its issue in the target one', async () => {
      const github = createGithubApi([suiteIssue(42)]);
      const tracking = trackingRepo([scoutTestIssue(123, 'pw-1')]);

      const summary = await run(github, { report: flakyReport([trackedTest()]), tracking });

      expectNoWrites(tracking.github);
      expect(summary.actions[0]).toMatchObject({ action: 'updated', issue: { number: 42 } });
    });

    it('files the issue when one test has no issue there, even if the others do', async () => {
      const github = createGithubApi();
      const tracking = trackingRepo([scoutTestIssue(123, 'pw-1')]);
      const report = flakyReport([
        trackedTest(),
        flakyTest({ testId: 'pw-2', title: 'another test' }),
      ]);

      const summary = await run(github, { report, tracking });

      expect(github.createIssue).toHaveBeenCalledTimes(1);
      expect(summary.actions[0]).toMatchObject({ action: 'created' });
    });

    it('skips a suite once every test has an issue there, recording the strongest open one', async () => {
      const github = createGithubApi();
      const tracking = trackingRepo([
        scoutTestIssue(123, 'pw-1', { state: 'closed' }),
        scoutTestIssue(124, 'pw-2'),
      ]);
      const report = flakyReport([
        trackedTest(),
        flakyTest({ testId: 'pw-2', title: 'another test' }),
      ]);

      const summary = await run(github, { report, tracking });

      expect(github.createIssue).not.toHaveBeenCalled();
      expect(summary.actions[0]).toMatchObject({
        reason: 'tracked-upstream',
        issue: { number: 124, state: 'open', repo: TRACKING_REPO },
        match: 'test',
      });
    });

    it('treats an issue about the whole file as covering every test', async () => {
      const github = createGithubApi();
      const tracking = trackingRepo([fileWideIssue(125, { state: 'closed' })]);
      const report = flakyReport([
        trackedTest(),
        flakyTest({ testId: 'pw-2', title: 'another test' }),
      ]);

      const summary = await run(github, { report, tracking });

      expect(github.createIssue).not.toHaveBeenCalled();
      expect(summary.actions[0]).toMatchObject({
        reason: 'tracked-upstream',
        issue: { number: 125, state: 'closed' },
        match: 'suite',
      });
    });

    it('lists the tracking repository with the same horizon and counts its issues', async () => {
      const github = createGithubApi();
      const tracking = trackingRepo([
        scoutTestIssue(123, 'pw-1'),
        githubIssue({ number: 124, state: 'closed' }),
        githubIssue({ number: 125, state: 'closed' }),
      ]);

      const summary = await run(github, { report: flakyReport([]), tracking });

      expect(tracking.github.listIssues).toHaveBeenCalledTimes(2);
      expect(tracking.github.listIssues).toHaveBeenNthCalledWith(2, {
        state: 'closed',
        labels: ['failed-test'],
        since: CLOSED_SINCE,
        sort: 'updated',
        direction: 'asc',
      });
      expect(summary.issues).toEqual({
        open: 0,
        closed: 0,
        closedSince: CLOSED_SINCE,
        tracking: { repo: TRACKING_REPO, open: 1, closed: 2 },
      });
    });
  });

  it('reports would-be actions in a dry run', async () => {
    const github = createGithubApi([suiteIssue(42)]);

    const summary = await run(github, {
      report: flakyReport([flakyTest(), flakyTest({ testId: 'n', filePath: 'new.spec.ts' })]),
      dryRun: true,
    });

    expect(summary.dryRun).toBe(true);
    expect(summary.counts).toEqual({ created: 1, updated: 1, skipped: 0, failed: 0 });
  });
});

describe('issueLabels', () => {
  // As recorded on a release branch, where the file belonged to another team
  const report = flakyReport([
    flakyTest({ owners: ['elastic/kibana-data-discovery', 'elastic/nobody'] }),
  ]);
  const [suite] = groupIntoSuites(report.flaky);

  it('adds the labels of the teams that own the file in this checkout', () => {
    getOwningTeamsForPathMock.mockReturnValue(['elastic/kibana-dashboards', 'elastic/nobody']);

    expect(issueLabels(suite, 'elastic/kibana')).toEqual(['failed-test', 'Team:Dashboards']);
    expect(getOwningTeamsForPathMock).toHaveBeenCalledWith(SUITE_PATH);
  });

  it('falls back to the recorded owners for a file without an owner in this checkout', () => {
    expect(issueLabels(suite, 'elastic/kibana')).toEqual(['failed-test', 'Team:DataDiscovery']);
  });

  it('falls back to the recorded owners when the path cannot be resolved', () => {
    getOwningTeamsForPathMock.mockImplementation(() => {
      throw new Error('Path ../outside.ts is not part of this repository.');
    });

    expect(issueLabels(suite, 'elastic/kibana')).toEqual(['failed-test', 'Team:DataDiscovery']);
  });

  it('adds no team label outside the Kibana repository', () => {
    getOwningTeamsForPathMock.mockReturnValue(['elastic/kibana-dashboards']);

    expect(issueLabels(suite, TARGET_REPO)).toEqual(['failed-test']);
  });
});
