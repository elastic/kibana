/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  FlakyTestReport,
  FlakyTestSharedFailure,
  FlakyTestSharedFailureBuild,
} from '@kbn/scout-reporting';
import type { GithubIssue } from '../failed_tests_reporter/github_api';
import { getIssueMetadata, updateIssueMetadata } from '../failed_tests_reporter/issue_metadata';
import {
  BUILDKITE_ORG_URL,
  KIBANA_BLOB_URL,
  codeBlock,
  collapsed,
  formatDateTime,
  formatFailureMessage,
  inlineCode,
  plural,
  table,
} from './markdown';

/**
 * Namespace of the hidden `kibanaCiData` block of a shared failure issue. It has none of the
 * suite or test metadata, so a shared failure issue never counts as tracking one of its files'
 * suites: those that are flaky outside of it get an issue of their own, linking to it.
 */
export const SHARED_FAILURE_METADATA_PREFIX = 'flaky-test-shared-failure';

/** The errors shown, most files first. */
const MAX_ERRORS = 4;
const MAX_ERROR_TITLE_LENGTH = 110;
const MAX_TITLE_LENGTH = 256;

export interface SharedFailureIssueMetadata {
  'group.pipeline': string;
  'group.branch': string;
  'group.owner': string;
  /** Builds posted on the issue, in its body or a comment; the others are new to its readers. */
  'group.buildIds': string[];
  /** The newest report recorded, so that running a report again changes nothing. */
  'report.generatedAt': string;
  /** The newest report posted, in the body or a comment, which the comment cooldown starts at. */
  'report.postedAt': string;
}

const metadataValue = (body: string, key: keyof SharedFailureIssueMetadata): unknown =>
  getIssueMetadata(body, key, undefined, SHARED_FAILURE_METADATA_PREFIX);

export const readSharedFailureIssueMetadata = (
  body: string
): SharedFailureIssueMetadata | undefined => {
  const pipeline = metadataValue(body, 'group.pipeline');
  const branch = metadataValue(body, 'group.branch');
  const owner = metadataValue(body, 'group.owner');
  if (typeof pipeline !== 'string' || typeof branch !== 'string' || typeof owner !== 'string') {
    return undefined;
  }
  const buildIds = metadataValue(body, 'group.buildIds');
  const generatedAt = metadataValue(body, 'report.generatedAt');
  const postedAt = metadataValue(body, 'report.postedAt');
  return {
    'group.pipeline': pipeline,
    'group.branch': branch,
    'group.owner': owner,
    'group.buildIds': Array.isArray(buildIds)
      ? buildIds.filter((id): id is string => typeof id === 'string')
      : [],
    'report.generatedAt': typeof generatedAt === 'string' ? generatedAt : '',
    'report.postedAt': typeof postedAt === 'string' ? postedAt : '',
  };
};

const isAbout = (failure: FlakyTestSharedFailure, metadata: SharedFailureIssueMetadata) =>
  metadata['group.pipeline'] === failure.pipeline &&
  metadata['group.branch'] === failure.branch &&
  metadata['group.owner'] === failure.owner;

/**
 * The issue about the shared failures of the failure's team on its pipeline and branch: the open
 * one, else the one closed last. Issues closed as duplicates are left out.
 */
export const findSharedFailureIssue = (
  failure: FlakyTestSharedFailure,
  issues: readonly GithubIssue[]
): GithubIssue | undefined => {
  const about = issues.filter((issue) => {
    const metadata = readSharedFailureIssueMetadata(issue.body);
    return metadata !== undefined && isAbout(failure, metadata);
  });
  const closedAt = (issue: GithubIssue) => (issue.closed_at ? Date.parse(issue.closed_at) : 0);
  return (
    about.find((issue) => issue.state === 'open') ??
    about
      .filter((issue) => issue.state_reason !== 'duplicate')
      .sort((a, b) => closedAt(b) - closedAt(a))[0]
  );
};

export type SharedFailurePlan =
  | {
      action: 'create';
      /** The issue closed last, which the new one links to. */
      previous?: GithubIssue;
      builds: FlakyTestSharedFailureBuild[];
    }
  | { action: 'comment'; builds: FlakyTestSharedFailureBuild[] }
  | {
      action: 'skip';
      /** Logged: why the issue is left as is. */
      why: string;
    };

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

/** Calendar days between two times, so a report a few minutes earlier in the day still counts. */
const daysBetween = (from: Date, to: Date): number =>
  Math.round(
    (Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate()) -
      Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())) /
      MS_PER_DAY
  );

export interface SharedFailurePlanSettings {
  commentCooldownDays: number;
  reopenGraceHours: number;
}

/**
 * What the report means for the issue about a shared failure. Without one, it is filed. An open
 * one gets a comment with the builds it doesn't name yet, `commentCooldownDays` after the last
 * report it posted at least. A closed one is left closed: the builds after its close and the grace
 * period, which can still run without the fix, get a new issue linking to it, as files of a team
 * failing together again usually do for a cause of their own.
 */
