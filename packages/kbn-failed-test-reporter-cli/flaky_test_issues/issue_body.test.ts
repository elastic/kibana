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
  FLAKY_TEST_SUITE_METADATA_PREFIX,
  flakySuiteIssueTitle,
  lastPostedAt,
  readFlakySuiteIssueMetadata,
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

  it('sums the suite up: its tests, their rank on main, the pull requests and the branch builds they failed in', () => {
    const { suite, report } = singleTestReport();
    const single = renderFlakySuiteIssueBody(suite, { report });
    expect(single).toMatch(/^### Summary\n\nWe identified [^\n]+\n\n\*\*Owners\*\*/);
    expect(single).toContain(
      '\n\nWe identified **`creates default alert, triggers on down status, and recovers`** in ' +
        `[\`Default status alert\`](https://github.com/elastic/kibana/blob/main/${SUITE_PATH}) as the ` +
        '**top 1 flaky test on `main`**. It failed in 1 pull request and 49 builds on `main`.\n\n'
    );

    const multi = multiTestReport();
    const body = renderFlakySuiteIssueBody(multi.suite, { report: multi.report });
    // 49 builds on `main` and 3 on `9.2`, of the worst test on each; 4 pull requests over the errors
    expect(body).toContain(
      `We identified 3 tests in [\`Default status alert\`](https://github.com/elastic/kibana/blob/main/${SUITE_PATH}) ` +
        'as flaky, one of them the **top 1 flaky test on `main`**. They failed in 4 pull requests and 52 branch ' +
        'builds, most of them on `main` (49).\n\n' +
        `- **\`does not keep a hidden histogram after visiting Dashboard\`** · [failure history](${testHistoryUrl(
          'a'
        )})\n`
    );
    expect(body).toContain(`[failure history](${testHistoryUrl('c')})\n\n**Owners**`);
  });

  it('ranks the suite among the flaky tests by failed builds on main, and leaves a low rank out', () => {
    const rendered = (count: number) => {
      const report = flakyReport([...others(count, 50), flakyTest()]);
      const suite = groupIntoSuites(report.flaky).find(
        (candidate) => candidate.filePath === SUITE_PATH
      )!;
      return renderFlakySuiteIssueBody(suite, { report });
    };
    expect(rendered(4)).toContain(') as the **top 5 flaky test on `main`**. It failed in');
    expect(rendered(10)).toContain(') as flaky. It failed in');
  });

  it('lists at most as many tests as a comment does, then counts the rest', () => {
    const tests = Array.from({ length: 16 }, (_, position) =>
      flakyTest({ testId: `t${position}`, title: `test ${position}`, failedBuilds: 40 - position })
    );
    const report = flakyReport(tests);
    const body = renderFlakySuiteIssueBody(groupIntoSuites(report.flaky)[0], { report });
    expect(body).toContain('- **`test 14`**');
    expect(body).not.toContain('- **`test 15`**');
    expect(body).toContain('and 1 more flaky test in this file.');
  });

  it('shows where it failed: each branch, then each pipeline outside the report scope, most failed runs first', () => {
    const { suite, report } = singleTestReport();
    const body = renderFlakySuiteIssueBody(suite, { report });
    const strip = ['🟥', '🟩', '🟥', '🟥', '🟩', '🟥', '🟥'].join('\u2060');
    expect(body).toContain(
      [
        '| Where | Last&nbsp;7&nbsp;days | Runs it failed in | Latest failure |',
        '|---|---|---|---|',
        // its pull requests are the file's, on a pipeline outside the report scope
        '| `kibana-pull-request` · `main`, 63 PRs | - | **70**&nbsp;of&nbsp;661&nbsp;(11%) | ' +
          '[#498441](https://buildkite.com/elastic/kibana-pull-request/builds/498441#0199-abcd),&nbsp;8&nbsp;Sep |',
        `| \`main\` | ${strip} | **49**&nbsp;of&nbsp;509&nbsp;(10%) | ` +
          '[#12345](https://buildkite.com/elastic/kibana-on-merge/builds/12345#0199-abcd),&nbsp;9&nbsp;Sep |',
        // a report written before the names and the build were recorded
        '| `kibana-elasticsearch-snapshot-verify` · 1 | - | 1&nbsp;of&nbsp;5&nbsp;(20%) | 9&nbsp;Sep |',
      ].join('\n')
    );
    // no retries known: every day it failed on is red
    expect(body).toContain(
      "\n\n> 🟥 failed · 🟩 no failures · ⬜ didn't run · one square per day, oldest first\n\n"
    );
    // a pipeline of the report scope is in the branches already
    expect(body).not.toContain('| `kibana-on-merge` ·');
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
          ],
        },
      ]
    );
    const body = renderFlakySuiteIssueBody(groupIntoSuites(report.flaky, report.files)[0], {
      report,
    });
    const strip = (squares: string[]) => squares.join('\u2060');
    expect(body).toContain(
      `| \`kibana-pull-request\` · 2 PRs | ${strip(['⬜', '⬜', '⬜', '⬜', '🟨', '🟨', '🟩'])} |`
    );
    expect(body).toContain(`| \`main\` | ${strip(['🟨', '🟩', '🟥', '🟨', '🟩', '🟨', '🟥'])} |`);
    expect(body).toContain(
      '> 🟥 failed, even after retries · 🟨 failed, then passed on a retry · 🟩 no failures · ' +
        "⬜ didn't run · one square per day, oldest first"
    );
  });

  it('collapses the branches it ran on without failing, and marks the branches it is skipped on', () => {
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
    expect(body).toContain('| `9.2` (skipped) |');
    expect(body).toContain(
      '<details>\n<summary>Passes in 1 other pipeline or branch</summary>\n\n' +
        '| Where | Last&nbsp;7&nbsp;days | Runs |\n|---|---|---|\n| `9.1` | - | 58 |\n\n</details>'
    );
  });

  it("shows the suite's most common error in full and the next ones collapsed, merged across tests", () => {
    const { suite, report } = multiTestReport();
    const body = renderFlakySuiteIssueBody(suite, { report });
    // 20 builds of test a and 3 of test b, two of which are a's: a build failing both counts once
    expect(body).toContain(
      '**Most common error**, in 100% of failed runs (21 / 21). Latest: ' +
        '[kibana-on-merge #12350](https://buildkite.com/elastic/kibana-on-merge/builds/12350#0199-b000), 9 Sep. ' +
        'Hit by `does not keep a hidden histogram after visiting Dashboard` and ' +
        '`reverts breakdown, interval, and visibility on a saved session`.\n\n' +
        // the newest failure's message
        '```text\nError: expect(locator).toBeVisible() failed\n\nLocator: chart | pipe\n\nfrom b\n```'
    );
    // its one build also hit the first error, so the shares add up to more than 100%
    expect(body).toContain(
      '<details>\n<summary>1 more error</summary>\n\n5% of failed runs (1 / 21). Latest: ' +
        '[kibana-on-merge #12200](https://buildkite.com/elastic/kibana-on-merge/builds/12200), 7 Sep. ' +
        'Hit by `reverts breakdown, interval, and visibility on a saved session`.\n\n' +
        '```text\nTimeoutError: page.waitForSelector: Timeout 10000ms exceeded.\n```\n\n</details>'
    );
    // the pull-request-only error is counted, not shown
    expect(body).not.toContain('Cannot read properties of undefined');
    expect(body).toContain('</details>\n\n*Errors that only appeared in PR builds were excluded.*');
  });

  it('keeps an error with no recorded branch, which cannot be shown to be pull request only', () => {
    const report = flakyReport([
      flakyTest({ errors: [{ ...flakyTest().errors[0], branches: [] }] }),
    ]);
    const body = renderFlakySuiteIssueBody(groupIntoSuites(report.flaky)[0], { report });
    expect(body).toContain('**Most common error**, in 100% of failed runs (49 / 49).');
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
    expect(body).toContain('\n\n*Errors that only appeared in PR builds were excluded.*\n\n');
    expect(body).not.toContain('Most common error');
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

  it('names the owners and links the history of a single test', () => {
    const { suite, report } = singleTestReport();
    expect(renderFlakySuiteIssueBody(suite, { report })).toContain(
      `\n\n**Owners** \`elastic/obs-signals-logs-team\` · [Failure history](${testHistoryUrl(
        suite.tests[0].testId
      )})\n\n### Where it failed`
    );

    const multi = multiTestReport();
    expect(renderFlakySuiteIssueBody(multi.suite, { report: multi.report })).toContain(
      '\n\n**Owners** `elastic/obs-signals-logs-team`, `elastic/kibana-data-discovery`, ' +
        '`elastic/other-team`\n\n### Where it failed'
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

  it('lists the issues it replaces at the end of the summary', () => {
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
      '`elastic/other-team`\n\nPreviously tracked in #7, #9.\n\n### Where it failed\n\n'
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

  it('sums the suite up, shows where it failed and its errors, then what happens next', () => {
    const { suite, report } = singleTestReport();
    const body = renderFlakySuiteIssueBody(suite, { report });

    expect(body.match(/^### .*/gm)).toEqual(['### Summary', '### Where it failed', '### Errors']);
    expect(body).toMatch(/\n\n### Errors\n\n\*\*Most common error\*\*/);
    expect(body).toContain(
      '\n```\n\n> [!TIP]\n> An AI agent reviews these failures and comments here with the ' +
        'likely cause, and opens a draft fix PR when the fix is clear. To skip the test in the meantime, ' +
        'ask #kibana-operations to `/skip` it, or skip it manually.\n\n<!-- kibanaCiData'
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

  it('leaves the text as filed and only brings the metadata up to the report', () => {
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

  it('names the branch in the first line when it is a single one, and the test even when it is alone', () => {
    const { suite, report } = singleTestReport();

    expect(renderFlakySuiteIssueComment(suite, { report, reopened: false })).toBe(
      [
        'Still flaky on `main`:',
        '',
        '- `creates default alert, triggers on down status, and recovers`: 10% of builds (49 / 509), last failed [9 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12345#0199-abcd)',
      ].join('\n')
    );
    expect(renderFlakySuiteIssueComment(suite, { report, reopened: true })).toMatch(
      /^Flaky again after this issue was closed, on `main`:\n\n- `creates default alert/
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
        'Still flaky:',
        '',
        '- `does not keep a hidden histogram after visiting Dashboard`: 10% of builds (20 / 200) on `main`, 5% of builds (3 / 64) on `9.2`, last failed [7 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12290#0199-9200)',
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
        '2 tests still flaky:',
        '',
        '- `flaky on main`: 5% of builds (20 / 400) on `main`, last failed [9 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/9)',
        '- `flaky on 8.19`: 8% of builds (5 / 60) on `8.19`, last failed [8 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/8)',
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
        'Still flaky on `9.2`:',
        '',
        '- `does not keep a hidden histogram after visiting Dashboard`: 5% of builds (3 / 64), last failed [7 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12290#0199-9200)',
      ].join('\n')
    );
  });

  it("lists each test's own numbers on each branch, and says the suite is flaky again when the issue is reopened", () => {
    const { suite, report } = multiTestReport();

    // the clean 9.1 left out
    expect(renderFlakySuiteIssueComment(suite, { report, reopened: true })).toBe(
      [
        '3 tests flaky again after this issue was closed:',
        '',
        '- `does not keep a hidden histogram after visiting Dashboard`: 10% of builds (20 / 200) on `main`, 5% of builds (3 / 64) on `9.2`, last failed [7 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12290#0199-9200)',
        '- `reverts breakdown, interval, and visibility on a saved session`: 10% of builds (49 / 509) on `main`, last failed [9 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12345#0199-abcd)',
        '- `persists hide/show of the histogram on a saved session`: 10% of builds (49 / 509) on `main`, last failed [9 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12345#0199-abcd)',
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
        'Still flaky on `main`:',
        '',
        '- `creates default alert, triggers on down status, and recovers` (newly flaky): 10% of builds (49 / 509), last failed [9 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12345#0199-abcd)',
      ].join('\n')
    );
    const lines = renderFlakySuiteIssueComment(multi.suite, {
      report: multi.report,
      reopened: false,
      previous: shown(['a']),
    }).split('\n');
    expect(lines[2]).toMatch(/^- `does not keep a hidden histogram after visiting Dashboard`: /);
    expect(lines[3]).toMatch(
      /^- `reverts breakdown, interval, and visibility on a saved session` \(newly flaky\): /
    );
    expect(lines[4]).toMatch(
      /^- `persists hide\/show of the histogram on a saved session` \(newly flaky\): /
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

    expect(comment).toMatch(/\n- `test 14` \(newly flaky\): [^\n]+\n\nand 2 more tests\.$/);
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
          'Now flaky on `main`:',
          '',
          '- `creates default alert, triggers on down status, and recovers`: 10% of builds (49 / 509), last failed [9 Sep](https://buildkite.com/elastic/kibana-on-merge/builds/12345#0199-abcd)',
        ].join('\n')
      );
      expect(
        renderFlakySuiteIssueComment(suite, { report, reopened: true, previous: failing })
      ).toMatch(/^Now flaky, after this issue was closed, on `main`:\n\n- `creates default alert/);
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

    expect(body).toContain(
      'It failed in 1 pull request and 5 branch builds, most of them on `main` in `kibana-fips` (4).'
    );
    expect(body).toMatch(
      /\n\| `kibana-fips` · `main` \| [^|]+ \| \*\*4\*\*&nbsp;of&nbsp;14&nbsp;\(29%\) \|/
    );
    expect(body).toMatch(/\n\| `main` \| [^|]+ \| 1&nbsp;of&nbsp;509&nbsp;\(<1%\) \|/);
    expect(readFlakySuiteIssueMetadata(body)?.['suite.branches']).toEqual(['main']);
  });

  it('says where it is still flaky in its comments', () => {
    expect(renderFlakySuiteIssueComment(suite, { report, reopened: false })).toMatch(
      /^Still flaky on `main` in `kibana-fips`:\n\n- `creates default alert[^`]*`: 29% of builds \(4 \/ 14\)/
    );
  });
});
