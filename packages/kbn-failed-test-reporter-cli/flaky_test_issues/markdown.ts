/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  FlakyTestBranchStats,
  FlakyTestEntry,
  FlakyTestPipelineStats,
  FlakyTestReport,
  JudgedScope,
  TestFramework,
} from '@kbn/scout-reporting';
import { redactSensitiveGithubFailureText } from '../failed_tests_reporter/report_failure';
import { testHistoryUrl } from '../failed_tests_reporter/test_history_dashboard';

/** Markdown building blocks of the flaky suite issue body. */

export const FRAMEWORK_LABELS: Record<TestFramework, { short: string; long: string }> = {
  playwright: { short: 'Scout', long: 'Scout (Playwright)' },
  ftr: { short: 'FTR', long: 'FTR' },
  jest: { short: 'Jest', long: 'Jest' },
  cypress: { short: 'Cypress', long: 'Cypress' },
};

/** What a config runs, by its `test_run.config.category`; categories not listed here are not shown. */
export const CATEGORY_LABELS: Record<string, string> = {
  'ui-test': 'UI',
  'api-test': 'API',
  'unit-test': 'Unit',
  'unit-integration-test': 'Unit integration',
};

/** Keeps words together on one line in a table cell. */
export const NBSP = '&nbsp;';

export const KIBANA_BLOB_URL = 'https://github.com/elastic/kibana/blob/main';
export const BUILDKITE_ORG_URL = 'https://buildkite.com/elastic';
/** A button with the Kibana logo; GitHub strips the HTML that could style a link as one. */
const DASHBOARD_BUTTON_IMAGE_URL =
  'https://img.shields.io/badge/-%20-005571?logo=kibana&logoColor=white';

/** The Kibana logo button that opens the test's history dashboard. */
export const dashboardButton = (testId: string): string =>
  `[![Dashboard](${DASHBOARD_BUTTON_IMAGE_URL})](${testHistoryUrl(testId)})`;

/** Forbids a line break between two emoji, which browsers otherwise allow. */
const WORD_JOINER = '\u2060';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Markdown table cells cannot contain pipes or line breaks. */
export const cell = (value: string): string =>
  value.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
export const inlineCode = (value: string): string => `\`${value.replace(/`/g, '')}\``;
export const tableRow = (cells: string[]): string => `| ${cells.map(cell).join(' | ')} |`;
export const table = (header: string[], rows: string[][]): string =>
  [tableRow(header), `|${header.map(() => '---').join('|')}|`, ...rows.map(tableRow)].join('\n');

export const plural = (count: number, singular: string, pluralForm = `${singular}s`): string =>
  `${count} ${count === 1 ? singular : pluralForm}`;

/** `a`, `a and b`, `a, b and c` */
export const andList = (items: readonly string[]): string =>
  items.length <= 1
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/** `#1, #2` */
export const issueList = (numbers: readonly number[]): string =>
  numbers.map((number) => `#${number}`).join(', ');

/** `Previously tracked in #1, #2.`: the issues a suite issue replaces. */
export const previouslyTrackedIn = (numbers: readonly number[]): string =>
  `Previously tracked in ${issueList(numbers)}.`;

/** Issues a suite issue replaces, by the id of the test they were about. */
export type PreviousIssues = ReadonlyMap<string, readonly number[]>;

/** `19%`, or `<1%` for a rate that is positive but rounds down to nothing. */
export const formatPercent = (rate: number): string => {
  const percent = Math.round(rate * 100);
  return percent === 0 && rate > 0 ? '<1%' : `${percent}%`;
};

/**
 * Where a Scout target ran, from its location and the architecture its mode starts with:
 * `Local deployment` or `Local serverless simulation`, `ECH` (cloud stateful) or `MKI` (cloud
 * serverless). The bare location when either is unknown.
 */
export const targetEnvironment = ({ mode, type }: { mode: string; type: string }): string => {
  const arch = mode.split('-')[0];
  if (type === 'local') {
    if (arch === 'stateful') return 'Local deployment';
    if (arch === 'serverless') return 'Local serverless simulation';
  }
  if (type === 'cloud') {
    if (arch === 'stateful') return 'ECH';
    if (arch === 'serverless') return 'MKI';
  }
  return type;
};