export const planSharedFailureIssue = (
  failure: FlakyTestSharedFailure,
  issue: GithubIssue | undefined,
  report: Pick<FlakyTestReport, 'generatedAt'>,
  { commentCooldownDays, reopenGraceHours }: SharedFailurePlanSettings
): SharedFailurePlan => {
  if (!issue) {
    return { action: 'create', builds: failure.builds };
  }
  const metadata = readSharedFailureIssueMetadata(issue.body);
  const recordedAt = metadata?.['report.generatedAt'];
  if (recordedAt && new Date(recordedAt) >= report.generatedAt) {
    return { action: 'skip', why: 'already has this report' };
  }
  const posted = new Set(metadata?.['group.buildIds'] ?? []);
  const unposted = failure.builds.filter(({ buildId }) => !posted.has(buildId));
  if (issue.state === 'closed') {
    const closedAt = issue.closed_at ? Date.parse(issue.closed_at) : Infinity;
    const after = unposted.filter(
      ({ failedAt }) => failedAt.getTime() > closedAt + reopenGraceHours * MS_PER_HOUR
    );
    return after.length > 0
      ? { action: 'create', previous: issue, builds: after }
      : {
          action: 'skip',
          why: `closed, and no build failed since ${reopenGraceHours} hours after`,
        };
  }
  if (unposted.length === 0) {
    return { action: 'skip', why: 'names every build already' };
  }
  const postedAt = metadata?.['report.postedAt'];
  if (postedAt && daysBetween(new Date(postedAt), report.generatedAt) < commentCooldownDays) {
    return {
      action: 'skip',
      why: `commented less than ${commentCooldownDays} days ago, the next comment names the new builds`,
    };
  }
  return { action: 'comment', builds: unposted };
};

/** `elastic/kibana-management` as the team's GitHub handle. */
const teamHandle = (owner: string): string => (owner.startsWith('@') ? owner : `@${owner}`);

