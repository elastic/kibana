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

/** Run scope of an ES forward compatibility build, e.g. `es-forward-compatibility-9.7`. */
const ES_FORWARD_SCOPE = /^es-forward-compatibility-(\d+\.\d+)$/;

/** `Elasticsearch 9.7` for an ES forward compatibility run scope; undefined for any other. */
export const scopeEnvironment = (scope: string | undefined): string | undefined => {
  const esMinor = scope?.match(ES_FORWARD_SCOPE)?.[1];
  return esMinor ? `Elasticsearch ${esMinor}` : undefined;
};

/** How a pipeline judged on its own runs the tests differently from the others. */
const PIPELINE_ENVIRONMENTS: Readonly<Record<string, string>> = {
  'kibana-fips': 'FIPS',
};

/** The Elasticsearch versions of a pipeline that tests a Kibana branch against newer ones. */
const PIPELINE_ES_VERSIONS: Readonly<Record<string, string>> = {
  'kibana-es-forward-compatibility-testing-9-dot-x': 'Elasticsearch 9.x',
};

/** What frameworks without a Scout target (Jest, Cypress, some FTR runs) record as the mode. */
export const UNKNOWN_TARGET_MODE = 'unknown';

/** A Scout target: what it ran against and where, and the pipeline when it is judged on its own. */
export interface TestTarget {
  /** `<arch>-<domain>`, e.g. `stateful-classic` or `serverless-security_complete`. */
  mode: string;
  /** `local` or `cloud`. */
  type: string;
  pipeline?: string;
  scope?: string;
}

/** Project types whose name is not just their domain capitalised. */
const SOLUTION_LABELS: Readonly<Record<string, string>> = {
  vectordb: 'VectorDB',
};

const capitalised = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)}`;

/** `serverless-security_complete` → arch `serverless`, solution `security`, tier `complete`. */
const targetParts = (mode: string) => {
  const [arch, ...domain] = mode.split('-');
  const [solution = '', ...tier] = domain.join('-').split('_');
  return { arch, solution, tier: tier.join(' ') };
};

/** The mode without its tier, which the modes of one solution share. */
export const targetSolution = (mode: string): string => {
  const { arch, solution } = targetParts(mode);
  return `${arch}-${solution}`;
};

/**
 * `Stateful`, `Serverless Security (complete)`: what a target ran against, in the words of its
 * mode. A mode that is neither stateful nor serverless is shown as recorded.
 */
export const targetKind = (mode: string, { tier: withTier = true } = {}): string => {
  const { arch, solution, tier } = targetParts(mode);
  const name = SOLUTION_LABELS[solution] ?? capitalised(solution);
  if (arch === 'stateful') {
    return solution === 'classic' || solution === '' ? 'Stateful' : `Stateful ${name}`;
  }
  if (arch === 'serverless' && solution !== '') {
    return `Serverless ${name}${withTier && tier ? ` (${tier})` : ''}`;
  }
  return inlineCode(mode);
};

/** Whether a target ran against serverless, by the architecture its mode starts with. */
export const isServerless = (mode: string): boolean => targetParts(mode).arch === 'serverless';

/**
 * How a local target of a pipeline judged on its own differs from that of the others: ` with
 * FIPS`, ` with Elasticsearch 9.7`, else the pipeline's name. A Cloud target already says where
 * it ran.
 */
const targetVariant = ({ type, pipeline, scope }: TestTarget): string => {
  if (pipeline === undefined || type !== 'local') {
    return '';
  }
  const note =
    scopeEnvironment(scope) ?? PIPELINE_ES_VERSIONS[pipeline] ?? PIPELINE_ENVIRONMENTS[pipeline];
  return note ? ` with ${note}` : ` (${inlineCode(pipeline)})`;
};

/**
 * `local`, `local with FIPS`, `on Elastic Cloud (ECH)`: where the servers a target was tested
 * against ran, on the machine that ran the tests or on Elastic Cloud. What local means is said
 * once, under the table of the environments.
 */
export const targetWhere = (target: TestTarget): string => {
  if (target.type === 'local') {
    return `local${targetVariant(target)}`;
  }
  return target.type === 'cloud'
    ? `on Elastic Cloud (${isServerless(target.mode) ? 'MKI' : 'ECH'})`
    : target.type;
};

/**
 * `Stateful, local with FIPS`, `Serverless Security (complete), local`, `Stateful, on Elastic
 * Cloud (ECH)`: a target in words that need no knowledge of the pipelines.
 */
export const targetLabel = (target: TestTarget): string =>
  `${targetKind(target.mode)}, ${targetWhere(target)}`;

/**
 * `Serverless Observability (complete, logs essentials), Serverless Search`: what several modes
 * ran against, the tiers of a solution named together.
 */
export const targetKinds = (modes: readonly string[]): string => {
  const bySolution = new Map<string, string[]>();
  for (const mode of modes) {
    const solution = targetSolution(mode);
    bySolution.set(solution, [...(bySolution.get(solution) ?? []), mode]);
  }
  return [...bySolution.values()]
    .map((sameSolution) => {
      const tiers = sameSolution.map((mode) => targetParts(mode).tier);
      return sameSolution.length > 1 && sameSolution.every(isServerless) && tiers.every(Boolean)
        ? `${targetKind(sameSolution[0], { tier: false })} (${tiers.join(', ')})`
        : sameSolution.map((mode) => targetKind(mode)).join(', ');
    })
    .join(', ');
};

/** `2026-09-08 16:05 UTC` */
export const formatDateTime = (date: Date): string =>
  `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** `8 Sep`, or `8 Sep 2026` with the year. */
