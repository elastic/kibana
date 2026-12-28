/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ToolingLog } from '@kbn/tooling-log';
import type { GithubApi, GithubIssue } from '../failed_tests_reporter/github_api';
import { getIssueMetadata, updateIssueMetadata } from '../failed_tests_reporter/issue_metadata';
import {
  BY_BRANCH,
  FLAKY_TEST_SUITE_METADATA_PREFIX,
  isSummaryLine,
  splitBody,
  SUMMARY_LINE_SEPARATOR,
  type FlakySuiteIssueMetadata,
} from './issue_body';
import { previouslyTrackedIn } from './markdown';
import {
  candidateIssues,
  findMatchingIssues,
  type IssueIndex,
  type MatchableSuite,
  type MatchedIssue,
} from './match_issues';

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The label `/skip` adds; such an issue stays open until its test is unskipped. */
export const SKIPPED_TEST_LABEL = 'skipped-test';

const labelName = (label: unknown): string | undefined => {
  if (typeof label === 'string') {
    return label;
  }
  const name = typeof label === 'object' && label !== null && 'name' in label && label.name;
  return typeof name === 'string' ? name : undefined;
};

/** An open per-test issue about one of a suite's tests, which no longer tracks it once replaced. */
export const isOpenPerTestIssue = ({ issue, match }: MatchedIssue): boolean =>
  (match === 'test' || match === 'moved') && issue.state === 'open';

/** One the suite's issue replaces; the issue of a skipped test is left open, as it tracks the skip. */
export const isReplaced = (matched: MatchedIssue): boolean =>
  isOpenPerTestIssue(matched) &&
  !matched.issue.labels.some((label) => labelName(label) === SKIPPED_TEST_LABEL);

/** The per-test issues the suite's issue replaces (`isReplaced`), by the id of their test. */
export const replacedIssuesByTest = (
  suite: MatchableSuite,
  index: IssueIndex
): Map<string, GithubIssue[]> => {
  const byTest = new Map<string, GithubIssue[]>();
  for (const test of suite.tests) {
    const single = { ...suite, tests: [test] };
    const issues = findMatchingIssues(single, candidateIssues(single, index))
      .filter(isReplaced)
      .map(({ issue }) => issue);
    if (issues.length > 0) {
      byTest.set(test.testId, issues);
    }
  }
  return byTest;
};

/** Each of the issues once, in the order first seen. */
export const distinctIssues = (issues: readonly GithubIssue[]): GithubIssue[] => [
  ...new Map(issues.map((issue) => [issue.number, issue])).values(),
];

const PREVIOUS_ISSUES: keyof FlakySuiteIssueMetadata = 'suite.previousIssues';
/** The line and what sets it off: a paragraph break, or the separator of the line it ends. */
const PREVIOUSLY_TRACKED_LINE = new RegExp(
  `(\\n\\n|${SUMMARY_LINE_SEPARATOR})Previously tracked in #[^\\n]*`,
  'g'
);

const recordedNumbers = (body: string, key: keyof FlakySuiteIssueMetadata): number[] => {
  const value: unknown = getIssueMetadata(body, key, undefined, FLAKY_TEST_SUITE_METADATA_PREFIX);
  return Array.isArray(value) ? value.filter((item): item is number => Number.isInteger(item)) : [];
};