/** The team's name without its organization, for the title. */
const teamName = (owner: string): string => owner.replace(/^@?[^/]+\//, '');

/** Display only; issues are matched on their metadata, never on the title. */
export const sharedFailureIssueTitle = (
  failure: FlakyTestSharedFailure,
  builds: readonly FlakyTestSharedFailureBuild[] = failure.builds
): string => {
  const files = new Set(builds.flatMap(({ filePaths }) => filePaths)).size;
  const title =
    `Shared failure: ${plural(files, 'test file')} of ${teamName(failure.owner)} failed ` +
    `together in ${failure.pipeline}`;
  return title.length > MAX_TITLE_LENGTH ? `${title.slice(0, MAX_TITLE_LENGTH - 1)}…` : title;
};

const buildLink = ({ buildNumber, buildUrl }: FlakyTestSharedFailureBuild): string =>
  buildUrl ? `[#${buildNumber}](${buildUrl})` : `#${buildNumber}`;

const buildsTable = (builds: readonly FlakyTestSharedFailureBuild[]): string =>
  table(
    ['Build', 'First failure', 'Files'],
    builds.map((build) => [
      buildLink(build),
      formatDateTime(build.failedAt),
      String(build.filePaths.length),
    ])
  );

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const errorTitle = (key: string): string => {
  const line = key.split('\n')[0].trim();
  return line.length > MAX_ERROR_TITLE_LENGTH
    ? `${line.slice(0, MAX_ERROR_TITLE_LENGTH - 1)}…`
    : line;
};

const errorsSection = (
  failure: FlakyTestSharedFailure,
  builds: readonly FlakyTestSharedFailureBuild[]
): string | undefined => {
  const buildIds = new Set(builds.map(({ buildId }) => buildId));
  const errors = failure.errors.filter((error) => error.buildIds.some((id) => buildIds.has(id)));
  if (errors.length === 0) {
    return undefined;
  }
  const shown = errors
    .slice(0, MAX_ERRORS)
    .map((error, position) =>
      collapsed(
        `<b>${plural(error.files, 'file')}</b> · ${escapeHtml(errorTitle(error.key))}`,
        codeBlock(formatFailureMessage(error.message)),
        { open: position === 0 }
      )
    );
  const more =
    errors.length > MAX_ERRORS ? [`And ${plural(errors.length - MAX_ERRORS, 'other error')}.`] : [];
  return ['### Errors', ...shown, ...more].join('\n\n');
};

const filesSection = (builds: readonly FlakyTestSharedFailureBuild[]): string => {
  const buildsByFile = new Map<string, FlakyTestSharedFailureBuild[]>();
  for (const build of builds) {
    for (const filePath of build.filePaths) {
      buildsByFile.set(filePath, [...(buildsByFile.get(filePath) ?? []), build]);
    }
  }
  const lines = [...buildsByFile.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([filePath, fileBuilds]) =>
        `- [${inlineCode(filePath)}](${KIBANA_BLOB_URL}/${filePath}) · ` +
        fileBuilds.map(({ buildNumber }) => `#${buildNumber}`).join(', ')
    );
  return [
    '### Files',
    collapsed(`${plural(lines.length, 'file')} and the builds they failed in`, lines.join('\n')),
  ].join('\n\n');
};

const opening = (
  failure: FlakyTestSharedFailure,
  builds: readonly FlakyTestSharedFailureBuild[]
): string => {
  const files = new Set(builds.flatMap(({ filePaths }) => filePaths)).size;
  const pipeline = `[${inlineCode(failure.pipeline)}](${BUILDKITE_ORG_URL}/${failure.pipeline})`;
  return (
    `**${plural(files, 'test file')}** owned by ${inlineCode(teamHandle(failure.owner))} failed ` +
    `together in ${builds.length === 1 ? 'a build' : `${builds.length} builds`} of ${pipeline} ` +
    `on ${inlineCode(failure.branch)}: ${builds.map(buildLink).join(', ')}.`
  );
};

const WHY =
  'So many files of one team failing in the same build have one cause rather than each test ' +
  'being flaky: the deployment the build ran against, such as a Cloud image with a Kibana older ' +
  'than a fix, a setup step or fixture the files share, or a product bug they all hit. Their ' +
  'tests are reported here for these builds, not as flaky one by one.';

const WHAT_TO_DO = [
  '### What to do',
  '1. Find the common cause in the errors above and the logs of the builds.',
  '2. If the builds ran a Kibana older than a fix, nothing is left to do: close this issue.',
  '3. Otherwise close it once fixed. Files of the team failing together again after that get a ' +
    'new issue, linking to this one.',
].join('\n');

const metadataOf = (
  failure: FlakyTestSharedFailure,
  report: Pick<FlakyTestReport, 'generatedAt'>,
  buildIds: readonly string[],
  postedAt: string
): SharedFailureIssueMetadata => ({
  'group.pipeline': failure.pipeline,
  'group.branch': failure.branch,
  'group.owner': failure.owner,
  'group.buildIds': [...new Set(buildIds)].sort(),
  'report.generatedAt': report.generatedAt.toISOString(),
  'report.postedAt': postedAt,
});

export const renderSharedFailureIssueBody = (
  failure: FlakyTestSharedFailure,
  builds: readonly FlakyTestSharedFailureBuild[],
  report: Pick<FlakyTestReport, 'generatedAt'>,
  previous?: number
): string =>
  updateIssueMetadata(
    [
      opening(failure, builds),
      WHY,
      '### Builds',
      buildsTable(builds),
      errorsSection(failure, builds),
      filesSection(builds),
      WHAT_TO_DO,
      previous !== undefined
        ? `Files of the team failed together before in #${previous}.`
        : undefined,
    ]
      .filter((section): section is string => section !== undefined)
      .join('\n\n'),
    metadataOf(
      failure,
      report,
      builds.map(({ buildId }) => buildId),
      report.generatedAt.toISOString()
    ),
    SHARED_FAILURE_METADATA_PREFIX
  );

export const renderSharedFailureIssueComment = (
  failure: FlakyTestSharedFailure,
  builds: readonly FlakyTestSharedFailureBuild[]
): string =>
  [
    `Failed together again: ${opening(failure, builds)}`,
    buildsTable(builds),
    errorsSection(failure, builds),
    filesSection(builds),
  ]
    .filter((section): section is string => section !== undefined)
    .join('\n\n');

/** The issue's body, its text as filed, recording the report and the builds a comment posted. */
export const refreshSharedFailureIssueMetadata = (
  body: string,
  failure: FlakyTestSharedFailure,
  report: Pick<FlakyTestReport, 'generatedAt'>,
  commented: readonly FlakyTestSharedFailureBuild[]
): string => {
  const previous = readSharedFailureIssueMetadata(body);
  return updateIssueMetadata(
    body,
    metadataOf(
      failure,
      report,
      [...(previous?.['group.buildIds'] ?? []), ...commented.map(({ buildId }) => buildId)],
      commented.length > 0
        ? report.generatedAt.toISOString()
        : (previous?.['report.postedAt'] ?? report.generatedAt.toISOString())
    ),
    SHARED_FAILURE_METADATA_PREFIX
  );
};

/** `appex-qa-stateful-kibana-scout-tests on main, elastic/kibana-management` for the log. */
export const describeSharedFailureGroup = ({
  pipeline,
  branch,
  owner,
}: Pick<FlakyTestSharedFailure, 'pipeline' | 'branch' | 'owner'>): string =>
  `${pipeline} on ${branch}, ${owner}`;