export const formatDay = (date: Date, withYear = false): string =>
  `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}${
    withYear ? ` ${date.getUTCFullYear()}` : ''
  }`;

/** `2–9 Sep`, or `28 Dec – 4 Jan` across two months. */
export const formatDayRange = (from: Date, to: Date): string =>
  from.getUTCMonth() === to.getUTCMonth() && from.getUTCFullYear() === to.getUTCFullYear()
    ? `${from.getUTCDate()}–${formatDay(to)}`
    : `${formatDay(from)} – ${formatDay(to)}`;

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

/** Where the pipelines that test deployments on Elastic Cloud run, in the words of `targetWhere`. */
const PIPELINE_CLOUDS: Readonly<Record<string, string>> = {
  'appex-qa-stateful-kibana-ftr-tests': 'on Elastic Cloud (ECH)',
  'appex-qa-stateful-kibana-scout-tests': 'on Elastic Cloud (ECH)',
  'appex-qa-serverless-kibana-ftr-tests': 'on Elastic Cloud (MKI)',
  'appex-qa-serverless-kibana-scout-tests': 'on Elastic Cloud (MKI)',
};

/** `with FIPS`, `on Elastic Cloud (ECH)`: what sets a pipeline judged on its own apart, if known. */
export const pipelinePlace = (pipeline: string): string | undefined => {
  const variant = PIPELINE_ES_VERSIONS[pipeline] ?? PIPELINE_ENVIRONMENTS[pipeline];
  return variant ? `with ${variant}` : PIPELINE_CLOUDS[pipeline];
};

/**
 * `` `main` ``, or for a pipeline judged on its own what sets it apart, in the words of the
 * environments: `` `main` with FIPS ``, `` `main` on Elastic Cloud (ECH) ``. A pipeline it has no
 * words for is named: `` `main` in `some-pipeline` ``.
 */
export const formatScope = ({ branch, pipeline }: JudgedScope): string => {
  if (pipeline === undefined) {
    return inlineCode(branch);
  }
  return `${inlineCode(branch)} ${pipelinePlace(pipeline) ?? `in ${inlineCode(pipeline)}`}`;
};

/** The thresholds a branch has to clear on its own for the test to count as flaky there. */
export type BranchThresholds = Pick<
  FlakyTestReport['thresholds'],
  'minBuilds' | 'minFailedBuilds' | 'minFailRate' | 'recentBuilds' | 'minRecentFailedBuilds'
>;

type JudgedBranchStats = Pick<
  FlakyTestBranchStats,
  'builds' | 'failedBuilds' | 'buildFailRate' | 'recentFailedBuilds'
>;

/** Enough builds and failures over the window, high enough rate. */
const clearsWindowThresholds = (
  stats: JudgedBranchStats,
  { minBuilds, minFailedBuilds, minFailRate }: BranchThresholds
): boolean =>
  stats.builds >= minBuilds &&
  stats.failedBuilds >= minFailedBuilds &&
  stats.buildFailRate >= minFailRate;

