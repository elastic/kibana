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
  type FailingSuite,
  type FailingSuiteIssueContext,
} from './failing_suite_issue';
import { getIssueMetadata } from './issue_metadata';

const build = (number: number, overrides: Partial<BuildRun> = {}): BuildRun => ({
  build: number,
  buildUrl: `https://buildkite.com/elastic/kibana-on-merge/builds/${number}`,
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
const recovered = (number: number) => build(number, { passed: 1, failed: 1 });
/** Failed, and the job's retry has not reported yet. */
const pending = (number: number) => build(number, { failed: 1, settled: false });

const suite: FailingSuite = {
  filePath: 'x-pack/platform/plugins/shared/discover/test/scout/ui/tests/esql.spec.ts',
  framework: 'playwright',
  suiteTitle: 'Discover ES|QL mode',
  configPath: 'x-pack/platform/plugins/shared/discover/test/scout/ui/playwright.config.ts',
  configCategory: 'ui-test',
  owners: ['elastic/kibana-data-discovery'],
  tests: [
    {
      testId: 'test-1',
      title: 'Discover ES|QL mode shows results',
      errorMessage: 'Error: expect(locator).toBeVisible() failed\n\nLocator: getByTestId("rows")',
      targets: [{ mode: 'stateful-classic', type: 'local' }],
    },
    {
      testId: 'test-2',
      title: 'Discover ES|QL mode switches back to the data view',
      targets: [{ mode: 'stateful-classic', type: 'local' }],
    },
  ],
  failingBuilds: [build(101), recovered(102)],
  lastPassingBuild: build(100, { passed: 1, failed: 0 }),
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

describe('renderFailingSuiteIssueBody', () => {
  it('says what is failing where and in which builds, then what the owners are asked to do', () => {
    expect(visible(renderFailingSuiteIssueBody(suite, ctx))).toBe(
      [
        `**2 failing tests in [\`Discover ES|QL mode\`](${FILE_URL}) on \`main\`** · ` +
          `🟥&nbsp;[#101](${BUILDS_URL}/101) 🟨&nbsp;[#102](${BUILDS_URL}/102)`,
        '<sub>🟥 failed every attempt · 🟨 passed on retry</sub>',
        '|  | Test | Environment |\n' +
          '|---|---|---|\n' +
          `| ${dashboardButton('test-1')} | \`shows results\` | Stateful · Local deployment |\n` +
          `| ${dashboardButton('test-2')} | \`switches back to the data view\` | ` +
          'Stateful · Local deployment |',
        '**Owners** `elastic/kibana-data-discovery`',
        '**Latest Playwright error** · `shows results`',
        '```text\nError: expect(locator).toBeVisible() failed\n\nLocator: getByTestId("rows")\n```',
        '> [!WARNING]\n' +
          '> **`elastic/kibana-data-discovery` — please take both steps now:**\n' +
          '>\n' +
          '> - **Keep CI stable.** Temporarily skip the failing tests or ask #kibana-operations ' +
          'to `/skip` the suite.\n' +
          `> - **Investigate [build #102](${BUILDS_URL}/102).** Is this a product bug or a ` +
          `problem with the test design? Last passed in [#100](${BUILDS_URL}/100) ` +
          '([changes up to the first failing build](https://github.com/elastic/kibana/compare/100100100100100100100100100100...101101101101101101101101101101)).',
      ].join('\n\n')
    );
  });

  it('marks what each failing build did, oldest first, and explains the marks', () => {
    const body = renderFailingSuiteIssueBody(
      { ...suite, failingBuilds: [recovered(101), build(102), build(104), pending(105)] },
      ctx
    );

    expect(body).toContain(
      `on \`main\`** · 🟨&nbsp;[#101](${BUILDS_URL}/101) 🟥&nbsp;[#102](${BUILDS_URL}/102) ` +
        `🟥&nbsp;[#104](${BUILDS_URL}/104) ⏳&nbsp;[#105](${BUILDS_URL}/105)\n\n` +
        '<sub>🟥 failed every attempt · 🟨 passed on retry · ⏳ failed with the retry pending</sub>'
    );
    // the build to look into is the latest, the changes are those up to the first failing build
    expect(body).toContain(`**Investigate [build #105](${BUILDS_URL}/105).**`);
    expect(body).toContain(
      'compare/100100100100100100100100100100...101101101101101101101101101101'
    );
  });

  it('opens the job that found the break, when it is a job of the latest failing build', () => {
    const job = (number: number) => ({ buildUrl: `${BUILDS_URL}/${number}`, id: '0199-abcd' });

    expect(renderFailingSuiteIssueBody(suite, { ...ctx, job: job(102) })).toContain(
      `**Investigate [build #102](${BUILDS_URL}/102#0199-abcd).**`
    );
    // the builds the tests failed in keep the link to their page
    expect(renderFailingSuiteIssueBody(suite, { ...ctx, job: job(102) })).toContain(
      `🟨&nbsp;[#102](${BUILDS_URL}/102)\n`
    );
    // a job of a later build, which the history does not have yet
    expect(renderFailingSuiteIssueBody(suite, { ...ctx, job: job(103) })).toContain(
      `**Investigate [build #102](${BUILDS_URL}/102).**`
    );
  });

  it('needs no legend when every build failed every attempt', () => {
    const body = renderFailingSuiteIssueBody(
      { ...suite, failingBuilds: [build(101), build(102)] },
      ctx
    );

    expect(body).toContain(
      `on \`main\`** · 🟥&nbsp;[#101](${BUILDS_URL}/101) 🟥&nbsp;[#102](${BUILDS_URL}/102)\n\n` +
        '|  | Test | Environment |'
    );
    expect(body).not.toContain('<sub>');
  });

  it('counts the builds of a longer break and leaves out a last pass that is not on record', () => {
    const body = renderFailingSuiteIssueBody(
      {
        ...suite,
        tests: suite.tests.slice(0, 1),
        failingBuilds: [
          build(101),
          recovered(102),
          build(103),
          build(105),
          recovered(106),
          build(108),
          pending(109),
        ],
        lastPassingBuild: undefined,
      },
      ctx
    );

    expect(body).toContain(
      `**1 failing test in [\`Discover ES|QL mode\`](${FILE_URL}) on \`main\`** · ` +
        `7 builds from [#101](${BUILDS_URL}/101) to [#109](${BUILDS_URL}/109): ` +
        '🟥&nbsp;4 🟨&nbsp;2 ⏳&nbsp;1\n\n' +
        '<sub>🟥 failed every attempt · 🟨 passed on retry · ⏳ failed with the retry pending</sub>'
    );
    expect(body).not.toContain('compare');
    expect(body).toContain(
      '> - **Keep CI stable.** Temporarily skip the failing test or ask #kibana-operations'
    );
    expect(body).toContain(
      `> - **Investigate [build #109](${BUILDS_URL}/109).** Is this a product bug or a ` +
        'problem with the test design?\n'
    );
    // the one test of the suite needs no naming
    expect(body).toContain('**Latest Playwright error**\n\n```text\n');
  });

  it('lists the targets a test broke on, a line each', () => {
    const [first, second] = suite.tests;
    const body = renderFailingSuiteIssueBody(
      {
        ...suite,
        tests: [
          {
            ...first,
            targets: [
              { mode: 'serverless-observability_complete', type: 'cloud' },
              { mode: 'serverless-search', type: 'cloud' },
            ],
          },
          { ...second, targets: [] },
        ],
      },
      { ...ctx, pipeline: 'appex-qa-serverless-kibana-scout-tests' }
    );

    expect(body).toContain(
      '| `shows results` | Serverless Observability (complete) · MKI<br>Serverless Search · MKI |'
    );
    expect(body).toContain('| `switches back to the data view` | - |');
    // the targets say where the builds ran
    expect(body).toContain(') on `main`** · ');
  });

  it('says what sets the builds apart when no target does', () => {
    const esForward = {
      pipeline: 'kibana-es-forward-compatibility-testing-9-dot-x',
      branch: '8.19',
      runScope: 'es-forward-compatibility-9.7',
    };

    expect(renderFailingSuiteIssueBody(suite, esForward)).toContain(
      ') on `8.19` with Elasticsearch 9.7** · '
    );
    // the comment on an issue that is already open names the pipeline too
    expect(renderFailingSuiteComment(suite, esForward)).toContain(
      'are failing on `8.19` in `kibana-es-forward-compatibility-testing-9-dot-x` ' +
        'with Elasticsearch 9.7, after passing in [#100]'
    );
    expect(renderFailingSuiteIssueBody(suite, { ...ctx, pipeline: 'kibana-fips' })).toContain(
      ') on `main` with FIPS** · '
    );
    // a framework that records no target
    expect(
      renderFailingSuiteIssueBody(
        {
          ...suite,
          framework: 'ftr',
          tests: suite.tests.map((test) => ({ ...test, targets: [] })),
        },
        { ...ctx, pipeline: 'appex-qa-stateful-kibana-ftr-tests' }
      )
    ).toContain(') on `main` on Elastic Cloud (ECH)** · ');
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
        tests: [{ testId: 'test-1', title: 'discover app shows results', targets: [] }],
      },
      { ...ctx, relatedIssues: [123, 456] }
    );

    expect(body).toContain(`**1 failing test in [\`esql.spec.ts\`](${FILE_URL}) on \`main\`** · `);
    expect(body).toContain(
      `|  | Test |\n|---|---|\n| ${dashboardButton('test-1')} | \`discover app shows results\` |\n`
    );
    expect(body).not.toContain('Environment');
    expect(body).not.toContain('**Owners**');
    expect(body).not.toContain('**Latest');
    expect(body).toContain('Possibly related: #123, #456.\n\n> [!WARNING]');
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

  it('names the error of an FTR test as it is, without a framework', () => {
    const body = renderFailingSuiteIssueBody({ ...suite, framework: 'ftr' }, ctx);

    expect(body).toContain('**Latest error** · `shows results`\n\n```text\n');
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
  it('says which test is failing, since when and what each failing build did', () => {
    expect(renderFailingSuiteComment({ ...suite, tests: suite.tests.slice(0, 1) }, ctx)).toBe(
      '🔴 `Discover ES|QL mode shows results` is failing on `main` in `kibana-on-merge`, ' +
        'after passing in [#100](https://buildkite.com/elastic/kibana-on-merge/builds/100): ' +
        '[#101](https://buildkite.com/elastic/kibana-on-merge/builds/101) failed every attempt, ' +
        '[#102](https://buildkite.com/elastic/kibana-on-merge/builds/102) passed on retry. ' +
        'Changes in between: [`1001001...1011011`](https://github.com/elastic/kibana/compare/100100100100100100100100100100...101101101101101101101101101101).'
    );
  });

  it('lists the tests when several are failing', () => {
    expect(renderFailingSuiteComment({ ...suite, lastPassingBuild: undefined }, ctx)).toBe(
      '🔴 2 tests are failing on `main` in `kibana-on-merge`, with no earlier passing run on record: ' +
        '[#101](https://buildkite.com/elastic/kibana-on-merge/builds/101) failed every attempt, ' +
        '[#102](https://buildkite.com/elastic/kibana-on-merge/builds/102) passed on retry. ' +
        'Failing tests: `Discover ES|QL mode shows results` and ' +
        '`Discover ES|QL mode switches back to the data view`.'
    );
  });
});