/** How a pipeline judged on its own runs the tests differently, for its targets' environment. */
const PIPELINE_ENVIRONMENTS: Readonly<Record<string, string>> = {
  'kibana-fips': 'FIPS enabled',
};

/** The Elasticsearch versions of a pipeline that tests a Kibana branch against newer ones. */
const PIPELINE_ES_VERSIONS: Readonly<Record<string, string>> = {
  'kibana-es-forward-compatibility-testing-9-dot-x': 'Elasticsearch 9.x',
};

/** Run scope of an ES forward compatibility build, e.g. `es-forward-compatibility-9.7`. */
const ES_FORWARD_SCOPE = /^es-forward-compatibility-(\d+\.\d+)$/;

/** `Elasticsearch 9.7` for an ES forward compatibility run scope; undefined for any other. */
export const scopeEnvironment = (scope: string | undefined): string | undefined => {
  const esMinor = scope?.match(ES_FORWARD_SCOPE)?.[1];
  return esMinor ? `Elasticsearch ${esMinor}` : undefined;
};

/**
 * `Local deployment (FIPS enabled)`: the environment of a target of a pipeline judged on its own,
 * whose local targets would otherwise read like those of the pipelines judged together. A Cloud
 * target already says where it ran. An Elasticsearch version comes with the Kibana `branch` it
 * was tested with, when known: `Local deployment (Kibana 8.19 with Elasticsearch 9.7)`.
 */
export const pipelineTargetEnvironment = (target: {
  mode: string;
  type: string;
  pipeline?: string;
  scope?: string;
  branch?: string;
}): string => {
  const environment = targetEnvironment(target);
  if (target.pipeline === undefined) {
    return environment;
  }
  const esVersion = scopeEnvironment(target.scope) ?? PIPELINE_ES_VERSIONS[target.pipeline];
  if (esVersion) {
    return target.branch
      ? `${environment} (Kibana ${target.branch} with ${esVersion})`
      : `${environment} (${esVersion})`;
  }
  const note = PIPELINE_ENVIRONMENTS[target.pipeline];
  if (note) {
    return `${environment} (${note})`;
  }
  return target.type === 'local' ? `${environment} (${inlineCode(target.pipeline)})` : environment;
};

/** `**19%** (98 / 505)`, the rate first and in bold, as in the tests table, kept on one line. */
export const formatFailedBuilds = ({
  builds,
  failedBuilds,
  buildFailRate,
}: Pick<FlakyTestBranchStats, 'builds' | 'failedBuilds' | 'buildFailRate'>): string =>
  `**${formatPercent(buildFailRate)}**${NBSP}(${failedBuilds}${NBSP}/${NBSP}${builds})`;

