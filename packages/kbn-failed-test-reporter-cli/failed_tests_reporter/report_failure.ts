/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ExistingFailedTestIssue, FlakySuiteIssue } from './existing_failed_test_issues';
import {
  NOT_AVAILABLE,
  formatDurationFromTime,
  formatDurationSeconds,
  formatOwners,
  getConfigPathFromCommandLine,
} from './failure_details';
import { isScoutFailure } from './failure_identity';
import type { JUnitTestType, TestFailure } from './get_failures';
import { getLocationFromClassname, getReportNameFromClassname } from './get_failures';
import type { ScoutTestFailureExtended } from './get_scout_failures';
import type { GithubApi, GithubIssueComment } from './github_api';
import { getIssueMetadata, updateIssueMetadata } from './issue_metadata';
import { withTestHistoryDashboardLink } from './test_history_dashboard';

function redactHostnameSuffix(text: string, suffix: string): string {
  const escaped = suffix.replace(/\./g, '\\.');
  return text.replace(
    new RegExp(
      `(?:https?:\\/\\/)?[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?\\.${escaped}(?:[^\\s]*)?`,
      'g'
    ),
    () => `<redacted>.${suffix}`
  );
}

const REDACT_HOST_SUFFIXES = ['found.no', 'elastic.co', 'qa.elastic.cloud'] as const;

/** Kept out of the redaction so the failure still says how the request authenticated. */
const AUTH_SCHEME = String.raw`(?:ApiKey|Bearer|Basic|Token|Digest|AWS4-HMAC-SHA256)`;

/** Horizontal whitespace only: a bare credential must never be matched across a line break. */
const BLANK = String.raw`[^\S\r\n]`;

/**
 * A quoted credential. It ends at its closing quote rather than at the first comma, so the
 * comma-separated parts of a Digest or SigV4 value are redacted too. The closing quote is not
 * required to be present, because a failure body is truncated before it is redacted and a
 * credential can run off the end of the text.
 */
const QUOTED_VALUE = String.raw`(["'])(${AUTH_SCHEME}${BLANK}+)?([^"'\r\n]*)`;

/** `authorization` has to be the whole key, not the tail of one like `requiresAuthorization`. */
const KEY_START = String.raw`(?<!\w)`;

/**
 * A JSON `"authorization"` whose value sits on a later line. Only a quoted key may span the
 * separator this way, because a bare header line never continues onto the next line.
 */
const WRAPPED_AUTHORIZATION_RE = new RegExp(
  String.raw`${KEY_START}(["']authorization["']\s*:\s*)${QUOTED_VALUE}`,
  'gi'
);

/**
 * An `authorization` and its credential on one line, either quoted as an object property prints
 * it (`{ authorization: 'ApiKey …' }`) or bare as a header line does (`Authorization: Bearer …`).
 * A bare value must be non-empty so an empty header cannot swallow the line that follows it.
 */
const INLINE_AUTHORIZATION_RE = new RegExp(
  String.raw`${KEY_START}(["']?authorization["']?${BLANK}*[:=]${BLANK}*)(?:${QUOTED_VALUE}|(${AUTH_SCHEME}${BLANK}+)?([^\r\n]+))`,
  'gi'
);

