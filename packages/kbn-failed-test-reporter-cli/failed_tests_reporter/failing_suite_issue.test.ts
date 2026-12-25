/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { BuildRun } from '@kbn/scout-reporting';
import { readFlakySuiteIssueMetadata } from '../flaky_test_issues/issue_body';
import { dashboardButton } from '../flaky_test_issues/markdown';
import { describeIssue, findMatchingIssues } from '../flaky_test_issues/match_issues';
import {
  failingSuiteIssueTitle,
  renderFailingSuiteComment,
  renderFailingSuiteIssueBody,
  type FailingError,
  type FailingSuite,
  type FailingSuiteIssueContext,
} from './failing_suite_issue';
import { getIssueMetadata } from './issue_metadata';

const build = (number: number, overrides: Partial<BuildRun> = {}): BuildRun => ({
  build: number,
  buildUrl: `https://buildkite.com/elastic/kibana-on-merge/builds/${number}`,
  jobId: `job-${number}`,
  commit: String(number).repeat(10),
  lastAt: new Date('2026-10-16T10:00:00.000Z'),
  passed: 0,
  failed: 2,
  recovered: 0,
  skipped: 0,
  settled: true,
  ...overrides,
});

/** Failed, then passed on the job's retry. */
const recovered = (number: number, overrides: Partial<BuildRun> = {}) =>
  build(number, { passed: 1, failed: 1, ...overrides });
/** Failed, and the job's retry has not reported yet. */
const pending = (number: number, overrides: Partial<BuildRun> = {}) =>
  build(number, { failed: 1, settled: false, ...overrides });

const LOCAL = { mode: 'stateful-classic', type: 'local' };
const ERROR = 'Error: expect(locator).toBeVisible() failed\n\nLocator: getByTestId("rows")';

const error = (overrides: Partial<FailingError> = {}): FailingError => ({
  message: ERROR,
  runs: 4,
  testIds: ['test-1', 'test-2'],
  targetModes: ['stateful-classic'],
  latest: recovered(102),
  ...overrides,
});

const suite: FailingSuite = {
  filePath: 'x-pack/platform/plugins/shared/discover/test/scout/ui/tests/esql.spec.ts',
  framework: 'playwright',
  suiteTitle: 'Discover ES|QL mode',
  configPath: 'x-pack/platform/plugins/shared/discover/test/scout/ui/playwright.config.ts',
  configCategory: 'ui-test',
  owners: ['elastic/kibana-data-discovery'],
  tests: [
    { testId: 'test-1', title: 'Discover ES|QL mode shows results' },
    { testId: 'test-2', title: 'Discover ES|QL mode switches back to the data view' },
  ],
  failingBuilds: [build(101), recovered(102)],
  lastPassingBuild: build(100, { passed: 1, failed: 0 }),
  failures: [{ target: LOCAL, builds: [build(101), recovered(102)] }],
  errors: [error()],
  erroredRuns: 4,
};

const ctx: FailingSuiteIssueContext = { pipeline: 'kibana-on-merge', branch: 'main' };

const FILE_URL = `https://github.com/elastic/kibana/blob/main/${suite.filePath}`;
const BUILDS_URL = 'https://buildkite.com/elastic/kibana-on-merge/builds';

/** The body without its hidden metadata. */
const visible = (body: string): string => body.slice(0, body.indexOf('<!-- kibanaCiData')).trim();

describe('failingSuiteIssueTitle', () => {
  it('names the framework, what the config runs and the suite', () => {
    expect(failingSuiteIssueTitle(suite)).toBe('Failing Scout UI suite: Discover ES|QL mode');
    expect(failingSuiteIssueTitle({ ...suite, framework: 'ftr', configCategory: 'api-test' })).toBe(
      'Failing FTR API suite: Discover ES|QL mode'
    );
  });

  it('falls back to the file name without a suite title', () => {
    expect(failingSuiteIssueTitle({ ...suite, framework: 'jest', suiteTitle: undefined })).toBe(
      'Failing Jest suite: esql.spec.ts'
    );
  });
});