/** `2026-09-08 16:05 UTC` */
export const formatDateTime = (date: Date): string =>
  `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** `8 Sep`, or `8 Sep 2026` with the year. */
export const formatDay = (date: Date, withYear = false): string =>
  `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}${
    withYear ? ` ${date.getUTCFullYear()}` : ''
  }`;

/** `8 Sep 16:05`, UTC: a time within the report window, short enough for a table cell. */
export const formatShortDateTime = (date: Date): string =>
  `${formatDay(date)} ${date.toISOString().slice(11, 16)}`;

/** `3–10 Sep 2026`, `28 Aug – 4 Sep 2026`, `28 Dec 2025 – 4 Jan 2026`, or `7 Sep 2026` for one day. */
export const formatDateRange = (from: Date, to: Date): string => {
  if (from.toISOString().slice(0, 10) === to.toISOString().slice(0, 10)) {
    return formatDay(to, true);
  }
  if (from.getUTCFullYear() !== to.getUTCFullYear()) {
    return `${formatDay(from, true)} – ${formatDay(to, true)}`;
  }
  if (from.getUTCMonth() !== to.getUTCMonth()) {
    return `${formatDay(from)} – ${formatDay(to, true)}`;
  }
  return `${from.getUTCDate()}–${formatDay(to, true)}`;
};

/** `` `kibana-on-merge`, `kibana-pull-request` `` */
export const formatPipelines = (report: FlakyTestReport): string =>
  report.scope.pipelines.map(inlineCode).join(', ');

export type BranchFailures = Pick<FlakyTestBranchStats, 'branch' | 'builds' | 'failedBuilds'>;

/**
 * Branches ordered by failed builds, most first. Over several tests the failed builds add up
 * (a build failing two tests counts twice), which is fine for ordering but not for exact counts.
 */
export const branchesByFailedBuilds = (
  tests: readonly Pick<FlakyTestEntry, 'byBranch'>[]
): BranchFailures[] => {
  const byBranch = new Map<string, BranchFailures>();
  for (const test of tests) {
    for (const { branch, builds, failedBuilds } of test.byBranch) {
      const existing = byBranch.get(branch);
      byBranch.set(branch, {
        branch,
        builds: Math.max(existing?.builds ?? 0, builds),
        failedBuilds: (existing?.failedBuilds ?? 0) + failedBuilds,
      });
    }
  }
  return [...byBranch.values()].sort(
    (a, b) => b.failedBuilds - a.failedBuilds || a.branch.localeCompare(b.branch)
  );
};

/** `` `main` ``, or `` `main` in `kibana-fips` `` for a pipeline judged on its own. */
export const formatScope = ({ branch, pipeline }: JudgedScope): string =>
  pipeline === undefined ? inlineCode(branch) : `${inlineCode(branch)} in ${inlineCode(pipeline)}`;

/** The thresholds a branch has to clear on its own for the test to count as flaky there. */
export type BranchThresholds = Pick<
  FlakyTestReport['thresholds'],
  'minBuilds' | 'minFailedBuilds' | 'minFailRate'
>;

/** Whether the test qualified as flaky on this branch: enough builds and failures, high enough rate. */
export const isFlakyBranch = (
  stats: Pick<FlakyTestBranchStats, 'builds' | 'failedBuilds' | 'buildFailRate'>,
  { minBuilds, minFailedBuilds, minFailRate }: BranchThresholds
): boolean =>
  stats.builds >= minBuilds &&
  stats.failedBuilds >= minFailedBuilds &&
  stats.buildFailRate >= minFailRate;

/**
 * `` **`9.5` 3% (4 / 122)** ``, one line per branch on which the test clears every threshold of the
 * report, highest rate first, a pipeline judged on its own named. The total over branches is left
 * out on purpose, a clean branch dilutes it below what qualified. The rate and counts stay on one
 * line.
 */
export const formatBranchRates = (
  test: Pick<FlakyTestEntry, 'byBranch'>,
  thresholds: BranchThresholds
): string => {
  const flaky = test.byBranch.filter((stats) => isFlakyBranch(stats, thresholds));
  if (flaky.length === 0) {
    return '-';
  }
  return flaky
    .sort(
      (a, b) =>
        b.buildFailRate - a.buildFailRate ||
        b.failedBuilds - a.failedBuilds ||
        formatScope(a).localeCompare(formatScope(b))
    )
    .map(
      (stats) =>
        `**${formatScope(stats)} ${formatPercent(stats.buildFailRate)}${NBSP}(${
          stats.failedBuilds
        }${NBSP}/${NBSP}${stats.builds})**`
    )
    .join('<br>');
};

/** Days of the window a test failed and ran on, as days before the window's end. */
export interface TestDays {
  failed: ReadonlySet<number>;
  ran: ReadonlySet<number>;
}

/**
 * The days the test failed and ran on the branches it is flaky on, those of the tests table.
 * Undefined for reports written before the days were recorded.
 */
export const flakyDays = (
  test: Pick<FlakyTestEntry, 'byBranch'>,
  thresholds: BranchThresholds,
  lookbackDays: number
): TestDays | undefined => {
  const flaky = test.byBranch.filter((stats) => isFlakyBranch(stats, thresholds));
  if (flaky.length === 0 || flaky.some((stats) => stats.ranDaysAgo === undefined)) {
    return undefined;
  }
  // A run at the very start of the window is a whole window before its end
  const days = (values: Array<number[] | undefined>) =>
    new Set(values.flatMap((value) => value ?? []).map((day) => Math.min(day, lookbackDays - 1)));
  return {
    failed: days(flaky.map((stats) => stats.failedDaysAgo)),
    ran: days(flaky.map((stats) => stats.ranDaysAgo)),
  };
};

/**
 * `🟩🟥🟥🟩⬜🟥🟥`: one square per day of the window, oldest first, red for a day the test failed
 * on, green for one it only passed on, white for one it did not run on. The squares never wrap.
 */
export const dayStrip = ({ failed, ran }: TestDays, lookbackDays: number): string =>
  Array.from({ length: lookbackDays }, (_, index) => {
    const daysAgo = lookbackDays - 1 - index;
    if (failed.has(daysAgo)) return '🟥';
    return ran.has(daysAgo) ? '🟩' : '⬜';
  }).join(WORD_JOINER);

/**
 * Rows of the per-test table: a button to each test's history dashboard unless told otherwise,
 * the test's flaky branches, the days it failed on when the report has them, and the issues each
 * test was tracked in before when any has some; the suite's tests come ranked.
 */
export const testsTable = (
  tests: readonly FlakyTestEntry[],
  {
    withDashboardLinks,
    maxRows,
    thresholds,
    lookbackDays,
    previousIssues,
  }: {
    withDashboardLinks: boolean;
    maxRows: number;
    thresholds: BranchThresholds;
    /** Days of the report window, one square each in the strip of the days a test failed on. */
    lookbackDays?: number;
    previousIssues?: PreviousIssues;
  }
): string => {
  const shown = tests.slice(0, maxRows);
  const previousOf = (test: FlakyTestEntry) => previousIssues?.get(test.testId) ?? [];
  const withPrevious = shown.some((test) => previousOf(test).length > 0);
  const daysOf = (test: FlakyTestEntry) =>
    lookbackDays ? flakyDays(test, thresholds, lookbackDays) : undefined;
  const withDays = lookbackDays !== undefined && shown.some((test) => daysOf(test) !== undefined);
  const header = [
    ...(withDashboardLinks ? [''] : []),
    'Test',
    'Flaky branches',
    ...(withDays ? [`Past${NBSP}${lookbackDays}${NBSP}days`] : []),
    ...(withPrevious ? ['Previously tracked in'] : []),
  ];
  const rows = shown.map((test) => {
    const days = daysOf(test);
    return [
      ...(withDashboardLinks ? [dashboardButton(test.testId)] : []),
      test.title,
      formatBranchRates(test, thresholds),
      ...(withDays ? [days && lookbackDays ? dayStrip(days, lookbackDays) : '-'] : []),
      ...(withPrevious ? [issueList(previousOf(test))] : []),
    ];
  });
  const rest = tests.length - maxRows;
  return [
    table(header, rows),
    ...(rest > 0 ? [`and ${plural(rest, 'more flaky test')} in this file.`] : []),
  ].join('\n\n');
};

const MAX_FAILURE_LINES = 12;
const MAX_FAILURE_CHARACTERS = 1200;
/**
 * The collapsed full message is bounded too: GitHub caps an issue body at 65,536 characters, and
 * four errors at this size leave the rest of the body more than half of it.
 */
const MAX_FULL_FAILURE_LINES = 300;
const MAX_FULL_FAILURE_CHARACTERS = 8_000;

/** A failure message safe to post publicly: redacted, fences neutralised, cut to the given size. */
const cutFailureMessage = (message: string, maxLines: number, maxCharacters: number): string => {
  const redacted = redactSensitiveGithubFailureText(message).replace(/```/g, '` ` `').trim();
  const lines = redacted.split('\n');
  let text = lines.slice(0, maxLines).join('\n');
  if (text.length > maxCharacters) {
    text = text.slice(0, maxCharacters);
  }
  return text.length < redacted.length ? `${text}\n…` : text;
};

