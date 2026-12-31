/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getIssueMetadata, updateIssueMetadata } from '../failed_tests_reporter/issue_metadata';
import { testHistoryUrl } from '../failed_tests_reporter/test_history_dashboard';
import {
  descriptionUpdatedNote,
  FLAKY_TEST_SUITE_METADATA_PREFIX,
  flakySuiteIssueTitle,
  hasFlakySuiteIssueTitle,
  hasReportOfTheDay,
  hasReportOfTheHalfDay,
  lastPostedAt,
  readFlakySuiteIssueMetadata,
  refreshFlakySuiteIssueBody,
  refreshFlakySuiteIssueMetadata,
  renderFlakySuiteIssueBody,
  renderFlakySuiteIssueComment,
  type RecordedFlakySuiteIssueMetadata,
} from './issue_body';
import { groupIntoSuites } from './suites';
import { buildIds, flakyReport, flakyTest, pipelineStats, SUITE_PATH } from './test_fixtures';

const singleTestReport = () => {
  const report = flakyReport(
    [flakyTest()],
    [
      {
        filePath: SUITE_PATH,
        framework: 'playwright',
        testIds: [flakyTest().testId],
        byPipeline: [
          pipelineStats({
            pipeline: 'kibana-pull-request',
            builds: 661,
            failedBuilds: 70,
            buildFailRate: 70 / 661,
            failedBranches: 64,
            failedBranchNames: [
              'main',
              ...Array.from({ length: 63 }, (_, index) => `someone:branch-${index}`),
            ],
            lastFailedAt: new Date('2026-09-08T16:05:00.000Z'),
            lastFailedBuildUrl: 'https://buildkite.com/elastic/kibana-pull-request/builds/498441',
          }),
          pipelineStats(),
          pipelineStats({
            pipeline: 'kibana-elasticsearch-snapshot-verify',
            builds: 5,
            failedBuilds: 1,
            buildFailRate: 0.2,
            // a report written before the names were recorded
            failedBranchNames: undefined,
            lastFailedBuildUrl: undefined,
          }),
        ],
      },
    ]
  );
  const [suite] = groupIntoSuites(report.flaky, report.files);
  return { report, suite };
};

const multiTestReport = () => {
  const tests = [
    flakyTest({
      testId: 'a',
      title: 'does not keep a hidden histogram after visiting Dashboard',
      failedBuilds: 23,
      builds: 264,
      buildFailRate: 23 / 264,
      byBranch: [
        {
          branch: 'main',
          builds: 200,
          failedBuilds: 20,
          buildFailRate: 0.1,
          latestRun: { status: 'skipped', timestamp: new Date('2026-09-09T06:04:41.000Z') },
        },
        {
          branch: '9.2',
          builds: 64,
          failedBuilds: 3,
          buildFailRate: 3 / 64,
          lastFailedAt: new Date('2026-09-07T11:40:00.000Z'),
          lastFailedBuildUrl: 'https://buildkite.com/elastic/kibana-on-merge/builds/12290',
          lastFailedJobId: '0199-9200',
        },
        { branch: '9.1', builds: 58, failedBuilds: 0, buildFailRate: 0 },
      ],
      latestRun: {
        branch: 'main',
        status: 'skipped',
        timestamp: new Date('2026-09-09T06:04:41.000Z'),
      },
      byTarget: [
        // an older failure without a recorded build; the newest one, from another test, gets linked
        {
          mode: 'stateful-classic',
          type: 'local',
          builds: 200,
          failedBuilds: 20,
          buildFailRate: 0.1,
          lastFailedAt: new Date('2026-09-08T06:12:00.000Z'),
        },
        {
          mode: 'serverless-security_complete',
          type: 'cloud',
          builds: 64,
          failedBuilds: 3,
          buildFailRate: 3 / 64,
          lastFailedAt: new Date('2026-09-07T11:40:00.000Z'),
        },
        // a run that recorded no target
        { mode: 'unknown', type: 'local', builds: 5, failedBuilds: 1, buildFailRate: 0.2 },
      ],
      sampleFailures: [],
      errors: [
        {
          key: 'Error: expect(locator).toBeVisible() failed\n\nLocator: chart | pipe',
          message: 'Error: expect(locator).toBeVisible() failed\n\nLocator: chart | pipe',
          buildsCount: 20,
          byPipeline: [
            { pipeline: 'kibana-on-merge', buildsCount: 12, buildIds: buildIds('merge', 12) },
            { pipeline: 'kibana-pull-request', buildsCount: 8, buildIds: buildIds('pr', 8) },
          ],
          branches: ['main', 'someone:fix-it', 'other:thing'],
          targets: ['stateful-classic', 'serverless-security_complete'],
          firstFailedAt: new Date('2026-09-03T00:00:00.000Z'),
          lastFailedAt: new Date('2026-09-09T06:12:00.000Z'),
          lastFailedBuildUrl: 'https://buildkite.com/elastic/kibana-on-merge/builds/12345',
          lastFailedJobId: '0199-ef01',
        },
      ],
    }),
    flakyTest({
      testId: 'b',
      title: 'reverts breakdown, interval, and visibility on a saved session',
      failedBuilds: 10,
      builds: 264,
      buildFailRate: 10 / 264,
      owners: ['elastic/kibana-data-discovery', 'elastic/other-team'],
      sampleFailures: [],
      errors: [
        // the same error as test a, merged into one entry; b's newer failure is the one linked
        {
          key: 'Error: expect(locator).toBeVisible() failed\n\nLocator: chart | pipe',
          message: 'Error: expect(locator).toBeVisible() failed\n\nLocator: chart | pipe\n\nfrom b',
          buildsCount: 3,
          // two of these builds also failed test a
          byPipeline: [
            {
              pipeline: 'kibana-on-merge',
              buildsCount: 3,
              buildIds: ['merge-1', 'merge-2', 'merge-13'],
            },
          ],
          branches: ['9.2'],
          targets: ['stateful-classic'],
          firstFailedAt: new Date('2026-09-01T00:00:00.000Z'),
          lastFailedAt: new Date('2026-09-09T12:00:00.000Z'),
          lastFailedBuildUrl: 'https://buildkite.com/elastic/kibana-on-merge/builds/12350',
          lastFailedJobId: '0199-b000',
        },
        {
          key: 'TimeoutError: page.waitForSelector: Timeout Nms exceeded.',
          message: 'TimeoutError: page.waitForSelector: Timeout 10000ms exceeded.',
          buildsCount: 1,
          // a build in which b also failed with the error above
          byPipeline: [{ pipeline: 'kibana-on-merge', buildsCount: 1, buildIds: ['merge-13'] }],
          branches: ['main'],
          targets: ['unknown'],
          firstFailedAt: new Date('2026-09-07T06:12:00.000Z'),
          lastFailedAt: new Date('2026-09-07T06:12:00.000Z'),
          lastFailedBuildUrl: 'https://buildkite.com/elastic/kibana-on-merge/builds/12200',
        },
      ],
    }),
    flakyTest({
      testId: 'c',
      title: 'persists hide/show of the histogram on a saved session',
      failedBuilds: 9,
      builds: 264,
      buildFailRate: 9 / 264,
      sampleFailures: [],
      errors: [
        // seen on pull request builds only: someone's broken branch, not the suite's problem
        {
          key: 'TypeError: Cannot read properties of undefined',
          message: 'TypeError: Cannot read properties of undefined',
          buildsCount: 2,
          byPipeline: [
            { pipeline: 'kibana-pull-request', buildsCount: 2, buildIds: buildIds('pr', 2) },
          ],
          branches: ['someone:wip', 'pull/1234/head'],
          targets: ['stateful-classic'],
          firstFailedAt: new Date('2026-09-08T00:00:00.000Z'),
          lastFailedAt: new Date('2026-09-08T00:00:00.000Z'),
        },
      ],
    }),
  ];
  // twenty other, worse, tests in other files push the suite down the ranking
  const others = Array.from({ length: 20 }, (_, index) =>
    flakyTest({ testId: `other-${index}`, filePath: `other_${index}.spec.ts`, failedBuilds: 100 })
  );
  const report = flakyReport([...others, ...tests]);
  const suite = groupIntoSuites(report.flaky, report.files).find(
    (candidate) => candidate.filePath === SUITE_PATH
  )!;
  return { report, suite };
};

describe('flakySuiteIssueTitle', () => {
  it('names the framework, what the config runs and the suite title', () => {
    const { suite } = singleTestReport();
    expect(flakySuiteIssueTitle(suite)).toBe('Flaky Scout UI suite: Default status alert');
  });

  it.each([
    ['playwright', 'api-test', 'Flaky Scout API suite: x'],
    ['ftr', 'ui-test', 'Flaky FTR UI suite: x'],
    ['ftr', 'api-test', 'Flaky FTR API suite: x'],
    ['jest', 'unit-test', 'Flaky Jest suite: x'],
    ['jest', 'unit-integration-test', 'Flaky Jest integration suite: x'],
    ['cypress', 'ui-test', 'Flaky Cypress suite: x'],
    ['playwright', 'unknown', 'Flaky Scout suite: x'],
    ['playwright', undefined, 'Flaky Scout suite: x'],
  ] as const)('%s · %s → %s', (framework, configCategory, expected) => {
    expect(
      flakySuiteIssueTitle({ filePath: 'a.ts', framework, suiteTitle: 'x', configCategory })
    ).toBe(expected);
  });

  it('cuts a suite title that would push the issue title past what GitHub accepts', () => {
    const { suite } = singleTestReport();
    const title = flakySuiteIssueTitle({ ...suite, suiteTitle: 'nested '.repeat(60).trim() });
    expect(title).toHaveLength(256);
    expect(title.startsWith('Flaky Scout UI suite: nested nested')).toBe(true);
    expect(title.endsWith('…')).toBe(true);
  });

  it('falls back to the file name without a suite title and omits an unknown module', () => {
    expect(
      flakySuiteIssueTitle({
        filePath: 'x-pack/test/a/b.ts',
        framework: 'ftr',
        suiteTitle: undefined,
      })
    ).toBe('Flaky FTR suite: b.ts');
  });
});