/** A link to a build that opens the job the tests failed in. */
const job = (number: number, text = `#${number}`) =>
  `[${text}](${BUILDS_URL}/${number}#job-${number})`;

const onCloud = (solution: string) => ({ mode: `serverless-${solution}`, type: 'cloud' });

describe('renderFailingSuiteIssueBody', () => {
  it('says what is failing, when and where it failed, with what, then what the owners are asked to do', () => {
    expect(visible(renderFailingSuiteIssueBody(suite, ctx))).toBe(
      [
        `**2 failing tests in [\`Discover ES|QL mode\`](${FILE_URL}) on \`main\`**`,
        '|  | Test |\n' +
          '|---|---|\n' +
          `| ${dashboardButton('test-1')} | \`shows results\` |\n` +
          `| ${dashboardButton('test-2')} | \`switches back to the data view\` |`,
        '**Owners** `elastic/kibana-data-discovery`',
        '|  | Stateful&nbsp;·&nbsp;Local&nbsp;deployment |\n' +
          '|---|---|\n' +
          `| 16&nbsp;Oct&nbsp;(latest) | 🟨&nbsp;Passed&nbsp;on&nbsp;retry&nbsp;in&nbsp;${job(102)} |\n` +
          `| 16&nbsp;Oct | 🟥&nbsp;Failed&nbsp;in&nbsp;${job(101)} |`,
        '### Errors',
        `**100% of failed runs** (4 / 4) · Latest: ${job(102)}, 16 Oct.`,
        '```text\nError: expect(locator).toBeVisible() failed\n\nLocator: getByTestId("rows")\n```',
        '> [!WARNING]\n' +
          '> **`elastic/kibana-data-discovery` — please take both steps now:**\n' +
          '>\n' +
          '> - **Keep CI stable.** Temporarily skip the failing tests or ask #kibana-operations ' +
          'to `/skip` the suite.\n' +
          `> - **Investigate ${job(102, 'build #102')}.** Is this a product bug or a ` +
          'problem with the test design? [Changes since it last passed]' +
          '(https://github.com/elastic/kibana/compare/100100100100100100100100100100...101101101101101101101101101101).',
      ].join('\n\n')
    );
  });

  it('has a row per failing build, newest first, and a column per target, in what each did there', () => {
    const on = (day: number) => ({ lastAt: new Date(Date.UTC(2026, 11, day, 10)) });
    const body = renderFailingSuiteIssueBody(
      {
        ...suite,
        failures: [
          {
            target: onCloud('observability_complete'),
            builds: [build(101, on(16)), build(104, on(17)), pending(105, on(18))],
          },
          {
            target: onCloud('search'),
            builds: [recovered(102, on(16)), build(104, on(17)), build(105, on(18))],
          },
        ],
      },
      { ...ctx, pipeline: 'appex-qa-serverless-kibana-scout-tests' }
    );

    expect(body).toContain(
      '|  | Serverless&nbsp;Observability&nbsp;(complete)&nbsp;·&nbsp;MKI | ' +
        'Serverless&nbsp;Search&nbsp;·&nbsp;MKI |\n' +
        '|---|---|---|\n' +
        `| 18&nbsp;Dec&nbsp;(latest) | ⏳&nbsp;Retry&nbsp;pending&nbsp;in&nbsp;${job(105)} | ` +
        `🟥&nbsp;Failed&nbsp;in&nbsp;${job(105)} |\n` +
        `| 17&nbsp;Dec | 🟥&nbsp;Failed&nbsp;in&nbsp;${job(104)} | 🟥&nbsp;Failed&nbsp;in&nbsp;${job(
          104
        )} |\n` +
        `| 16&nbsp;Dec | - | 🟨&nbsp;Passed&nbsp;on&nbsp;retry&nbsp;in&nbsp;${job(102)} |\n` +
        `| 16&nbsp;Dec | 🟥&nbsp;Failed&nbsp;in&nbsp;${job(101)} | - |\n\n`
    );
    // the targets say where the builds ran
    expect(body).toContain(') on `main`**\n');
    // the build to look into is the latest, the changes are those up to the first failing build
    expect(body).toContain(`**Investigate ${job(105, 'build #105')}.**`);
    expect(body).toContain(
      'compare/100100100100100100100100100100...101101101101101101101101101101'
    );
  });

  it('names the first and the latest builds of a longer break, and leaves out a last pass that is not on record', () => {
    const builds = [
      build(101),
      recovered(102),
      build(103),
      build(105),
      recovered(106),
      build(108),
      pending(109),
    ];
    const body = renderFailingSuiteIssueBody(
      {
        ...suite,
        tests: suite.tests.slice(0, 1),
        failingBuilds: builds,
        lastPassingBuild: undefined,
        failures: [
          { target: LOCAL, builds },
          { target: onCloud('search'), builds: builds.slice(-1) },
        ],
      },
      ctx
    );

    expect(body).toContain(
      '|---|---|---|\n' +
        `| 16&nbsp;Oct&nbsp;(latest) | ⏳&nbsp;Retry&nbsp;pending&nbsp;in&nbsp;${job(109)} | ` +
        `⏳&nbsp;Retry&nbsp;pending&nbsp;in&nbsp;${job(109)} |\n` +
        `| 16&nbsp;Oct | 🟥&nbsp;Failed&nbsp;in&nbsp;${job(108)} | - |\n` +
        `| 16&nbsp;Oct | 🟨&nbsp;Passed&nbsp;on&nbsp;retry&nbsp;in&nbsp;${job(106)} | - |\n` +
        `| 16&nbsp;Oct | 🟥&nbsp;Failed&nbsp;in&nbsp;${job(105)} | - |\n` +
        '| … | 2&nbsp;more&nbsp;failing&nbsp;builds&nbsp;in&nbsp;between |  |\n' +
        `| 16&nbsp;Oct | 🟥&nbsp;Failed&nbsp;in&nbsp;${job(101)} | - |\n\n`
    );
    expect(body).not.toContain('compare');
    expect(body).toContain(
      '> - **Keep CI stable.** Temporarily skip the failing test or ask #kibana-operations'
    );
    expect(body).toContain(
      `> - **Investigate ${job(109, 'build #109')}.** Is this a product bug or a ` +
        'problem with the test design?\n'
    );
  });

  it('links the page of a build whose job is not on record, and only names one without a URL', () => {
    const body = renderFailingSuiteIssueBody(
      {
        ...suite,
        failures: [
          {
            target: LOCAL,
            builds: [build(101, { jobId: undefined }), build(102, { buildUrl: undefined })],
          },
        ],
      },
      ctx
    );

    expect(body).toContain(`| 🟥&nbsp;Failed&nbsp;in&nbsp;[#101](${BUILDS_URL}/101) |\n`);
    expect(body).toContain('| 🟥&nbsp;Failed&nbsp;in&nbsp;#102 |\n');
    expect(body).toContain('**Investigate build #102.**');
  });

  it('shows every error with its share of the failed runs, the most common in full', () => {
    const body = renderFailingSuiteIssueBody(
      {
        ...suite,
        failures: [
          { target: onCloud('observability_complete'), builds: [build(101), build(102)] },
          { target: onCloud('search'), builds: [build(101), build(102)] },
          { target: onCloud('security_complete'), builds: [build(101), build(102)] },
        ],
        errors: [
          error({
            runs: 4,
            testIds: ['test-1'],
            targetModes: ['serverless-observability_complete', 'serverless-search'],
            latest: build(102),
          }),
          error({
            message: 'Error: expect(locator).toBeEnabled() failed',
            runs: 2,
            testIds: ['test-2'],
            targetModes: ['serverless-security_complete'],
            latest: build(101),
          }),
          error({
            message: 'Error: socket hang up',
            runs: 1,
            targetModes: [
              'serverless-observability_complete',
              'serverless-search',
              'serverless-security_complete',
            ],
            latest: build(101),
          }),
        ],
        erroredRuns: 6,
      },
      ctx
    );

    expect(body).toContain(
      [
        '### Errors',
        `**67% of failed runs** (4 / 6) · Latest: ${job(102)}, 16 Oct. Hit by \`shows results\`. ` +
          'Seen on Serverless Observability (complete) and Serverless Search.',
        `\`\`\`text\n${ERROR}\n\`\`\``,
        '<details>\n<summary>2 more errors</summary>',
        `**33% of failed runs** (2 / 6) · Latest: ${job(101)}, 16 Oct. ` +
          'Hit by `switches back to the data view`. Seen on Serverless Security (complete).',
        '```text\nError: expect(locator).toBeEnabled() failed\n```',
        // hit by every test and seen on every target: neither needs saying
        `**17% of failed runs** (1 / 6) · Latest: ${job(101)}, 16 Oct.`,
        '```text\nError: socket hang up\n```',
        '</details>',
      ].join('\n\n')
    );
  });

  it('counts the errors beyond those it shows, and says when none is on record', () => {
    const errors = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) =>
      error({ message: `Error: ${name}`, runs: 1 })
    );
    const body = renderFailingSuiteIssueBody({ ...suite, errors, erroredRuns: 6 }, ctx);

    expect(body).toContain('<summary>3 more errors</summary>');
    expect(body).toContain('```text\nError: d\n```\n\nand 2 more errors.\n\n</details>');
    expect(body).not.toContain('Error: e');

    expect(renderFailingSuiteIssueBody({ ...suite, errors: [], erroredRuns: 0 }, ctx)).toContain(
      '### Errors\n\nNo failure messages were recorded for this suite.\n\n> [!WARNING]'
    );
  });

  it('says what sets the builds apart when no target does', () => {
    const esForward = {
      pipeline: 'kibana-es-forward-compatibility-testing-9-dot-x',
      branch: '8.19',
      runScope: 'es-forward-compatibility-9.7',
    };

    expect(renderFailingSuiteIssueBody(suite, esForward)).toContain(
      ') on `8.19` with Elasticsearch 9.7**\n'
    );
    // the comment on an issue that is already open says it the same way
    expect(renderFailingSuiteComment(suite, esForward)).toContain(
      '🔴 **2 tests failing on `8.19` with Elasticsearch 9.7** in 2 builds since 16 Oct\n'
    );
    expect(renderFailingSuiteIssueBody(suite, { ...ctx, pipeline: 'kibana-fips' })).toContain(
      ') on `main` with FIPS**\n'
    );
    // its run scope names no environment: the pipeline says which Elasticsearch the builds ran
    const esSnapshot = {
      ...ctx,
      pipeline: 'kibana-elasticsearch-snapshot-verify',
      runScope: 'es-snapshot-verify',
    };
    expect(renderFailingSuiteIssueBody(suite, esSnapshot)).toContain(
      ') on `main` with the latest Elasticsearch snapshot**\n'
    );
    expect(renderFailingSuiteComment(suite, esSnapshot)).toContain(
      'are failing on `main` in `kibana-elasticsearch-snapshot-verify`, after passing in [#100]'
    );
    // a framework that records no target: the builds are in a column named after the pipeline
    const ftrBody = renderFailingSuiteIssueBody(
      {
        ...suite,
        framework: 'ftr',
        failures: [{ builds: suite.failingBuilds }],
        errors: [error({ targetModes: [] })],
      },
      { ...ctx, pipeline: 'appex-qa-stateful-kibana-ftr-tests' }
    );
    expect(ftrBody).toContain(') on `main` on Elastic Cloud (ECH)**\n');
    expect(ftrBody).toContain(
      '|  | `appex-qa-stateful-kibana-ftr-tests` |\n' +
        '|---|---|\n' +
        `| 16&nbsp;Oct&nbsp;(latest) | 🟨&nbsp;Passed&nbsp;on&nbsp;retry&nbsp;in&nbsp;${job(102)} |\n`
    );
    expect(ftrBody).toContain(`Latest: ${job(102)}, 16 Oct.\n`);
    // any other run scope says nothing more than the branch does
    expect(renderFailingSuiteIssueBody(suite, { ...ctx, runScope: 'on-merge' })).toBe(
      renderFailingSuiteIssueBody(suite, ctx)
    );
  });

  it('leaves out what it does not know and links related issues', () => {
    const body = renderFailingSuiteIssueBody(
      {
        ...suite,
        framework: 'ftr',
        suiteTitle: undefined,
        configPath: undefined,
        configCategory: undefined,
        owners: [],
        tests: [{ testId: 'test-1', title: 'discover app shows results' }],
      },
      { ...ctx, relatedIssues: [123, 456] }
    );

    expect(body).toContain(`**1 failing test in [\`esql.spec.ts\`](${FILE_URL}) on \`main\`**\n`);
    expect(body).toContain(
      `|  | Test |\n|---|---|\n| ${dashboardButton('test-1')} | \`discover app shows results\` |\n`
    );
    expect(body).not.toContain('**Owners**');
    expect(body).toContain('```\n\nPossibly related: #123, #456.\n\n> [!WARNING]');
    expect(body).toContain('> **Please take both steps now:**');
  });

  it('lists the issues it replaces next to the owners, as a flaky suite issue does', () => {
    const body = renderFailingSuiteIssueBody(suite, {
      ...ctx,
      previousIssues: new Map([
        ['test-2', [7, 9]],
        ['test-1', [9, 3]],
      ]),
    });

    expect(body).toContain(
      '**Owners** `elastic/kibana-data-discovery` · Previously tracked in #9, #3, #7.\n\n'
    );
  });

  it('records the suite metadata the flaky suite issues carry, so the issue tracks the tests', () => {
    const body = renderFailingSuiteIssueBody(suite, ctx);

    expect(readFlakySuiteIssueMetadata(body)).toEqual({
      'suite.filePath': suite.filePath,
      'suite.title': 'Discover ES|QL mode',
      'suite.framework': 'playwright',
      'suite.testIds': ['test-1', 'test-2'],
      'suite.branches': ['main'],
      'suite.pipelines': ['kibana-on-merge'],
      'report.generatedAt': undefined,
      'report.count': undefined,
      'report.history': [],
      'report.commentedAt': undefined,
    });
    expect(getIssueMetadata(body, 'test.failCount')).toBeUndefined();
  });

  it('is matched as about the suite by the issue matcher, and as its file by other blocks', () => {
    const issue = describeIssue({
      number: 7,
      id: 1007,
      html_url: 'https://github.com/elastic/kibana/issues/7',
      node_id: 'n7',
      title: failingSuiteIssueTitle(suite),
      labels: [],
      body: renderFailingSuiteIssueBody(suite, ctx),
      state: 'open',
    });

    expect(findMatchingIssues(suite, [issue])).toEqual([{ issue: issue.issue, match: 'suite' }]);
    expect(
      findMatchingIssues({ ...suite, suiteTitle: 'Another block of the file' }, [issue])
    ).toEqual([{ issue: issue.issue, match: 'file' }]);
  });
});