/** The head of a failure message, what the issue shows inline. */
export const formatFailureMessage = (message: string): string =>
  cutFailureMessage(message, MAX_FAILURE_LINES, MAX_FAILURE_CHARACTERS);

/** The whole failure message, for the collapsed section, within the issue body's limits. */
export const formatFullFailureMessage = (message: string): string =>
  cutFailureMessage(message, MAX_FULL_FAILURE_LINES, MAX_FULL_FAILURE_CHARACTERS);

export const codeBlock = (text: string): string => `\`\`\`text\n${text}\n\`\`\``;

/** A `<details>` block, collapsed unless `open`; blank lines keep the markdown inside rendering. */
export const collapsed = (summary: string, body: string, { open = false } = {}): string =>
  `<details${open ? ' open' : ''}>\n<summary>${summary}</summary>\n\n${body}\n\n</details>`;

/** A Buildkite build and, when known, the job within it that ran the test. */
export interface BuildkiteRef {
  buildUrl?: string;
  jobId?: string;
  /** Label of the step the job ran, e.g. `FTR Configs #21`. */
  stepLabel?: string;
}

/** The job's tab of the build page, which opens its log and artifacts; the build page without a job. */
export const buildkiteJobUrl = (buildUrl: string, jobId?: string): string =>
  jobId && !buildUrl.includes('#') ? `${buildUrl}#${jobId}` : buildUrl;