/** Whether the test qualified on this branch on its newest builds only, not over the window. */
export const isFlakyOnRecentBuildsOnly = (
  stats: JudgedBranchStats,
  thresholds: BranchThresholds
): boolean => {
  const { minBuilds, recentBuilds = 0, minRecentFailedBuilds = 0 } = thresholds;
  return (
    recentBuilds > 0 &&
    minRecentFailedBuilds > 0 &&
    stats.builds >= minBuilds &&
    (stats.recentFailedBuilds ?? 0) >= minRecentFailedBuilds &&
    !clearsWindowThresholds(stats, thresholds)
  );
};

/** Whether the test qualified as flaky on this branch, over the window or on its newest builds. */
export const isFlakyBranch = (stats: JudgedBranchStats, thresholds: BranchThresholds): boolean =>
  clearsWindowThresholds(stats, thresholds) || isFlakyOnRecentBuildsOnly(stats, thresholds);

/** Days of the window a test failed and ran on, as days before the window's end. */
export interface TestDays {
  failed: ReadonlySet<number>;
  ran: ReadonlySet<number>;
  /** Days it failed with no retry rescuing it; absent when unknown. */
  unrecovered?: ReadonlySet<number>;
}

type DayFields = Pick<FlakyTestBranchStats, 'failedDaysAgo' | 'ranDaysAgo' | 'unrecoveredDaysAgo'>;

/**
 * The days any of the rows failed and ran on, and failed with no retry rescuing it. Undefined when
 * a row has no days recorded, as in reports written before they were; the unrecovered days are
 * left out when a row doesn't know them.
 */
export const daysOf = (rows: readonly DayFields[], lookbackDays: number): TestDays | undefined => {
  if (rows.length === 0 || rows.some((row) => row.ranDaysAgo === undefined)) {
    return undefined;
  }
  // A run at the very start of the window is a whole window before its end
  const days = (values: Array<number[] | undefined>) =>
    new Set(values.flatMap((value) => value ?? []).map((day) => Math.min(day, lookbackDays - 1)));
  return {
    failed: days(rows.map((row) => row.failedDaysAgo)),
    ran: days(rows.map((row) => row.ranDaysAgo)),
    ...(rows.every((row) => row.unrecoveredDaysAgo !== undefined)
      ? { unrecovered: days(rows.map((row) => row.unrecoveredDaysAgo)) }
      : {}),
  };
};

/**
 * `🟩🟨🟥🟩⬜🟨🟨`: one square per day of the window, oldest first: red for a day the test failed
 * on with no retry rescuing it, yellow for one a retry rescued every failure of, green for one it
 * only passed on, white for one it did not run on. Without the unrecovered days, every day it
 * failed on is red. The squares never wrap.
 */
export const dayStrip = ({ failed, ran, unrecovered }: TestDays, lookbackDays: number): string =>
  Array.from({ length: lookbackDays }, (_, index) => {
    const daysAgo = lookbackDays - 1 - index;
    if (failed.has(daysAgo)) {
      return !unrecovered || unrecovered.has(daysAgo) ? '🟥' : '🟨';
    }
    return ran.has(daysAgo) ? '🟩' : '⬜';
  }).join(WORD_JOINER);

/** `1,654` */
export const formatCount = (count: number): string => count.toLocaleString('en-US');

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

/** Small text, for the note under a table; the markdown inside it still renders. */
export const smallText = (text: string): string => `<sub>${text}</sub>`;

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

/** `[kibana-pull-request #498441](…#job)`: a build named by its pipeline, opening the job's tab. */
export const pipelineBuildLink = (buildUrl: string, jobId?: string): string => {
  const [, pipeline, number] = buildUrl.match(/\/([^/]+)\/builds\/(\d+)/) ?? [];
  const name = pipeline && number ? `${pipeline} #${number}` : 'build';
  return `[${name}](${buildkiteJobUrl(buildUrl, jobId)})`;
};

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
 * to the count for reports written before the names were recorded. `pullRequests` replaces the
 * count of the pull requests among them.
 */
export const formatFailedBranches = (
  {
    failedBranches,
    failedBranchNames,
  }: Pick<FlakyTestPipelineStats, 'failedBranches' | 'failedBranchNames'>,
  pullRequests?: number
): string => {
  if (!failedBranchNames) {
    return String(failedBranches);
  }
  const branches = failedBranchNames
    .filter((branch) => !isPullRequestRef(branch))
    .sort((a, b) => Number(b === 'main') - Number(a === 'main') || a.localeCompare(b));
  pullRequests ??= failedBranchNames.length - branches.length;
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