describe('renderFlakySuiteIssueBody', () => {
  const others = (count: number, failedOnMain: number) =>
    Array.from({ length: count }, (_, index) =>
      flakyTest({
        testId: `other-${index}`,
        filePath: `other_${index}.spec.ts`,
        byBranch: [{ ...flakyTest().byBranch[0], failedBuilds: failedOnMain }],
      })
    );

  /**
   * The table of the suite's tests, without the buttons of its first column: the cells of its
   * header, then those of each test.
   */
  const testsOf = (body: string): string[][] => {
    const start = body.indexOf('|  | Test |');
    const lines = start === -1 ? [] : body.slice(start).split('\n\n')[0].split('\n');
    return lines
      .filter((_, index) => index !== 1)
      .map((line) => line.slice(2, -2).split(' | ').slice(1));
  };

  /** The first cell of each row of the table whose first header is `header`. */
  const placesOf = (body: string, header: string): string[] => {
    const start = body.indexOf(`| ${header} |`);
    const rows = start === -1 ? [] : body.slice(start).split('\n\n')[0].split('\n').slice(2);
    return rows.map((row) => row.split(' | ')[0].slice(2));
  };

  it('shows the report date and window between the suite name and the tests table', () => {
    const { suite, report } = singleTestReport();
    expect(
      renderFlakySuiteIssueBody(suite, { report }).startsWith(
        `1 flaky test in [\`Default status alert\`](https://github.com/elastic/kibana/blob/main/${SUITE_PATH})\n` +
          '<sub>↻ Updated **9 Sep 2026, 09:04 UTC** · Last 7 days (2–9 Sep)</sub>\n\n' +
          '|  | Test | Rank on `main` | Days failed | Failed builds on `main` |\n' +
          '|---|---|---|---|---|\n' +
          // a button to the history of the test
          '| [![Dashboard](https://img.shields.io/badge/-%20-005571?logo=kibana&logoColor=white)]' +
          `(${testHistoryUrl(suite.tests[0].testId)}) | ` +
          '`creates default alert, triggers on down status, and recovers` | **Top 1** | ' +
          '**5** of last 7 | 🔴 **49** of 509 (10%) · `kibana-on-merge` |\n\n**Owners** '
      )
    ).toBe(true);

    const multi = multiTestReport();
    const body = renderFlakySuiteIssueBody(multi.suite, { report: multi.report });
    expect(body).toContain(
      `3 flaky tests in [\`Default status alert\`](https://github.com/elastic/kibana/blob/main/${SUITE_PATH})\n` +
        '<sub>↻ Updated **9 Sep 2026, 09:04 UTC** · Last 7 days (2–9 Sep)</sub>\n\n|  | Test |'
    );
    expect(body).toContain(`(${testHistoryUrl('c')}) | \`persists hide/show of the histogram`);
  });

  it('gives each test its own numbers: its rank on main, the days it failed on and the builds it failed', () => {
    const { suite, report } = multiTestReport();
    expect(testsOf(renderFlakySuiteIssueBody(suite, { report }))).toEqual([
      ['Test', 'Rank on `main`', 'Days failed', 'Failed builds on `main`'],
      // 22 tests failed more builds on `main`, and its branches record no days
      [
        '`does not keep a hidden histogram after visiting Dashboard`',
        '-',
        '-',
        '**20** of 200 (10%) · `kibana-on-merge`',
      ],
      [
        '`reverts breakdown, interval, and visibility on a saved session`',
        '**Top 1**',
        '**5** of last 7',
        '🔴 **49** of 509 (10%) · `kibana-on-merge`',
      ],
      // its errors were seen on pull requests only: no pipeline of the report scope to name
      [
        '`persists hide/show of the histogram on a saved session`',
        '**Top 1**',
        '**5** of last 7',
        '🔴 **49** of 509 (10%)',
      ],
    ]);
  });

  it('ranks a test among the flaky tests by failed builds on main, and leaves a low rank out', () => {
    const rendered = (count: number) => {
      const report = flakyReport([...others(count, 50), flakyTest()]);
      const suite = groupIntoSuites(report.flaky).find(
        (candidate) => candidate.filePath === SUITE_PATH
      )!;
      return testsOf(renderFlakySuiteIssueBody(suite, { report }));
    };
    expect(rendered(4)).toEqual([
      ['Test', 'Rank on `main`', 'Days failed', 'Failed builds on `main`'],
      [
        '`creates default alert, triggers on down status, and recovers`',
        '**Top 5**',
        '**5** of last 7',
        '🔴 **49** of 509 (10%) · `kibana-on-merge`',
      ],
    ]);
    expect(rendered(10)[0]).toEqual(['Test', 'Days failed', 'Failed builds on `main`']);
  });

  describe('the builds a test failed', () => {
    const [main] = flakyTest().byBranch;
    const branch = (name: string, failedBuilds: number, builds = 509, pipeline?: string) => ({
      ...main,
      branch: name,
      builds,
      failedBuilds,
      buildFailRate: failedBuilds / builds,
      ...(pipeline ? { pipeline } : {}),
    });
    const failedBuildsOf = (...tests: Array<Array<ReturnType<typeof branch>>>) => {
      const report = flakyReport(
        tests.map((byBranch, index) =>
          flakyTest({ testId: `t${index}`, title: `test ${index}`, byBranch })
        )
      );
      return testsOf(renderFlakySuiteIssueBody(groupIntoSuites(report.flaky)[0], { report })).map(
        (cells) => cells.at(-1)
      );
    };

    it('are counted on the branch that makes the suite high impact, and marked', () => {
      // 40 failed builds, ahead of `main`
      expect(failedBuildsOf([branch('main', 9), branch('9.6', 40)])).toEqual([
        'Failed builds on `9.6`',
        '🔴 **40** of 509 (8%) · `kibana-on-merge`',
      ]);
      // or a fifth of 50 builds or more
      expect(failedBuildsOf([branch('main', 9), branch('9.6', 10, 50)])).toEqual([
        'Failed builds on `9.6`',
        '🔴 **10** of 50 (20%) · `kibana-on-merge`',
      ]);
    });

    it('are else counted on a branch the test is flaky on, `main` first, else where it failed most', () => {
      // 1 failed build is under the thresholds of the report
      expect(failedBuildsOf([branch('main', 1), branch('9.6', 30)])).toEqual([
        'Failed builds on `9.6`',
        '**30** of 509 (6%) · `kibana-on-merge`',
      ]);
      expect(failedBuildsOf([branch('main', 16), branch('9.6', 30)])).toEqual([
        'Failed builds on `main`',
        '**16** of 509 (3%) · `kibana-on-merge`',
      ]);
      expect(failedBuildsOf([branch('main', 0), branch('9.6', 1), branch('9.5', 2, 5)])).toEqual([
        'Failed builds on `9.5`',
        '**2** of 5 (40%) · `kibana-on-merge`',
      ]);
    });

    it('are those of its newest builds for a test flaky on them only', () => {
      // 3 of 366 is under the rate of the report, but all 3 are in the newest 15 builds
      const newest = { recentBuilds: 15, recentFailedBuilds: 3 };
      expect(failedBuildsOf([{ ...branch('main', 3, 366), ...newest }])).toEqual([
        'Failed builds on `main`',
        '**3** of the last 15 · `kibana-on-merge`',
      ]);
      // a test over the rate keeps its numbers over the window
      expect(failedBuildsOf([{ ...branch('main', 16), ...newest }])).toEqual([
        'Failed builds on `main`',
        '**16** of 509 (3%) · `kibana-on-merge`',
      ]);
      // 2 failed newest builds are too few
      expect(
        failedBuildsOf([
          { ...branch('main', 3, 366), recentBuilds: 15, recentFailedBuilds: 2 },
          branch('9.6', 30),
        ])
      ).toEqual(['Failed builds on `9.6`', '**30** of 509 (6%) · `kibana-on-merge`']);
    });

    it('name the pipeline judged on its own they are of', () => {
      expect(failedBuildsOf([branch('main', 1), branch('main', 4, 14, 'kibana-fips')])).toEqual([
        'Failed builds on `main` with FIPS',
        '**4** of 14 (29%) · `kibana-fips`',
      ]);
    });

    it('name the branch in each cell when the tests are not counted on the same one', () => {
      expect(failedBuildsOf([branch('main', 16)], [branch('9.6', 30)])).toEqual([
        'Failed builds',
        '**16** of 509 (3%) on `main` · `kibana-on-merge`',
        '**30** of 509 (6%) on `9.6` · `kibana-on-merge`',
      ]);
    });

    it('name the pipelines judged together the test failed on, the one it failed the most builds on first', () => {
      const [error] = flakyTest().errors;
      const base = flakyReport([
        flakyTest({
          errors: [
            {
              ...error,
              byPipeline: [
                { pipeline: 'kibana-on-merge', buildsCount: 2, buildIds: buildIds('merge', 2) },
                {
                  pipeline: 'kibana-batch-testing',
                  buildsCount: 3,
                  buildIds: buildIds('batch', 3),
                },
                { pipeline: 'kibana-fips', buildsCount: 9, buildIds: buildIds('fips', 9) },
              ],
            },
            // builds the first error counts already
            {
              ...error,
              key: 'other',
              byPipeline: [
                { pipeline: 'kibana-on-merge', buildsCount: 2, buildIds: buildIds('merge', 2) },
              ],
            },
          ],
        }),
      ]);
      const report = {
        ...base,
        scope: {
          ...base.scope,
          pipelines: ['kibana-on-merge', 'kibana-batch-testing', 'kibana-fips'],
          judgedTogether: ['kibana-on-merge', 'kibana-batch-testing'],
        },
      };
      expect(
        testsOf(renderFlakySuiteIssueBody(groupIntoSuites(report.flaky)[0], { report }))[1].at(-1)
      ).toBe('🔴 **49** of 509 (10%) · `kibana-batch-testing`, `kibana-on-merge`');
    });
  });

  it('counts and marks the pull requests its own tests failed in, not those of the whole file', () => {
    const names = (count: number) =>
      Array.from({ length: count }, (_, index) => `someone:branch-${index}`);
    const pullRequests = (
      ofSuite: number,
      ofFile = ofSuite,
      pipelines = ['kibana-pull-request']
    ) => {
      const report = flakyReport(
        [flakyTest({ errors: [{ ...flakyTest().errors[0], branches: names(ofSuite) }] })],
        [
          {
            filePath: SUITE_PATH,
            framework: 'playwright',
            testIds: [flakyTest().testId],
            byPipeline: pipelines.map((pipeline) =>
              pipelineStats({
                pipeline,
                failedBranches: ofFile,
                failedBranchNames: names(ofFile),
              })
            ),
          },
        ]
      );
      const body = renderFlakySuiteIssueBody(groupIntoSuites(report.flaky, report.files)[0], {
        report,
      });
      return placesOf(body, 'Branch').filter((place) => place.includes('Pull requests'));
    };
    expect(pullRequests(99)).toEqual(['Pull requests · 99 PRs']);
    expect(pullRequests(100)).toEqual(['🔴 Pull requests · 100 PRs']);
    // the file failed in more, with its other suites: the row has the count the mark goes by
    expect(pullRequests(99, 130)).toEqual(['Pull requests · 99 PRs']);
    expect(pullRequests(100, 130)).toEqual(['🔴 Pull requests · 100 PRs']);
    // no error of the suite names a pull request: the file's count is all there is
    expect(pullRequests(0, 12)).toEqual(['Pull requests · 12 PRs']);
    // the suite's can't be told apart by pipeline
    expect(pullRequests(100, 130, ['kibana-pull-request', 'kibana-other-pull-request'])).toEqual([
      '🔴 Pull requests · `kibana-pull-request` · 130 PRs',
      '🔴 Pull requests · `kibana-other-pull-request` · 130 PRs',
    ]);
  });

  it('says on how many days of the window a test failed, when the report records them', () => {
    const [main] = flakyTest().byBranch;
    const daysOf = (days: { failedDaysAgo?: number[]; ranDaysAgo?: number[] }) => {
      const report = flakyReport([flakyTest({ byBranch: [{ ...main, ...days }] })]);
      const [header, values] = testsOf(
        renderFlakySuiteIssueBody(groupIntoSuites(report.flaky)[0], { report })
      );
      const at = header.indexOf('Days failed');
      return at === -1 ? undefined : values[at];
    };
    expect(daysOf({ failedDaysAgo: [0, 1, 2, 3, 4, 5, 6] })).toBe('**7** of last 7');
    expect(daysOf({ failedDaysAgo: [0, 3] })).toBe('**2** of last 7');
    // a report written before the days were recorded
    expect(daysOf({ failedDaysAgo: undefined, ranDaysAgo: undefined })).toBeUndefined();
  });

  it('lists at most as many tests as a comment does, then counts the rest', () => {
    const tests = Array.from({ length: 16 }, (_, position) =>
      flakyTest({ testId: `t${position}`, title: `test ${position}`, failedBuilds: 40 - position })
    );
    const report = flakyReport(tests);
    const body = renderFlakySuiteIssueBody(groupIntoSuites(report.flaky)[0], { report });
    expect(testsOf(body)).toHaveLength(16);
    expect(body).toContain('| `test 14` |');
    expect(body).not.toContain('| `test 15` |');
    expect(body).toContain(' |\n\nand 1 more flaky test in this file.\n\n**Owners**');
  });

  it('shows where it failed in tables: by branch, by environment, then the other pipelines collapsed', () => {
    const { suite, report } = singleTestReport();
    const body = renderFlakySuiteIssueBody(suite, { report });
    const strip = ['🟥', '🟩', '🟥', '🟥', '🟩', '🟥', '🟥'].join('\u2060');
    expect(body).toContain(
      [
        '### By branch',
        '',
        '| Branch | Last&nbsp;7&nbsp;days | Runs it failed in | Latest failure |',
        '|---|---|---|---|',
        // its pull requests are the file's, on the pipeline that builds them
        // the pull request its error names, with the runs of the file there
        '| Pull requests · `main`, 1 PR | - | **70**&nbsp;of&nbsp;661&nbsp;(11%) | ' +
          '[#498441](https://buildkite.com/elastic/kibana-pull-request/builds/498441#0199-abcd),&nbsp;8&nbsp;Sep |',
        // a branch of the report scope, by the counts of the worst test
        `| \`main\` | ${strip} | **49**&nbsp;of&nbsp;509&nbsp;(10%) | ` +
          '[#12345](https://buildkite.com/elastic/kibana-on-merge/builds/12345#0199-abcd),&nbsp;9&nbsp;Sep |',
        '',
        // no retries known: every day it failed on is red
        "<sub>🟩 no failures · 🟥 failed · ⬜ didn't run · one square per day, oldest first</sub>",
        '',
        '### By environment',
        '',
        '| Environment | Runs it failed in | Latest failure |',
        '|---|---|---|',
        '| 🟡 Stateful, local | **49**&nbsp;of&nbsp;509&nbsp;(10%) | ' +
          '[#12345](https://buildkite.com/elastic/kibana-on-merge/builds/12345#0199-abcd),&nbsp;9&nbsp;Sep |',
        '| 🟢 Serverless Observability (complete), local | 0&nbsp;of&nbsp;426 | - |',
        '',
        // what the marks and local mean, once under the table rather than on every row
        '<sub>🟡 failed in some runs · 🟢 no failures · pull requests not counted</sub>',
        '<sub>**Local**: Kibana and Elasticsearch run on the same machine as the tests, not on ' +
          'Elastic Cloud. Serverless is simulated.</sub>',
        '',
        '<details>',
        '<summary>Other pipelines it failed on</summary>',
        '',
        '| Pipeline · branch | Last&nbsp;7&nbsp;days | Runs it failed in | Latest failure |',
        '|---|---|---|---|',
        // a report written before the names and the build were recorded
        '| `kibana-elasticsearch-snapshot-verify` · 1 | - | 1&nbsp;of&nbsp;5&nbsp;(20%) | 9&nbsp;Sep |',
        '',
        '</details>',
      ].join('\n')
    );
  });

  it('has one row per branch of the pipelines judged together, and one for a pipeline judged on its own', () => {
    const [main] = flakyTest().byBranch;
    const fips = { ...main, pipeline: 'kibana-fips', builds: 14, failedBuilds: 4 };
    const base = flakyReport(
      [flakyTest({ byBranch: [main, { ...main, branch: '9.6', failedBuilds: 0 }, fips] })],
      [
        {
          filePath: SUITE_PATH,
          framework: 'playwright',
          testIds: [flakyTest().testId],
          byPipeline: [
            pipelineStats(),
            pipelineStats({ pipeline: 'kibana-batch-testing', builds: 6, failedBuilds: 2 }),
            pipelineStats({ pipeline: 'kibana-fips', builds: 14, failedBuilds: 4 }),
            pipelineStats({
              pipeline: 'kibana-elasticsearch-snapshot-verify',
              builds: 5,
              failedBuilds: 1,
            }),
          ],
        },
      ]
    );
    const report = {
      ...base,
      scope: {
        ...base.scope,
        pipelines: ['kibana-on-merge', 'kibana-batch-testing', 'kibana-fips'],
        judgedTogether: ['kibana-on-merge', 'kibana-batch-testing'],
      },
    };
    const body = renderFlakySuiteIssueBody(groupIntoSuites(report.flaky, report.files)[0], {
      report,
    });
    // the pipelines judged together share the row of their branch, in words that need no pipeline
    expect(placesOf(body, 'Branch')).toEqual(['`main`', '`main` with FIPS', '`9.6`']);
    // outside the report scope: by pipeline, with the branches it failed on
    expect(placesOf(body, 'Pipeline · branch')).toEqual([
      '`kibana-elasticsearch-snapshot-verify` · `main`',
    ]);
  });

  it('sums up the branches it ran on without failing in one row, when there are several', () => {
    const [main] = flakyTest().byBranch;
    const passing = (branch: string, builds: number) => ({
      branch,
      builds,
      failedBuilds: 0,
      buildFailRate: 0,
      ranDaysAgo: [0, 1],
      failedDaysAgo: [],
    });
    const rendered = (branches: Array<ReturnType<typeof passing>>) => {
      const report = flakyReport([flakyTest({ byBranch: [main, ...branches] })]);
      return renderFlakySuiteIssueBody(groupIntoSuites(report.flaky)[0], { report });
    };
    const ranOnTwoDays = ['⬜', '⬜', '⬜', '⬜', '⬜', '🟩', '🟩'].join('\u2060');

    // a single one keeps its row
    expect(placesOf(rendered([passing('9.6', 80)]), 'Branch')).toEqual(['`main`', '`9.6`']);
    // a few are all named, with the runs of them all
    expect(rendered([passing('9.6', 80), passing('9.5', 60)])).toContain(
      `\n| 2 other branches: \`9.6\`, \`9.5\` | ${ranOnTwoDays} | 0&nbsp;of&nbsp;140 | - |\n`
    );
    // more than that: those it ran the most on
    expect(
      placesOf(
        rendered([passing('8.19', 20), passing('9.6', 80), passing('9.4', 40), passing('9.5', 60)]),
        'Branch'
      )
    ).toEqual(['`main`', '4 other branches, e.g. `9.6`, `9.5`, `9.4`']);
  });

  it('names each environment in words, a pipeline judged on its own apart from the others', () => {
    const target = (
      mode: string,
      type: string,
      failedBuilds: number,
      pipeline?: string,
      scope?: string
    ) => ({
      mode,
      type,
      builds: 100,
      failedBuilds,
      buildFailRate: failedBuilds / 100,
      ...(pipeline ? { pipeline } : {}),
      ...(scope ? { scope } : {}),
    });
    const report = flakyReport([
      flakyTest({
        byTarget: [
          target('stateful-classic', 'local', 9),
          target('stateful-classic', 'local', 8, 'kibana-fips', 'fips-daily'),
          target('serverless-security_complete', 'local', 7, 'kibana-fips', 'fips-daily'),
          target('serverless-observability_logs_essentials', 'local', 6),
          target(
            'stateful-classic',
            'local',
            5,
            'kibana-es-forward',
            'es-forward-compatibility-9.7'
          ),
          target('stateful-classic', 'local', 4, 'kibana-other'),
          target('serverless-search', 'cloud', 3, 'appex-qa-serverless-kibana-scout-tests'),
          target('stateful-classic', 'cloud', 0, 'appex-qa-stateful-kibana-scout-tests'),
          target('serverless-vectordb', 'local', 0),
          // a run that recorded no target
          target('unknown', 'local', 2),
        ],
      }),
    ]);
    const body = renderFlakySuiteIssueBody(groupIntoSuites(report.flaky)[0], { report });
    const [, environments] = body.match(/\| Environment \|[^\n]*\n\|[-|]+\n((?:\|[^\n]*\n)+)/)!;
    expect(environments.match(/^\| [^|]+/gm)).toEqual([
      '| 🟡 Stateful, local ',
      '| 🟡 Stateful, local with FIPS ',
      '| 🟡 Serverless Security (complete), local with FIPS ',
      '| 🟡 Serverless Observability (logs essentials), local ',
      '| 🟡 Stateful, local with Elasticsearch 9.7 ',
      '| 🟡 Stateful, local (`kibana-other`) ',
      '| 🟡 Serverless Search, on Elastic Cloud (MKI) ',
      '| 🟢 Serverless VectorDB, local ',
      '| 🟢 Stateful, on Elastic Cloud (ECH) ',
    ]);

    // a suite of a framework without targets has no environments
    const jest = flakyReport([
      flakyTest({ framework: 'jest', byTarget: [target('unknown', 'local', 2)] }),
    ]);
    expect(
      renderFlakySuiteIssueBody(groupIntoSuites(jest.flaky)[0], { report: jest })
    ).not.toContain('By environment');
  });

  it('sums up the environments it ran on without failing, a row for those that ran in the same places', () => {
    const target = (mode: string, type: string, failedBuilds: number, builds = 100) => ({
      mode,
      type,
      builds,
      failedBuilds,
      buildFailRate: failedBuilds / builds,
    });
    const report = flakyReport([
      flakyTest({
        byTarget: [
          target('stateful-classic', 'local', 9),
          target('serverless-observability_complete', 'local', 0, 40),
          target('serverless-observability_complete', 'cloud', 0, 10),
          target('serverless-observability_logs_essentials', 'local', 0, 30),
          target('serverless-observability_logs_essentials', 'cloud', 0, 5),
          target('serverless-search', 'local', 0, 20),
          // failed locally, so its runs on Elastic Cloud keep a row of their own
          target('stateful-classic', 'cloud', 0, 12),
        ],
      }),
    ]);
    const body = renderFlakySuiteIssueBody(groupIntoSuites(report.flaky)[0], { report });
    expect(placesOf(body, 'Environment')).toEqual([
      '🟡 Stateful, local',
      '🟢 Serverless Observability (complete, logs essentials): local, on Elastic Cloud (MKI)',
      '🟢 Serverless Search, local',
      '🟢 Stateful, on Elastic Cloud (ECH)',
    ]);
    expect(body).toContain('on Elastic Cloud (MKI) | 0&nbsp;of&nbsp;85 | - |');
  });

  it('says under the environments what the marks and local mean, as far as its rows need it', () => {
    const target = (mode: string, type: string, failedBuilds = 0) => ({
      mode,
      type,
      builds: 100,
      failedBuilds,
      buildFailRate: failedBuilds / 100,
    });
    const noteOf = (
      byTarget: Array<ReturnType<typeof target>>,
      pipelines = ['kibana-on-merge']
    ): string[] => {
      const { report: base } = singleTestReport();
      const report = {
        ...base,
        scope: { ...base.scope, pipelines },
        flaky: base.flaky.map((test) => ({ ...test, byTarget })),
      };
      const body = renderFlakySuiteIssueBody(groupIntoSuites(report.flaky, report.files)[0], {
        report,
      });
      const [, note] = body.match(
        /\| Environment \|[^\n]*\n(?:\|[^\n]*\n)+\n((?:<sub>[^\n]*\n)+)/
      )!;
      return note.trimEnd().split('\n');
    };
    const marks = '<sub>🟡 failed in some runs · 🟢 no failures · pull requests not counted</sub>';
    const local =
      '<sub>**Local**: Kibana and Elasticsearch run on the same machine as the tests, not on ' +
      'Elastic Cloud.';

    // a serverless environment that ran locally: a simulation of it
    expect(
      noteOf([target('stateful-classic', 'local', 9), target('serverless-search', 'local')])
    ).toEqual([marks, `${local} Serverless is simulated.</sub>`]);
    // nothing serverless ran locally
    expect(
      noteOf([target('stateful-classic', 'local', 9), target('serverless-search', 'cloud')])
    ).toEqual([marks, `${local}</sub>`]);
    // nothing ran locally: no word to explain
    expect(noteOf([target('serverless-search', 'cloud', 3)])).toEqual([marks]);
    // the pipeline that builds the pull requests is in the report scope: its runs are counted
    expect(
      noteOf([target('serverless-search', 'cloud', 3)], ['kibana-on-merge', 'kibana-pull-request'])
    ).toEqual(['<sub>🟡 failed in some runs · 🟢 no failures</sub>']);
  });

  it('tells the days a retry rescued every failure of apart from the others, when the report knows them', () => {
    const [main] = flakyTest().byBranch;
    const report = flakyReport(
      [flakyTest({ byBranch: [{ ...main, unrecoveredDaysAgo: [0, 4] }] })],
      [
        {
          filePath: SUITE_PATH,
          framework: 'playwright',
          testIds: [flakyTest().testId],
          byPipeline: [
            pipelineStats({
              pipeline: 'kibana-pull-request',
              failedBranchNames: ['a:x', 'b:y'],
              failedDaysAgo: [1, 2],
              ranDaysAgo: [0, 1, 2],
              unrecoveredDaysAgo: [],
            }),
            // a pipeline outside the report scope
            pipelineStats({
              pipeline: 'kibana-elasticsearch-serverless-verify-and-promote',
              builds: 65,
              failedBuilds: 2,
              buildFailRate: 2 / 65,
              failedDaysAgo: [3],
              ranDaysAgo: [0, 1, 2, 3, 4, 5, 6],
              unrecoveredDaysAgo: [3],
            }),
          ],
        },
      ]
    );
    const body = renderFlakySuiteIssueBody(groupIntoSuites(report.flaky, report.files)[0], {
      report,
    });
    const strip = (squares: string[]) => squares.join('\u2060');
    const pullRequests = strip(['⬜', '⬜', '⬜', '⬜', '🟨', '🟨', '🟩']);
    expect(body).toContain(`| \`main\` | ${strip(['🟨', '🟩', '🟥', '🟨', '🟩', '🟨', '🟥'])} |`);
    expect(body).toContain(
      '<sub>🟩 no failures · 🟨 failed, then passed on a retry · 🟥 failed, even after retries · ' +
        "⬜ didn't run · one square per day, oldest first</sub>"
    );
    expect(body).toContain(`| Pull requests · 1 PR | ${pullRequests} |`);
    expect(body).toContain(
      '| `kibana-elasticsearch-serverless-verify-and-promote` · `main` | ' +
        `${strip(['🟩', '🟩', '🟩', '🟥', '🟩', '🟩', '🟩'])} | 2&nbsp;of&nbsp;65&nbsp;(3%) | `
    );
    // the days of the test are those of its branches: the pull requests are the file's
    expect(testsOf(body)[1].slice(1)).toEqual([
      '**Top 1**',
      '**5** of last 7',
      '🔴 **49** of 509 (10%) · `kibana-on-merge`',
    ]);
  });

  it('tells no retries apart when a row that failed does not know them, so the legend is true of every row', () => {
    const [main] = flakyTest().byBranch;
    const report = flakyReport(
      // a test left unchecked for breakages: its branches have no days no retry rescued
      [flakyTest({ byBranch: [{ ...main, unrecoveredDaysAgo: undefined }] })],
      [
        {
          filePath: SUITE_PATH,
          framework: 'playwright',
          testIds: [flakyTest().testId],
          byPipeline: [
            pipelineStats({
              pipeline: 'kibana-pull-request',
              failedBranchNames: ['a:x', 'b:y'],
              failedDaysAgo: [1, 2],
              ranDaysAgo: [0, 1, 2],
              unrecoveredDaysAgo: [],
            }),
          ],
        },
      ]
    );
    const body = renderFlakySuiteIssueBody(groupIntoSuites(report.flaky, report.files)[0], {
      report,
    });
    const strip = (squares: string[]) => squares.join('\u2060');
    expect(body).toContain(
      "<sub>🟩 no failures · 🟥 failed · ⬜ didn't run · one square per day, oldest first</sub>"
    );
    expect(body).not.toContain('🟨');
    // the pull requests know a retry rescued them, yet are told like the branch
    expect(body).toContain(
      `| Pull requests · 1 PR | ${strip(['⬜', '⬜', '⬜', '⬜', '🟥', '🟥', '🟩'])} |`
    );
  });

  it('has a row for the branches it ran on without failing, and marks the branches it is skipped on', () => {
    const { suite, report } = multiTestReport();
    const skippedOn92 = {
      ...suite,
      tests: suite.tests.map((test) => ({
        ...test,
        byBranch: test.byBranch.map((stats) =>
          stats.branch === '9.2' ? { ...stats, skipped: true } : stats
        ),
      })),
    };
    const body = renderFlakySuiteIssueBody(skippedOn92, { report });
    expect(body).toContain('| `9.2` · ⏭️ skipped |');
    expect(body).toContain('| `9.1` | - | 0&nbsp;of&nbsp;58 | - |');
    // no day recorded anywhere, so no squares to explain
    expect(body).not.toContain('one square per day');
  });

  it("shows the suite's most common error in full and the next ones collapsed, merged across tests", () => {
    const { suite, report } = multiTestReport();
    const body = renderFlakySuiteIssueBody(suite, { report });
    // 20 builds of test a and 3 of test b, two of which are a's: a build failing both counts once
    expect(body).toContain(
      '\n\n### Errors\n\n**100% of failed runs** (21 / 21) · Latest: ' +
        '[kibana-on-merge #12350](https://buildkite.com/elastic/kibana-on-merge/builds/12350#0199-b000), 9 Sep. ' +
        'Hit by `does not keep a hidden histogram after visiting Dashboard` and ' +
        '`reverts breakdown, interval, and visibility on a saved session`.\n\n' +
        // the newest failure's message
        '```text\nError: expect(locator).toBeVisible() failed\n\nLocator: chart | pipe\n\nfrom b\n```'
    );
    // its one build also hit the first error, so the shares add up to more than 100%
    expect(body).toContain(
      '<details>\n<summary>1 more error</summary>\n\n**5% of failed runs** (1 / 21) · Latest: ' +
        '[kibana-on-merge #12200](https://buildkite.com/elastic/kibana-on-merge/builds/12200), 7 Sep. ' +
        'Hit by `reverts breakdown, interval, and visibility on a saved session`.\n\n' +
        '```text\nTimeoutError: page.waitForSelector: Timeout 10000ms exceeded.\n```\n\n</details>'
    );
    // the pull-request-only error is counted, not shown
    expect(body).not.toContain('Cannot read properties of undefined');
    expect(body).toContain('</details>\n\n*Errors that only appeared in PR builds were excluded.*');
  });

  it('links the newest failure on a pipeline of the report scope rather than a newer pull request', () => {
    const [error] = flakyTest().errors;
    const [onMerge, pullRequest] = error.byPipeline;
    const rendered = (byPipeline: typeof error.byPipeline) => {
      const report = flakyReport([
        flakyTest({
          errors: [
            {
              ...error,
              byPipeline,
              lastFailedAt: new Date('2026-09-09T08:00:00.000Z'),
              lastFailedBuildUrl: 'https://buildkite.com/elastic/kibana-pull-request/builds/498500',
              lastFailedJobId: '0199-pr',
            },
          ],
        }),
      ]);
      return renderFlakySuiteIssueBody(groupIntoSuites(report.flaky)[0], { report });
    };
    const pullRequestFailure = {
      ...pullRequest,
      lastFailedAt: new Date('2026-09-09T08:00:00.000Z'),
      lastFailedBuildUrl: 'https://buildkite.com/elastic/kibana-pull-request/builds/498500',
      lastFailedJobId: '0199-pr',
    };

    expect(
      rendered([
        {
          ...onMerge,
          lastFailedAt: new Date('2026-09-07T06:12:00.000Z'),
          lastFailedBuildUrl: 'https://buildkite.com/elastic/kibana-on-merge/builds/12300',
          lastFailedJobId: '0199-merge',
        },
        pullRequestFailure,
      ])
    ).toContain(
      'Latest: [kibana-on-merge #12300](https://buildkite.com/elastic/kibana-on-merge/builds/12300#0199-merge), 7 Sep.'
    );
    // no build of the report scope is recorded: the newest of any pipeline
    expect(rendered([onMerge, pullRequestFailure])).toContain(
      'Latest: [kibana-pull-request #498500](https://buildkite.com/elastic/kibana-pull-request/builds/498500#0199-pr), 9 Sep.'
    );
  });

  it('keeps an error with no recorded branch, which cannot be shown to be pull request only', () => {
    const report = flakyReport([
      flakyTest({ errors: [{ ...flakyTest().errors[0], branches: [] }] }),
    ]);
    const body = renderFlakySuiteIssueBody(groupIntoSuites(report.flaky)[0], { report });
    expect(body).toContain('**100% of failed runs** (49 / 49) · Latest: ');
    expect(body).not.toContain('were excluded');
  });

  it('says so when every error was seen on pull request builds only', () => {
    const report = flakyReport([
      flakyTest({
        errors: [
          { ...flakyTest().errors[0], branches: ['a:x'] },
          { ...flakyTest().errors[0], key: 'other', branches: ['pull/7/head'] },
        ],
      }),
    ]);
    const body = renderFlakySuiteIssueBody(groupIntoSuites(report.flaky)[0], { report });
    expect(body).toContain(
      '\n\n### Errors\n\n*Errors that only appeared in PR builds were excluded.*\n\n'
    );
    expect(body).not.toContain('of failed runs');
  });

  it('caps the errors shown and says so when the report has none', () => {
    const errors = Array.from({ length: 6 }, (_, index) => ({
      ...flakyTest().errors[0],
      key: `k${index}`,
    }));
    const report = flakyReport([flakyTest({ errors })]);
    const body = renderFlakySuiteIssueBody(groupIntoSuites(report.flaky)[0], { report });
    expect(body).toContain('<summary>3 more errors</summary>');
    expect(body).toContain('and 2 more errors.\n\n</details>');

    const none = flakyReport([flakyTest({ errors: [] })]);
    expect(renderFlakySuiteIssueBody(groupIntoSuites(none.flaky)[0], { report: none })).toContain(
      '\n\nNo failure messages were recorded for this suite.\n\n'
    );
  });

  it('names the owners under the tests', () => {
    const { suite, report } = singleTestReport();
    expect(renderFlakySuiteIssueBody(suite, { report })).toContain(
      ' |\n\n**Owners** `elastic/obs-signals-logs-team`\n\n### By branch'
    );

    const multi = multiTestReport();
    expect(renderFlakySuiteIssueBody(multi.suite, { report: multi.report })).toContain(
      '\n\n**Owners** `elastic/obs-signals-logs-team`, `elastic/kibana-data-discovery`, ' +
        '`elastic/other-team`\n\n### By branch'
    );
  });

  it('renders a single-test suite', () => {
    const { suite, report } = singleTestReport();
    expect(renderFlakySuiteIssueBody(suite, { report })).toMatchSnapshot();
  });

  it('renders a multi-test suite with distinct failures, a skipped note and related issues', () => {
    const { suite, report } = multiTestReport();
    expect(renderFlakySuiteIssueBody(suite, { report, relatedIssues: [7, 8] })).toMatchSnapshot();
  });

  it('lists the issues it replaces at the end of the line under the tests', () => {
    const { suite, report } = multiTestReport();
    const body = renderFlakySuiteIssueBody(suite, {
      report,
      relatedIssues: [10],
      previousIssues: new Map([
        ['a', [7]],
        ['c', [9, 7]],
      ]),
    });

    expect(body).toContain(
      '`elastic/other-team` · Previously tracked in #7, #9.\n\n### By branch\n\n'
    );
    expect(
      getIssueMetadata(body, 'suite.previousIssues', undefined, FLAKY_TEST_SUITE_METADATA_PREFIX)
    ).toEqual([7, 9]);
    // none when no test was tracked before
    expect(renderFlakySuiteIssueBody(suite, { report, previousIssues: new Map() })).not.toContain(
      'Previously tracked'
    );
  });

  it('records the suite and the first report snapshot in the metadata', () => {
    const { suite, report } = singleTestReport();
    const body = renderFlakySuiteIssueBody(suite, { report });

    expect(readFlakySuiteIssueMetadata(body)).toEqual({
      'suite.filePath': SUITE_PATH,
      'suite.title': 'Default status alert',
      'suite.framework': 'playwright',
      'suite.testIds': [suite.tests[0].testId],
      'suite.branches': ['main'],
      'suite.pipelines': ['kibana-on-merge'],
      'report.generatedAt': '2026-09-09T09:04:41.000Z',
      'report.count': 1,
      'report.history': [
        { generatedAt: '2026-09-09T09:04:41.000Z', builds: 509, failedBuilds: 49 },
      ],
      'report.shownTestIds': [suite.tests[0].testId],
      // 49 failed builds on `main`
      'report.highImpactAt': '2026-09-09T09:04:41.000Z',
    });
    expect(readFlakySuiteIssueMetadata('no metadata here')).toBeUndefined();
  });

  it('lists the tests with their numbers, shows where they failed and their errors, then what happens next', () => {
    const { suite, report } = singleTestReport();
    const body = renderFlakySuiteIssueBody(suite, { report });

    expect(body.match(/^### .*/gm)).toEqual(['### By branch', '### By environment', '### Errors']);
    // the tests and the owners come before the first heading
    expect(body.indexOf('|  | Test |')).toBeLessThan(body.indexOf('**Owners**'));
    expect(body.indexOf('**Owners**')).toBeLessThan(body.indexOf('### By branch'));
    expect(body).toMatch(/\n\n### Errors\n\n\*\*100% of failed runs\*\*/);
    expect(body).toContain(
      '\n```\n\n> [!TIP]\n> An AI agent reviews these failures and comments here with the ' +
        'likely cause, and opens a draft fix PR when the fix is clear. To skip the test in the meantime, ' +
        'ask #kibana-operations to `/skip` it, or skip it manually.\n\n' +
        '<sub>This report refreshes every 12 hours while the suite stays flaky.</sub>\n\n<!-- kibanaCiData'
    );
  });

  it('ends with what happens next, after the possibly related issues', () => {
    const { suite, report } = singleTestReport();
    expect(renderFlakySuiteIssueBody(suite, { report, relatedIssues: [7, 8] })).toContain(
      '\n\nPossibly related: #7, #8.\n\n> [!TIP]\n> An AI agent reviews these failures'
    );
  });

  it('records the branches to skip the suite on and the pipelines it failed on', () => {
    const branch = (name: string, failedBuilds: number) => ({
      branch: name,
      builds: 100,
      failedBuilds,
      buildFailRate: failedBuilds / 100,
    });
    const tests = [
      flakyTest({
        testId: 'a',
        byBranch: [
          branch('main', 2),
          branch('9.2', 8),
          branch('someone:fix-it', 9),
          branch('9.1', 0),
        ],
      }),
      flakyTest({ testId: 'b', title: 'another test', byBranch: [branch('main', 6)] }),
    ];
    const base = flakyReport(tests, [
      {
        filePath: SUITE_PATH,
        framework: 'playwright',
        testIds: ['a', 'b'],
        byPipeline: [
          pipelineStats({ lastFailedAt: new Date('2026-09-09T06:12:00.000Z') }),
          pipelineStats({
            pipeline: 'appex-qa-serverless-kibana-scout-tests',
            lastFailedAt: new Date('2026-09-08T06:12:00.000Z'),
          }),
          pipelineStats({ pipeline: 'kibana-pull-request' }),
          pipelineStats({ pipeline: 'appex-qa-stateful-kibana-scout-tests', failedBuilds: 0 }),
        ],
      },
    ]);
    const report = {
      ...base,
      scope: {
        ...base.scope,
        pipelines: [
          'kibana-on-merge',
          'appex-qa-serverless-kibana-scout-tests',
          'appex-qa-stateful-kibana-scout-tests',
        ],
      },
    };
    const [suite] = groupIntoSuites(report.flaky, report.files);

    const metadata = readFlakySuiteIssueMetadata(renderFlakySuiteIssueBody(suite, { report }));

    // by the worst test's failed builds on each branch; pull requests and clean branches left out
    expect(metadata?.['suite.branches']).toEqual(['9.2', 'main']);
    // out-of-scope and clean pipelines left out, the latest failure last
    expect(metadata?.['suite.pipelines']).toEqual([
      'appex-qa-serverless-kibana-scout-tests',
      'kibana-on-merge',
    ]);
  });
});

describe('refreshing a suite issue', () => {
  const previous: RecordedFlakySuiteIssueMetadata = {
    'suite.filePath': SUITE_PATH,
    'suite.title': 'Default status alert',
    'suite.framework': 'playwright',
    'suite.testIds': ['no-longer-flaky'],
    'suite.branches': ['9.3'],
    'suite.pipelines': ['kibana-on-merge', 'appex-qa-stateful-kibana-scout-tests'],
    'report.generatedAt': '2026-09-08T09:04:41.000Z',
    'report.count': 3,
    'report.history': [
      { generatedAt: '2026-09-07T09:04:41.000Z', builds: 400, failedBuilds: 20 },
      { generatedAt: '2026-09-08T09:04:41.000Z', builds: 450, failedBuilds: 25 },
    ],
  };

  /** The body as filed from an older report, with `previous` as its metadata. */
  const filedBody = (metadata: RecordedFlakySuiteIssueMetadata = previous) =>
    updateIssueMetadata(
      '1 test in the suite appears to be flaky:\n\n| Test | Flaky branches |\n|---|---|\n| creates default alert | **`main` 5% (20 / 400)** |',
      metadata,
      FLAKY_TEST_SUITE_METADATA_PREFIX
    );
  const textOf = (body: string) => body.replace(/\n\n<!-- kibanaCiData = .* -->$/, '');

  it('rewrites the text of a flaky issue with the report, keeping its hidden metadata', () => {
    const { suite, report } = singleTestReport();
    // the failed test reporter records its own data next to the suite's
    const filed = updateIssueMetadata(filedBody(), { 'test.failCount': 3 });

    const refreshed = refreshFlakySuiteIssueBody(filed, suite, {
      report,
      previous,
      comment: false,
      previousIssues: [40, 43],
      relatedIssues: [7],
    });

    expect(textOf(refreshed)).toBe(
      textOf(
        renderFlakySuiteIssueBody(suite, {
          report,
          relatedIssues: [7],
          previousIssues: new Map([[suite.tests[0].testId, [40, 43]]]),
        })
      )
    );
    expect(refreshed).toContain('· Previously tracked in #40, #43.\n\n### By branch');
    expect(refreshed).toContain('Possibly related: #7.');
    expect(getIssueMetadata(refreshed, 'test.failCount')).toBe(3);
    expect(
      getIssueMetadata(
        refreshed,
        'suite.previousIssues',
        undefined,
        FLAKY_TEST_SUITE_METADATA_PREFIX
      )
    ).toEqual([40, 43]);
    expect(readFlakySuiteIssueMetadata(refreshed)).toEqual(
      readFlakySuiteIssueMetadata(
        refreshFlakySuiteIssueMetadata(filed, suite, { report, previous, comment: false })
      )
    );
  });

  it('takes the UTC day in two halves for the rewrite, from 00:00 and from 12:00', () => {
    // the report is generated at 09:04
    const { report } = singleTestReport();
    const recordedAt = (time: string) => ({ ...previous, 'report.generatedAt': time });

    expect(hasReportOfTheHalfDay(recordedAt('2026-09-09T00:06:00.000Z'), report)).toBe(true);
    expect(hasReportOfTheHalfDay(recordedAt('2026-09-08T23:58:00.000Z'), report)).toBe(false);
    expect(
      hasReportOfTheHalfDay(recordedAt('2026-09-09T09:04:41.000Z'), {
        ...report,
        generatedAt: new Date('2026-09-09T12:06:00.000Z'),
      })
    ).toBe(false);
    expect(hasReportOfTheHalfDay({ ...previous, 'report.generatedAt': undefined }, report)).toBe(
      false
    );
  });

  it('links the comment to the latest report and dates its figures', () => {
    expect(
      descriptionUpdatedNote(
        singleTestReport().report,
        'https://github.com/elastic/appex-qa-ai/issues/42'
      )
    ).toBe(
      '<sub>↻ [View latest report](https://github.com/elastic/appex-qa-ai/issues/42) · This update covers 2–9 Sep.</sub>'
    );
  });

  it('takes an issue as filed flaky by its title', () => {
    expect(hasFlakySuiteIssueTitle('Flaky Scout UI suite: Default status alert')).toBe(true);
    expect(hasFlakySuiteIssueTitle('Failing Scout UI suite: Default status alert')).toBe(false);
  });

  it('only brings the metadata up to the report for an issue that keeps its text', () => {
    const { suite, report } = singleTestReport();

    const refreshed = refreshFlakySuiteIssueMetadata(filedBody(), suite, {
      report,
      previous,
      comment: false,
    });

    expect(textOf(refreshed)).toBe(textOf(filedBody()));
    expect(refreshed).not.toContain('49 / 509');
    expect(readFlakySuiteIssueMetadata(refreshed)?.['report.generatedAt']).toBe(
      '2026-09-09T09:04:41.000Z'
    );
  });

  it('keeps the test ids and branches it recorded and moves pipelines it no longer fails on first', () => {
    const { suite, report } = singleTestReport();

    const metadata = readFlakySuiteIssueMetadata(
      refreshFlakySuiteIssueMetadata(filedBody(), suite, { report, previous, comment: false })
    );

    expect(metadata).toEqual({
      ...previous,
      'suite.testIds': [suite.tests[0].testId, 'no-longer-flaky'],
      'suite.branches': ['main', '9.3'],
      'suite.pipelines': ['appex-qa-stateful-kibana-scout-tests', 'kibana-on-merge'],
      'report.generatedAt': '2026-09-09T09:04:41.000Z',
      'report.count': 4,
      'report.history': [
        ...previous['report.history'],
        { generatedAt: '2026-09-09T09:04:41.000Z', builds: 509, failedBuilds: 49 },
      ],
      // high impact for the first time, with 49 failed builds on `main`
      'report.highImpactAt': '2026-09-09T09:04:41.000Z',
    });
  });

  it('records this report as the last comment when the refresh comments, else keeps the last one', () => {
    const { suite, report } = singleTestReport();
    const commented = { ...previous, 'report.commentedAt': '2026-09-08T09:04:41.000Z' };

    const commenting = readFlakySuiteIssueMetadata(
      refreshFlakySuiteIssueMetadata(filedBody(), suite, { report, previous, comment: true })
    );
    const silent = readFlakySuiteIssueMetadata(
      refreshFlakySuiteIssueMetadata(filedBody(commented), suite, {
        report,
        previous: commented,
        comment: false,
      })
    );

    expect(commenting?.['report.commentedAt']).toBe('2026-09-09T09:04:41.000Z');
    expect(silent?.['report.commentedAt']).toBe('2026-09-08T09:04:41.000Z');
  });

  it('adds the tests a comment shows to those the issue has shown, else keeps them as they are', () => {
    const { suite, report } = multiTestReport();
    const shown = { ...previous, 'report.shownTestIds': ['a', 'no-longer-flaky'] };
    const refresh = (metadata: RecordedFlakySuiteIssueMetadata, comment: boolean) =>
      readFlakySuiteIssueMetadata(
        refreshFlakySuiteIssueMetadata(filedBody(metadata), suite, {
          report,
          previous: metadata,
          comment,
        })
      )?.['report.shownTestIds'];

    expect(refresh(shown, true)).toEqual(['a', 'b', 'c', 'no-longer-flaky']);
    expect(refresh(shown, false)).toEqual(['a', 'no-longer-flaky']);
    // an issue filed before they were recorded starts with the tests of its next comment
    expect(refresh(previous, true)).toEqual(['a', 'b', 'c']);
    expect(refresh(previous, false)).toBeUndefined();
  });

  it('records as shown only the tests the comment names, so one it left out is newly flaky later', () => {
    const { suite, report } = multiTestReport();
    // b and c are flaky only on main, which is skipped: the comment names only a
    const skippedOnMain = {
      ...suite,
      tests: suite.tests.map((test) => ({
        ...test,
        byBranch: test.byBranch.map((stats) =>
          stats.branch === 'main' ? { ...stats, skipped: true } : stats
        ),
      })),
    };
    const shown = { ...previous, 'report.shownTestIds': ['a'] };

    const metadata = readFlakySuiteIssueMetadata(
      refreshFlakySuiteIssueMetadata(filedBody(shown), skippedOnMain, {
        report,
        previous: shown,
        comment: true,
      })
    );
    expect(metadata?.['report.shownTestIds']).toEqual(['a']);

    // main is no longer skipped: b and c are named for the first time
    const later = renderFlakySuiteIssueComment(suite, {
      report,
      reopened: false,
      previous: { ...shown, ...metadata },
    });
    expect(later).toContain(
      '`reverts breakdown, interval, and visibility on a saved session` (newly flaky)'
    );
    expect(later).toContain(
      '`persists hide/show of the histogram on a saved session` (newly flaky)'
    );
  });

  it('takes the report that filed the issue as the last one posted until a comment is recorded', () => {
    expect(lastPostedAt(previous)).toBe('2026-09-07T09:04:41.000Z');
    expect(lastPostedAt({ ...previous, 'report.commentedAt': '2026-09-08T09:04:41.000Z' })).toBe(
      '2026-09-08T09:04:41.000Z'
    );
    expect(lastPostedAt({ ...previous, 'report.history': [] })).toBeUndefined();
  });

  it('counts the reports of an issue filed before the count was recorded and caps the history', () => {
    const { suite, report } = singleTestReport();
    const history = Array.from({ length: 30 }, (_, day) => ({
      generatedAt: new Date(Date.UTC(2026, 7, day + 1)).toISOString(),
      builds: 100,
      failedBuilds: day,
    }));
    const uncounted = { ...previous, 'report.count': undefined, 'report.history': history };

    const metadata = readFlakySuiteIssueMetadata(
      refreshFlakySuiteIssueMetadata(filedBody(uncounted), suite, {
        report,
        previous: uncounted,
        comment: false,
      })
    );

    expect(metadata?.['report.count']).toBe(31);
    expect(metadata?.['report.history']).toHaveLength(30);
    expect(metadata?.['report.history'][0]).toEqual(history[1]);
    expect(metadata?.['report.history'][29].generatedAt).toBe('2026-09-09T09:04:41.000Z');
  });

  it('records one snapshot and one count a day, however often the report runs', () => {
    const { suite, report } = singleTestReport();
    const earlierToday = '2026-09-09T01:04:41.000Z';
    const recorded = {
      ...previous,
      'report.generatedAt': earlierToday,
      'report.count': 4,
      'report.history': [
        ...previous['report.history'],
        { generatedAt: earlierToday, builds: 500, failedBuilds: 48 },
      ],
    };

    const metadata = readFlakySuiteIssueMetadata(
      refreshFlakySuiteIssueMetadata(filedBody(recorded), suite, {
        report,
        previous: recorded,
        comment: true,
      })
    );

    expect(hasReportOfTheDay(recorded, report)).toBe(true);
    expect(hasReportOfTheDay(previous, report)).toBe(false);
    expect(hasReportOfTheDay({ ...previous, 'report.generatedAt': undefined }, report)).toBe(false);
    expect(metadata?.['report.generatedAt']).toBe('2026-09-09T09:04:41.000Z');
    expect(metadata?.['report.count']).toBe(4);
    expect(metadata?.['report.history']).toEqual(recorded['report.history']);
  });

  it('names the branch in the first line when it is a single one, and the test even when it is alone', () => {
    const { suite, report } = singleTestReport();

    expect(renderFlakySuiteIssueComment(suite, { report, reopened: false })).toBe(
      [
        'Still flaky on `main`',
        '',
        '- `creates default alert, triggers on down status, and recovers` failed in **10% of builds** (49 of 509). Last failure on [9 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12345#0199-abcd).',
      ].join('\n')
    );
    expect(renderFlakySuiteIssueComment(suite, { report, reopened: true })).toMatch(
      /^Flaky again after this issue was closed, on `main`\n\n- `creates default alert/
    );
  });

  it("names the branches on the test's line when there are several", () => {
    const { suite, report } = multiTestReport();

    expect(
      renderFlakySuiteIssueComment(
        { ...suite, tests: [suite.tests[0]] },
        { report, reopened: false }
      )
    ).toBe(
      [
        'Still flaky',
        '',
        '- `does not keep a hidden histogram after visiting Dashboard` failed in **10% of builds** (20 of 200) on `main`, **5% of builds** (3 of 64) on `9.2`. Last failure on [7 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12290#0199-9200).',
      ].join('\n')
    );
  });

  it('names on each line only the branches that test is flaky on, highest rate first', () => {
    const failedOn = (branch: string, builds: number, failedBuilds: number, day: number) => ({
      branch,
      builds,
      failedBuilds,
      buildFailRate: failedBuilds / builds,
      lastFailedAt: new Date(Date.UTC(2026, 8, day)),
      lastFailedBuildUrl: `https://buildkite.com/elastic/kibana-on-merge/builds/${day}`,
    });
    const report = flakyReport([
      // a single failure on 8.19 is not flaky there
      flakyTest({
        testId: 'a',
        title: 'flaky on main',
        byBranch: [failedOn('main', 400, 20, 9), failedOn('8.19', 60, 1, 7)],
      }),
      flakyTest({
        testId: 'b',
        title: 'flaky on 8.19',
        byBranch: [
          { branch: 'main', builds: 400, failedBuilds: 0, buildFailRate: 0 },
          failedOn('8.19', 60, 5, 8),
        ],
      }),
    ]);
    const [suite] = groupIntoSuites(report.flaky, report.files);

    expect(renderFlakySuiteIssueComment(suite, { report, reopened: false })).toBe(
      [
        '2 tests still flaky',
        '',
        '- `flaky on main` failed in **5% of builds** (20 of 400) on `main`. Last failure on [9 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/9).',
        '- `flaky on 8.19` failed in **8% of builds** (5 of 60) on `8.19`. Last failure on [8 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/8).',
      ].join('\n')
    );
  });

  it('counts a test flaky on its newest builds only on those', () => {
    const [main] = flakyTest().byBranch;
    // 3 of 366 is under the rate of the report, but all 3 are in the newest 15 builds
    const sudden = { ...main, builds: 366, failedBuilds: 3, buildFailRate: 3 / 366 };
    const report = flakyReport([
      flakyTest({ byBranch: [{ ...sudden, recentBuilds: 15, recentFailedBuilds: 3 }] }),
    ]);

    expect(
      renderFlakySuiteIssueComment(groupIntoSuites(report.flaky)[0], { report, reopened: false })
    ).toBe(
      [
        'Still flaky on `main`',
        '',
        '- `creates default alert, triggers on down status, and recovers` failed in 3 of the last 15 builds. Last failure on [9 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12345#0199-abcd).',
      ].join('\n')
    );
  });

  it('leaves out the branches every test of the suite is skipped on, and the tests that only failed there', () => {
    const { suite, report } = multiTestReport();
    const skippedOnMain = {
      ...suite,
      tests: suite.tests.map((test) => ({
        ...test,
        byBranch: test.byBranch.map((stats) =>
          stats.branch === 'main' ? { ...stats, skipped: true } : stats
        ),
      })),
    };

    expect(renderFlakySuiteIssueComment(skippedOnMain, { report, reopened: false })).toBe(
      [
        'Still flaky on `9.2`',
        '',
        '- `does not keep a hidden histogram after visiting Dashboard` failed in **5% of builds** (3 of 64). Last failure on [7 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12290#0199-9200).',
      ].join('\n')
    );
  });

  it("lists each test's own numbers on each branch, and says the suite is flaky again when the issue is reopened", () => {
    const { suite, report } = multiTestReport();

    // the clean 9.1 left out
    expect(renderFlakySuiteIssueComment(suite, { report, reopened: true })).toBe(
      [
        '3 tests flaky again after this issue was closed',
        '',
        '- `does not keep a hidden histogram after visiting Dashboard` failed in **10% of builds** (20 of 200) on `main`, **5% of builds** (3 of 64) on `9.2`. Last failure on [7 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12290#0199-9200).',
        '- `reverts breakdown, interval, and visibility on a saved session` failed in **10% of builds** (49 of 509) on `main`. Last failure on [9 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12345#0199-abcd).',
        '- `persists hide/show of the histogram on a saved session` failed in **10% of builds** (49 of 509) on `main`. Last failure on [9 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12345#0199-abcd).',
      ].join('\n')
    );
  });

  it('names the flaky tests the issue has not shown yet, and marks them as newly flaky', () => {
    const single = singleTestReport();
    const multi = multiTestReport();
    const shown = (ids: string[]) => ({ ...previous, 'report.shownTestIds': ids });

    expect(
      renderFlakySuiteIssueComment(single.suite, {
        report: single.report,
        reopened: false,
        previous: shown(['an-older-test']),
      })
    ).toBe(
      [
        'Still flaky on `main`',
        '',
        '- `creates default alert, triggers on down status, and recovers` (newly flaky) failed in **10% of builds** (49 of 509). Last failure on [9 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12345#0199-abcd).',
      ].join('\n')
    );
    const lines = renderFlakySuiteIssueComment(multi.suite, {
      report: multi.report,
      reopened: false,
      previous: shown(['a']),
    }).split('\n');
    expect(lines[2]).toMatch(
      /^- `does not keep a hidden histogram after visiting Dashboard` failed in /
    );
    expect(lines[3]).toMatch(
      /^- `reverts breakdown, interval, and visibility on a saved session` \(newly flaky\) failed in /
    );
    expect(lines[4]).toMatch(
      /^- `persists hide\/show of the histogram on a saved session` \(newly flaky\) failed in /
    );
  });

  it('lists as many tests as the body does, then counts the rest', () => {
    const { suite, report } = singleTestReport();
    const [test] = suite.tests;
    const many = {
      ...suite,
      tests: Array.from({ length: 17 }, (_, i) => ({
        ...test,
        testId: `t${i}`,
        title: `test ${i}`,
      })),
    };

    const comment = renderFlakySuiteIssueComment(many, {
      report,
      reopened: false,
      previous: { ...previous, 'report.shownTestIds': [] },
    });

    expect(comment).toMatch(
      /\n- `test 14` \(newly flaky\) failed in [^\n]+\n\nand 2 more tests\.$/
    );
    expect(comment).not.toContain('`test 15`');
  });

  describe('on an issue no report has found flaky yet, such as a consistently failing one', () => {
    const failing: RecordedFlakySuiteIssueMetadata = {
      'suite.filePath': SUITE_PATH,
      'suite.title': 'Default status alert',
      'suite.framework': 'playwright',
      'suite.testIds': ['broken-test'],
      'report.history': [],
    };

    it('says the suite is now flaky and names every flaky test', () => {
      const { suite, report } = singleTestReport();

      expect(
        renderFlakySuiteIssueComment(suite, { report, reopened: false, previous: failing })
      ).toBe(
        [
          'Now flaky on `main`',
          '',
          '- `creates default alert, triggers on down status, and recovers` failed in **10% of builds** (49 of 509). Last failure on [9 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12345#0199-abcd).',
        ].join('\n')
      );
      expect(
        renderFlakySuiteIssueComment(suite, { report, reopened: true, previous: failing })
      ).toMatch(/^Now flaky, after this issue was closed, on `main`\n\n- `creates default alert/);
    });

    it('counts the report as the first one, and records the tests it named', () => {
      const { suite, report } = singleTestReport();

      const metadata = readFlakySuiteIssueMetadata(
        refreshFlakySuiteIssueMetadata(filedBody(failing), suite, {
          report,
          previous: failing,
          comment: true,
        })
      );

      expect(metadata?.['report.count']).toBe(1);
      expect(metadata?.['report.shownTestIds']).toEqual([flakyTest().testId]);
      expect(metadata?.['suite.testIds']).toEqual([flakyTest().testId, 'broken-test']);
    });
  });

  it('marks no test as newly flaky when the issue has shown them all, or does not record which it has shown', () => {
    const { suite, report } = multiTestReport();

    for (const shownTestIds of [['a', 'b', 'c'], undefined]) {
      expect(
        renderFlakySuiteIssueComment(suite, {
          report,
          reopened: false,
          previous: { ...previous, 'report.shownTestIds': shownTestIds },
        })
      ).not.toContain('newly flaky');
    }
  });
});

describe('a suite flaky only in a pipeline judged on its own', () => {
  const [pooled] = flakyTest().byBranch;
  const fips = {
    ...pooled,
    pipeline: 'kibana-fips',
    builds: 14,
    failedBuilds: 4,
    buildFailRate: 4 / 14,
  };
  const report = flakyReport([
    flakyTest({
      byBranch: [{ ...pooled, failedBuilds: 1, buildFailRate: 1 / 509 }, fips],
      flakiestBranch: {
        branch: 'main',
        pipeline: 'kibana-fips',
        builds: 14,
        failedBuilds: 4,
        buildFailRate: 4 / 14,
      },
    }),
  ]);
  const [suite] = groupIntoSuites(report.flaky, report.files);

  it('names the pipeline where it is flaky, and records only the branch for /skip', () => {
    const body = renderFlakySuiteIssueBody(suite, { report });

    // the branch the test is flaky on, not `main`, where it failed once
    expect(body).toContain(
      '|  | Test | Rank on `main` | Days failed | Failed builds on `main` with FIPS |'
    );
    expect(body).toContain(' | **Top 1** | **5** of last 7 | **4** of 14 (29%) · `kibana-fips` |');
    expect(body).toMatch(
      /\n\| `main` with FIPS \| [^|]+ \| \*\*4\*\*&nbsp;of&nbsp;14&nbsp;\(29%\) \|/
    );
    expect(body).toMatch(/\n\| `main` \| [^|]+ \| \*\*1\*\*&nbsp;of&nbsp;509&nbsp;\(<1%\) \|/);
    expect(readFlakySuiteIssueMetadata(body)?.['suite.branches']).toEqual(['main']);
  });

  it('says where it is still flaky in its comments', () => {
    expect(renderFlakySuiteIssueComment(suite, { report, reopened: false })).toMatch(
      /^Still flaky on `main` with FIPS\n\n- `creates default alert[^`]*` failed in \*\*29% of builds\*\* \(4 of 14\)/
    );
  });
});