/**
 * `[#498441](https://buildkite.com/elastic/kibana-pull-request/builds/498441#0199-abcd) · FTR Configs #3 · 2026-09-08 16:05 UTC`,
 * with whichever parts are known.
 */
export const formatBuildLink = (
  { buildUrl, jobId, stepLabel }: BuildkiteRef,
  at: Date | undefined
): string => {
  const number = buildUrl?.match(/\/builds\/(\d+)/)?.[1];
  const link = buildUrl
    ? `[${number ? `#${number}` : 'build'}](${buildkiteJobUrl(buildUrl, jobId)})`
    : undefined;
  const time = at ? formatDateTime(at) : undefined;
  return [link, stepLabel, time].filter((part) => part !== undefined).join(' · ') || '-';
};

const MAX_BRANCH_NAMES = 4;

/**
 * Pull request builds record the head ref as `owner:branch`, or as `pull/<number>/head` on
 * pipelines that check the merge ref out; no release branch looks like either.
 */
export const isPullRequestRef = (branch: string): boolean =>
  branch.includes(':') || branch.startsWith('pull/');

/**
 * `` `main`, `8.19`, `9.4` ``, `57 PRs`, or `` `main`, 3 PRs `` for a mixed pipeline: the branches
 * a pipeline failed on, `main` first then sorted, at most four named before `+N more`. Falls back
 * to the count for reports written before the names were recorded.
 */
export const formatFailedBranches = ({
  failedBranches,
  failedBranchNames,
}: Pick<FlakyTestPipelineStats, 'failedBranches' | 'failedBranchNames'>): string => {
  if (!failedBranchNames) {
    return String(failedBranches);
  }
  const branches = failedBranchNames
    .filter((branch) => !isPullRequestRef(branch))
    .sort((a, b) => Number(b === 'main') - Number(a === 'main') || a.localeCompare(b));
  const pullRequests = failedBranchNames.length - branches.length;
  const parts = branches.slice(0, MAX_BRANCH_NAMES).map(inlineCode);
  if (branches.length > MAX_BRANCH_NAMES) {
    parts.push(`+${branches.length - MAX_BRANCH_NAMES} more`);
  }
  if (pullRequests > 0) {
    parts.push(plural(pullRequests, 'PR'));
  }
  return parts.join(', ') || (failedBranches > 0 ? String(failedBranches) : '-');
};

/** Newest sampled failure of a suite, across its tests. */
export const latestSampleFailure = (tests: readonly FlakyTestEntry[]) =>
  tests
    .flatMap((test) => test.sampleFailures)
    .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())[0];

/** Shortens a test title for prose, e.g. `does not keep a hidden histogram…`. */
export const shortTitle = (title: string, maxLength = 40): string =>
  title.length <= maxLength ? title : `${title.slice(0, maxLength - 1).trimEnd()}…`;