/** A quoted token followed by a colon is the next field's name, not this field's value. */
const FIELD_NAME_AHEAD_RE = /^["']\s*:/;

function redactAuthorizationHeaders(text: string): string {
  return text
    .replace(
      WRAPPED_AUTHORIZATION_RE,
      (match, prefix, quote, scheme = '', _value, offset: number, whole: string) =>
        FIELD_NAME_AHEAD_RE.test(whole.slice(offset + match.length))
          ? match
          : `${prefix}${quote}${scheme}<redacted>`
    )
    .replace(
      INLINE_AUTHORIZATION_RE,
      (_match, prefix, quote, quotedScheme = '', _quotedValue, bareScheme = '') =>
        quote === undefined
          ? `${prefix}${bareScheme}<redacted>`
          : `${prefix}${quote}${quotedScheme}<redacted>`
    );
}

/**
 * The userinfo of a URL (`https://user:password@host`), which is how the test runners pass
 * credentials in `TEST_ES_URL` and `TEST_KIBANA_URL`. It runs to the last `@` of the authority,
 * because a password may contain one, and stops at a quote so that a later `@` in the same
 * unspaced JSON is not mistaken for the end of it.
 */
const URL_USERINFO_RE = /(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/?#"'`]*@/gi;

function redactUrlCredentials(text: string): string {
  return text.replace(URL_USERINFO_RE, '$1<redacted>@');
}

/**
 * Redacts emails, sensitive hostnames (e.g. *.found.no, *.elastic.co, *.qa.elastic.cloud) and
 * credentials from text posted to public GitHub issues.
 */
export function redactSensitiveGithubFailureText(text: string): string {
  // Credentials go first: the email pattern can otherwise consume the header name along with an
  // `@elastic.co` username, leaving the rest of the credential with nothing left to match on.
  let out = redactUrlCredentials(redactAuthorizationHeaders(text));
  out = out.replace(/\bconsole\.qa\.cld\.elstc\.co\b/g, '<redacted>');
  for (const suffix of REDACT_HOST_SUFFIXES) {
    out = redactHostnameSuffix(out, suffix);
  }
  return out.replace(/\S+@elastic\.co\b/g, '<redacted>@elastic.co');
}

function truncateFailureBody(failure: string, maxCharacters: number = 8192): string {
  return failure.length <= maxCharacters
    ? failure
    : [
        failure.substring(0, maxCharacters),
        `[report_failure] output truncated to ${maxCharacters} characters`,
      ].join('\n');
}

function getCodeBlocksFromText(text: string): string[] {
  const blocks: string[] = [];
  const codeBlockRe = /```[\r\n]+([\s\S]*?)[\r\n]+```/g;
  let match: RegExpExecArray | null;
  while ((match = codeBlockRe.exec(text)) !== null) {
    blocks.push(match[1].trim());
  }
  return blocks;
}

/**
 * JUnit failure text is a single blob combining the error message and the stack
 * trace. Extract just the message, i.e. everything before the first stack-frame
 * line, falling back to the full blob when the heuristic yields nothing.
 */
export function extractErrorMessage(failureText: string): string {
  const lines = failureText.split('\n');
  const firstStackFrame = lines.findIndex((line) => /^\s+at /.test(line));
  if (firstStackFrame === -1) {
    return failureText.trim();
  }
  const message = lines.slice(0, firstStackFrame).join('\n').trim();
  return message || failureText.trim();
}

interface ErrorMessageForComment {
  /** redacted, truncated message to post; only set when the message is truly new */
  newErrorMessage?: string;
  /** true when the message is already present on the issue (body or a previous comment) */
  alreadyReported: boolean;
}

/**
 * Decide whether the current error message should be posted in the follow-up
 * comment. It is included only when it is truly new: not already contained in
 * any code block of the issue body or of any previous comment. When the
 * message is a known one, `alreadyReported` lets the comment say so instead of
 * silently omitting it.
 */
function getErrorMessageForComment(
  issueBody: string,
  comments: GithubIssueComment[],
  errorMessage: string | undefined
): ErrorMessageForComment {
  const currentErrorMsg = errorMessage ? truncateFailureBody(errorMessage).trim() : '';
  if (!currentErrorMsg) {
    return { alreadyReported: false };
  }

  const redactedCurrent = redactSensitiveGithubFailureText(currentErrorMsg);
  // The current message from CI is raw. Historical blocks are usually already
  // redacted (we redact before posting), but older issues may still hold raw
  // text. Redacting them again is idempotent.
  const alreadyReported = [issueBody, ...comments.map((comment) => comment.body)]
    .flatMap(getCodeBlocksFromText)
    .some((block) => redactSensitiveGithubFailureText(block).includes(redactedCurrent));

  return alreadyReported
    ? { alreadyReported }
    : { newErrorMessage: redactedCurrent, alreadyReported };
}

const ALREADY_REPORTED_NOTE = 'Error message matches a failure already reported on this issue.';

/**
 * Render the part of a follow-up comment below the build link: the error
 * message when it is new to this issue, a short note when it is a repeat of a
 * known one, or nothing when no message was available to compare.
 */
function renderErrorMessageSection({
  newErrorMessage,
  alreadyReported,
}: ErrorMessageForComment): string {
  if (newErrorMessage) {
    return `\n\nNew error message:\n\`\`\`\n${newErrorMessage}\n\`\`\``;
  }
  if (alreadyReported) {
    return `\n\n${ALREADY_REPORTED_NOTE}`;
  }
  return '';
}

/**
 * Render a `| Field | Value |` markdown table. Shared by all test types so the
 * issue format stays aligned.
 */
function renderDetailsTable(rows: Array<[string, string]>): string[] {
  return [
    '| Field | Value |',
    '|-------|-------|',
    ...rows.map(([field, value]) => `| ${field} | ${value || NOT_AVAILABLE} |`),
  ];
}

/*
 * The `JUnit` functions below handle every failure that arrives as JUnit XML —
 * FTR, Jest, and Cypress — as opposed to the `Scout` ones, which handle Scout's
 * NDJSON failure reports.
 */

function createJUnitTitle(failure: TestFailure, prependTitle: string): string {
  if (prependTitle && prependTitle.trim() !== '') {
    return `Failing test: ${prependTitle} ${failure.classname} - ${failure.name}`;
  }
  return `Failing test: ${failure.classname} - ${failure.name}`;
}

function createScoutTitle(failure: ScoutTestFailureExtended): string {
  return `Failing test: ${failure.classname} - ${failure.name}`;
}

function createJUnitBody(
  failure: TestFailure,
  buildUrl: string,
  branch: string,
  pipeline: string
): string {
  const failureBody = redactSensitiveGithubFailureText(truncateFailureBody(failure.failure));

  const location = failure.location ?? getLocationFromClassname(failure.classname);
  const detailsTable = renderDetailsTable([
    ['Report name', getReportNameFromClassname(failure.classname)],
    ['Location', location === 'unknown' ? '' : location],
    ['Duration', formatDurationFromTime(failure.time)],
    ['Config path', getConfigPathFromCommandLine(failure.commandLine)],
    ['Code Owners', formatOwners(failure.owners)],
  ]);

  const bodyContent = [
    'A test failed on a tracked branch',
    '',
    '**Test Details:**',
    '',
    ...detailsTable,
    '',
    '```',
    failureBody,
    '```',
    '',
    `First failure: [${pipeline || 'CI Build'} - ${branch}](${buildUrl})`,
  ];

  const metadata: Record<string, string | number> = {
    'test.class': failure.classname,
    'test.name': failure.name,
    'test.failCount': 1,
  };
  if (failure.testType) {
    metadata['test.type'] = failure.testType;
  }

  return withTestHistoryDashboardLink(
    updateIssueMetadata(bodyContent.join('\n'), metadata),
    failure
  );
}

/**
 * Create issue body for Scout failures
 */
function createScoutBody(
  failure: ScoutTestFailureExtended,
  buildUrl: string,
  branch: string,
  pipeline: string
): string {
  const failureBody = redactSensitiveGithubFailureText(truncateFailureBody(failure.failure));

  // Create table format for Scout test details
  const scoutDetailsTable = renderDetailsTable([
    ['Test ID', failure.id],
    ['Target', failure.target],
    ['Location', failure.location],
    ['Duration', formatDurationSeconds(failure.duration / 1000)],
    [
      'Module',
      failure.kibanaModule ? `${failure.kibanaModule.id} (${failure.kibanaModule.type})` : '',
    ],
    ['Config path', getConfigPathFromCommandLine(failure.commandLine)],
    ['Code Owners', formatOwners(failure.owners)],
  ]);

  const bodyContent = [
    'A test failed on a tracked branch',
    '',
    '**Scout Test Details:**',
    '',
    ...scoutDetailsTable,
    '',
    '```',
    failureBody,
    '```',
    '',
    `First failure: [${pipeline || 'CI Build'} - ${branch}](${buildUrl})`,
  ];

  // Add screenshot information if available
  if (failure.attachments && failure.attachments.length > 0) {
    const hasScreenshots = failure.attachments.some((attachment) =>
      attachment.contentType.startsWith('image/')
    );

    if (hasScreenshots) {
      bodyContent.push(
        '',
        'Failure screenshots are available in the Buildkite HTML report and artifacts.'
      );
    }
  }

  return withTestHistoryDashboardLink(
    updateIssueMetadata(bodyContent.join('\n'), {
      'test.class': failure.classname,
      'test.name': failure.name,
      'test.failCount': 1,
      'test.type': 'scout',
    }),
    failure
  );
}

/**
 * Distinct from the type definition so we don't silently create new GitHub
 * labels if we add a new test framework.
 */
const JUNIT_FRAMEWORK_LABELS: Record<JUnitTestType, string> = {
  ftr: 'ftr',
  jest: 'jest',
  cypress: 'cypress',
};

async function createJUnitFailureIssue(
  buildUrl: string,
  failure: TestFailure,
  api: GithubApi,
  branch: string,
  pipeline: string,
  prependTitle: string
) {
  const title = createJUnitTitle(failure, prependTitle);
  const body = createJUnitBody(failure, buildUrl, branch, pipeline);
  const labels = failure.testType
    ? ['failed-test', JUNIT_FRAMEWORK_LABELS[failure.testType]]
    : ['failed-test'];

  return await api.createIssue(title, body, labels);
}

async function createScoutFailureIssue(
  buildUrl: string,
  failure: ScoutTestFailureExtended,
  api: GithubApi,
  branch: string,
  pipeline: string
) {
  const title = createScoutTitle(failure);
  const body = createScoutBody(failure, buildUrl, branch, pipeline);
  const labels = ['failed-test', 'scout-playwright'];

  return await api.createIssue(title, body, labels);
}

export async function createFailureIssue(
  buildUrl: string,
  failure: TestFailure | ScoutTestFailureExtended,
  api: GithubApi,
  branch: string,
  pipeline: string,
  prependTitle: string = ''
) {
  if (isScoutFailure(failure)) {
    return createScoutFailureIssue(buildUrl, failure, api, branch, pipeline);
  } else {
    return createJUnitFailureIssue(buildUrl, failure, api, branch, pipeline, prependTitle);
  }
}

/** Options of a follow-up comment. */
interface CommentOptions {
  /** Name the test in the first line, for an issue that tracks a whole suite */
  nameTest?: boolean;
}

/** How a suite issue names the failed test: a Scout failure only knows its describe and title */
export const testLabel = (failure: TestFailure | ScoutTestFailureExtended): string =>
  isScoutFailure(failure) ? `${failure.classname} ${failure.name}` : failure.name;

function createJUnitComment(
  buildUrl: string,
  branch: string,
  pipeline: string,
  errorMessage: ErrorMessageForComment,
  failure?: TestFailure,
  { nameTest }: CommentOptions = {}
): string {
  /*
   * The error message is only included when it has not been reported on the
   * issue before (see getErrorMessageForComment), so repeat failures with a
   * known error stay compact while genuinely new errors surface immediately.
   */
  const subject = nameTest && failure ? `New failure of \`${testLabel(failure)}\`` : 'New failure';
  const buildLink = `${subject}: [${pipeline || 'CI Build'} - ${branch}](${buildUrl})`;
  const prefix =
    branch === 'main' && failure ? withTestHistoryDashboardLink(buildLink, failure) : buildLink;
  return `${prefix}${renderErrorMessageSection(errorMessage)}`;
}

function createScoutComment(
  failure: ScoutTestFailureExtended,
  buildUrl: string,
  branch: string,
  pipeline: string,
  errorMessage: ErrorMessageForComment,
  { nameTest }: CommentOptions = {}
): string {
  /*
   * When there's a new error message, include it in the comment. This provides
   * more context on how the failure has changed since the issue was opened or
   * last updated. Example:
   *
   * New failure for "local-serverless-observability_complete" target: [kibana-on-merge - main](https://buildkite.com/elastic/kibana-on-merge/builds/123456)
   *
   * New error message:
   * ```
   * Error: expect(locator).toBeEnabled() failed
   *
   * Locator: locator('notExist')
   * Expected: enabled
   * Timeout: 10000ms
   * Error: element(s) not found
   *
   * Call log:
   *   - Expect "toBeEnabled" with timeout 10000ms
   *   - waiting for locator('notExist')
   * ```
   *
   * When the error message was already reported on this issue (body or any
   * previous comment), a short note replaces the code block. When no message
   * was available to compare, only the link line is posted.
   */
  const subject = nameTest ? `New failure of \`${testLabel(failure)}\`` : 'New failure';
  const buildLink = `${subject} for "${failure.target}" target: [${
    pipeline || 'CI Build'
  } - ${branch}](${buildUrl})`;
  const prefix = branch === 'main' ? withTestHistoryDashboardLink(buildLink, failure) : buildLink;
  return `${prefix}${renderErrorMessageSection(errorMessage)}`;
}

async function updateJUnitFailureIssue(
  buildUrl: string,
  issue: ExistingFailedTestIssue,
  api: GithubApi,
  branch: string,
  pipeline: string,
  failure?: TestFailure
) {
  const newCount = getIssueMetadata(issue.github.body, 'test.failCount', 0) + 1;
  const newBody = failure
    ? withTestHistoryDashboardLink(
        updateIssueMetadata(issue.github.body, { 'test.failCount': newCount }),
        failure
      )
    : updateIssueMetadata(issue.github.body, { 'test.failCount': newCount });

  await api.editIssueBodyAndEnsureOpen(issue.github.number, newBody);

  let errorMessage: ErrorMessageForComment = { alreadyReported: false };
  if (failure) {
    const comments = await api.getIssueComments(issue.github.number);
    errorMessage = getErrorMessageForComment(
      issue.github.body,
      comments,
      extractErrorMessage(failure.failure)
    );
  }

  const commentText = createJUnitComment(buildUrl, branch, pipeline, errorMessage, failure);
  await api.addIssueComment(issue.github.number, commentText);

  return { newBody, newCount };
}

async function updateScoutFailureIssue(
  buildUrl: string,
  issue: ExistingFailedTestIssue,
  api: GithubApi,
  branch: string,
  pipeline: string,
  failure: ScoutTestFailureExtended
) {
  const newCount = getIssueMetadata(issue.github.body, 'test.failCount', 0) + 1;
  const newBody = withTestHistoryDashboardLink(
    updateIssueMetadata(issue.github.body, { 'test.failCount': newCount }),
    failure
  );

  await api.editIssueBodyAndEnsureOpen(issue.github.number, newBody);

  const comments = await api.getIssueComments(issue.github.number);
  const errorMessage = getErrorMessageForComment(issue.github.body, comments, failure.errorMessage);

  const commentText = createScoutComment(failure, buildUrl, branch, pipeline, errorMessage);
  await api.addIssueComment(issue.github.number, commentText);

  return { newBody, newCount };
}

export async function updateFailureIssue(
  buildUrl: string,
  issue: ExistingFailedTestIssue,
  api: GithubApi,
  branch: string,
  pipeline: string,
  failure?: TestFailure | ScoutTestFailureExtended
) {
  if (failure && isScoutFailure(failure)) {
    return updateScoutFailureIssue(buildUrl, issue, api, branch, pipeline, failure);
  } else {
    return updateJUnitFailureIssue(buildUrl, issue, api, branch, pipeline, failure);
  }
}

/** The failure a suite issue gets a comment about, and the build it failed in. */
export interface SuiteIssueFailureComment {
  buildUrl: string;
  branch: string;
  pipeline: string;
  failure: TestFailure | ScoutTestFailureExtended;
}

/**
 * Count a failure on the suite issue tracking its test. Without `comment`, that's all: the daily
 * flaky report comments on and reopens flaky suites, and the consistent failure check comments on
 * breaks. With it, for a job that doesn't run that check on the issue's repository, the issue is
 * also reopened and gets a comment naming the test and the build. The body text and the
 * `flaky-test-suite` metadata are left alone, so the count lives in the `failed-test` metadata
 * next to it.
 */
export async function updateSuiteIssue(
  issue: FlakySuiteIssue,
  api: GithubApi,
  comment?: SuiteIssueFailureComment
) {
  const { number } = issue.github;
  // the daily report edits the body too, so count on what github has now rather than on the
  // ci-stats copy, which is all there is in dry-run mode
  const body = (await api.getIssue(number))?.body ?? issue.github.body;
  const newCount = getIssueMetadata(body, 'test.failCount', 0) + 1;
  const newBody = updateIssueMetadata(body, { 'test.failCount': newCount });

  if (!comment) {
    await api.editIssue(number, { body: newBody });
    return { newBody, newCount };
  }

  await api.editIssueBodyAndEnsureOpen(number, newBody);
  const { buildUrl, branch, pipeline, failure } = comment;
  const comments = await api.getIssueComments(number);
  const scout = isScoutFailure(failure);
  const errorMessage = getErrorMessageForComment(
    body,
    comments,
    scout ? failure.errorMessage : extractErrorMessage(failure.failure)
  );
  const commentText = scout
    ? createScoutComment(failure, buildUrl, branch, pipeline, errorMessage, { nameTest: true })
    : createJUnitComment(buildUrl, branch, pipeline, errorMessage, failure, { nameTest: true });
  await api.addIssueComment(number, commentText);

  return { newBody, newCount };
}