/** The numbers its "Previously tracked in" line lists, for a body that recorded none. */
const numbersInLine = (body: string): number[] =>
  (splitBody(body)[0].match(PREVIOUSLY_TRACKED_LINE) ?? []).flatMap((line) =>
    [...line.matchAll(/#(\d+)/g)].map(([, number]) => Number(number))
  );

const PREVIOUSLY_TRACKED_COLUMN = /^\|.*\| Previously tracked in \|$/;

/** The numbers in the last column of the tests table, which older bodies list them in. */
const numbersInColumn = (body: string): number[] => {
  const lines = splitBody(body)[0].split('\n');
  const header = lines.findIndex((line) => PREVIOUSLY_TRACKED_COLUMN.test(line));
  if (header === -1) {
    return [];
  }
  const rows = lines.slice(header + 2);
  const end = rows.findIndex((row) => !row.startsWith('|'));
  return rows
    .slice(0, end === -1 ? rows.length : end)
    .flatMap((row) => [...(row.split('|').at(-2) ?? '').matchAll(/#(\d+)/g)])
    .map(([, number]) => Number(number));
};

/** Where the line of the owners ends, in a text that has one. */
const endOfSummaryLine = (text: string): number | undefined => {
  let start = 0;
  for (const paragraph of text.split('\n\n')) {
    if (isSummaryLine(paragraph)) {
      return start + paragraph.length;
    }
    start += paragraph.length + 2;
  }
};

/**
 * The body with its "Previously tracked in" line listing `numbers`: where the line already is,
 * else joining the line of its owners when it has one, else at the end of its summary, else at
 * the end of its text (a body without sections).
 */
const withPreviouslyTrackedLine = (body: string, numbers: readonly number[]): string => {
  const [text, metadata] = splitBody(body);
  const existing = [...text.matchAll(PREVIOUSLY_TRACKED_LINE)][0];
  const rest = text.replace(PREVIOUSLY_TRACKED_LINE, '');
  const afterOwners = endOfSummaryLine(rest);
  const afterSummary = rest.indexOf(`\n\n${BY_BRANCH}`);
  const at = existing?.index ?? afterOwners ?? (afterSummary !== -1 ? afterSummary : rest.length);
  const before = rest.slice(0, at);
  const separator = existing?.[1] ?? (afterOwners !== undefined ? SUMMARY_LINE_SEPARATOR : '\n\n');
  return `${before}${separator}${previouslyTrackedIn(numbers)}${rest.slice(at)}${metadata}`;
};

/** The issues a suite issue's body says it replaces, in its metadata, its line or its table. */
export const previouslyTrackedIssues = (body: string): number[] => [
  ...new Set([
    ...recordedNumbers(body, PREVIOUS_ISSUES),
    ...numbersInLine(body),
    ...numbersInColumn(body),
  ]),
];

/**
 * The body of a suite issue that replaces `numbers` after it was filed, with those it doesn't list
 * yet joining its "Previously tracked in" line.
 */
export const listReplacedIssues = (body: string, numbers: readonly number[]): string => {
  const listed = previouslyTrackedIssues(body);
  const added = numbers.filter((number) => !listed.includes(number));
  if (added.length === 0) {
    return body;
  }
  const previous = [...listed, ...added];
  return updateIssueMetadata(
    withPreviouslyTrackedLine(body, previous),
    { [PREVIOUS_ISSUES]: previous },
    FLAKY_TEST_SUITE_METADATA_PREFIX
  );
};

/** The comment, followed by the issues it names as previously tracking the suite. */
export const withPreviouslyTracked = (comment: string, numbers: readonly number[]): string =>
  numbers.length > 0 ? `${comment}\n\n${previouslyTrackedIn(numbers)}` : comment;

/** The comment on a per-test issue closed as a duplicate of its suite's issue. */
export const replacedIssueComment = (suiteIssueNumber: number): string =>
  `Now tracked in #${suiteIssueNumber}, together with the other tests of its suite. New ` +
  'failures will be reported there, so this issue is closed as a duplicate.';

export interface CloseReplacedIssuesOptions {
  github: GithubApi;
  log: ToolingLog;
  dryRun: boolean;
  issues: readonly GithubIssue[];
  suiteIssue: { number: number; id: number };
}

/**
 * Closes each per-test issue as a duplicate of the suite issue, then says so in a comment. The
 * close comes first: the failed-test Slack alert and investigator skip comments on closed issues,
 * and would take the reporter's comment on an open per-test issue for a new failure. Each issue
 * closed is marked so in place, so that later suites of the run see it closed. A failed close is
 * logged and the issue left open for the next run; a failed comment is only logged. Returns the
 * issues closed.
 */
export const closeReplacedIssues = async ({
  github,
  log,
  dryRun,
  issues,
  suiteIssue,
}: CloseReplacedIssuesOptions): Promise<GithubIssue[]> => {
  const closed: GithubIssue[] = [];
  for (const issue of issues) {
    try {
      await github.closeAsDuplicate(issue.number, suiteIssue.id);
    } catch (error) {
      log.warning(
        `failed to close #${issue.number} as a duplicate of #${suiteIssue.number}: ${errorMessage(
          error
        )}`
      );
      continue;
    }
    Object.assign(issue, { state: 'closed', state_reason: 'duplicate' });
    log.info(
      `${dryRun ? 'would close' : 'closed'} #${issue.number} as a duplicate of #${
        suiteIssue.number
      }`
    );
    closed.push(issue);
    try {
      await github.addIssueComment(issue.number, replacedIssueComment(suiteIssue.number));
    } catch (error) {
      log.warning(`failed to comment on #${issue.number}: ${errorMessage(error)}`);
    }
  }
  return closed;
};