describe('renderFailingSuiteComment', () => {
  const on = (day: number) => ({ lastAt: new Date(Date.UTC(2026, 11, day, 10)) });
  const brokenForDays: FailingSuite = {
    ...suite,
    tests: suite.tests.slice(0, 1),
    lastPassingBuild: build(100, { passed: 1, failed: 0, jobId: undefined, ...on(19) }),
    failures: [
      { target: LOCAL, builds: [build(101, on(20)), recovered(102, on(21)), pending(104, on(23))] },
    ],
  };

  it('says how many tests are failing, where and for how long, then what each build did down to the last pass', () => {
    expect(renderFailingSuiteComment(brokenForDays, ctx)).toBe(
      [
        '🔴 **1 test failing on `main`** for 3 days (3 builds) since 20 Dec',
        '|  | Stateful&nbsp;·&nbsp;Local&nbsp;deployment |\n' +
          '|---|---|\n' +
          `| 23&nbsp;Dec&nbsp;(latest) | ⏳&nbsp;Retry&nbsp;pending&nbsp;in&nbsp;${job(104)} |\n` +
          `| 21&nbsp;Dec | 🟨&nbsp;Passed&nbsp;on&nbsp;retry&nbsp;in&nbsp;${job(102)} |\n` +
          `| 20&nbsp;Dec | 🟥&nbsp;Failed&nbsp;in&nbsp;${job(101)} |\n` +
          `| 19&nbsp;Dec | 🟩&nbsp;Passed&nbsp;in&nbsp;[#100](${BUILDS_URL}/100) |`,
        '**Test:** `shows results`',
      ].join('\n\n')
    );
  });

  it('says the tests are still failing once the break was posted on the issue', () => {
    const postedOn = (day: number) => ({
      ...ctx,
      previousPostAt: new Date(Date.UTC(2026, 11, day)),
    });

    expect(renderFailingSuiteComment(brokenForDays, postedOn(22))).toContain(
      '🔴 **1 test still failing on `main`** for 3 days (3 builds) since 20 Dec\n'
    );
    // a post from before the break began was about an earlier one
    expect(renderFailingSuiteComment(brokenForDays, postedOn(1))).toContain(
      '🔴 **1 test failing on `main`** for 3 days'
    );
  });

  it('lists the tests when several are failing, and leaves out a last pass that is not on record', () => {
    expect(renderFailingSuiteComment({ ...suite, lastPassingBuild: undefined }, ctx)).toBe(
      [
        '🔴 **2 tests failing on `main`** in 2 builds since 16 Oct',
        '|  | Stateful&nbsp;·&nbsp;Local&nbsp;deployment |\n' +
          '|---|---|\n' +
          `| 16&nbsp;Oct&nbsp;(latest) | 🟨&nbsp;Passed&nbsp;on&nbsp;retry&nbsp;in&nbsp;${job(102)} |\n` +
          `| 16&nbsp;Oct | 🟥&nbsp;Failed&nbsp;in&nbsp;${job(101)} |`,
        '**Tests:**\n\n- `shows results`\n- `switches back to the data view`',
      ].join('\n\n')
    );
  });

  it('counts the builds of a longer break it does not name', () => {
    const builds = [101, 102, 103, 105, 106, 108, 109].map((number) => build(number));
    const comment = renderFailingSuiteComment(
      { ...suite, failures: [{ target: LOCAL, builds }] },
      ctx
    );

    expect(comment).toContain('** in 7 builds since 16 Oct\n');
    expect(comment).toContain(
      '| … | 2&nbsp;more&nbsp;failing&nbsp;builds&nbsp;in&nbsp;between |\n' +
        `| 16&nbsp;Oct | 🟥&nbsp;Failed&nbsp;in&nbsp;${job(101)} |\n` +
        `| 16&nbsp;Oct | 🟩&nbsp;Passed&nbsp;in&nbsp;${job(100)} |\n`
    );
  });

  it('puts the last pass under the target the tests broke first on', () => {
    const comment = renderFailingSuiteComment(
      {
        ...suite,
        leadTarget: onCloud('search'),
        failures: [
          { target: onCloud('observability_complete'), builds: [build(102)] },
          { target: onCloud('search'), builds: [build(101), build(102)] },
        ],
      },
      ctx
    );

    expect(comment).toContain(
      `| 16&nbsp;Oct | - | 🟥&nbsp;Failed&nbsp;in&nbsp;${job(101)} |\n` +
        `| 16&nbsp;Oct | - | 🟩&nbsp;Passed&nbsp;in&nbsp;${job(100)} |\n`
    );
  });
});
