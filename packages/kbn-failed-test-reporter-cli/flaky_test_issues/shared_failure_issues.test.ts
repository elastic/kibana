/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FlakyTestSharedFailure, FlakyTestSharedFailureBuild } from '@kbn/scout-reporting';
import { describeIssue, findMatchingIssues, indexIssues, candidateIssues } from './match_issues';
import {
  findSharedFailureIssue,
  planSharedFailureIssue,
  readSharedFailureIssueMetadata,
  refreshSharedFailureIssueMetadata,
  renderSharedFailureIssueBody,
  renderSharedFailureIssueComment,
  sharedFailureIssueTitle,
} from './shared_failure_issues';
import { flakyTest, GENERATED_AT, githubIssue } from './test_fixtures';
import { groupIntoSuites } from './suites';

const PIPELINE = 'appex-qa-stateful-kibana-scout-tests';
const OWNER = 'elastic/obs-signals-metrics-team';
const FILES = Array.from(
  { length: 3 },
  (_, index) => `src/platform/plugins/shared/discover/test/scout/metrics/${index}.spec.ts`
);

const build = (
  buildNumber: number,
  failedAt: string,
  filePaths: string[] = FILES
): FlakyTestSharedFailureBuild => ({
  buildId: `build-${buildNumber}`,
  buildNumber,
  buildUrl: `https://buildkite.com/elastic/${PIPELINE}/builds/${buildNumber}`,
  failedAt: new Date(failedAt),
  filePaths,
});

const failure = (builds = [build(689, '2026-09-04T10:00:00.000Z')]): FlakyTestSharedFailure => ({
  pipeline: PIPELINE,
  branch: 'main',
  owner: OWNER,
  builds,
  filePaths: [...new Set(builds.flatMap(({ filePaths }) => filePaths))].sort(),
  errors: [
    {
      key: 'Error: expect(locator).toBeVisible() failed',
      message: 'Error: expect(locator).toBeVisible() failed\n\nLocator: locator(<grid>)',
      files: 3,
      buildIds: builds.map(({ buildId }) => buildId),
    },
  ],
});

const report = { generatedAt: GENERATED_AT };
const settings = { commentCooldownDays: 3, reopenGraceHours: 24 };

/** The issue filed for `filed`, by the report generated at `filedAt`. */
const filedIssue = (
  number: number,
  filed: FlakyTestSharedFailure,
  overrides: Partial<Parameters<typeof githubIssue>[0]> = {},
  filedAt = new Date('2026-09-04T12:00:00.000Z')
) =>
  githubIssue({
    number,
    title: sharedFailureIssueTitle(filed),
    body: renderSharedFailureIssueBody(filed, filed.builds, { generatedAt: filedAt }),
    ...overrides,
  });

describe('renderSharedFailureIssueBody', () => {
  it('names the team, its files, the builds and their errors, with the metadata to match it', () => {
    const shared = failure([
      build(689, '2026-09-04T10:00:00.000Z'),
      build(690, '2026-09-05T10:00:00.000Z', FILES.slice(0, 2)),
    ]);
    const body = renderSharedFailureIssueBody(shared, shared.builds, report, 412);

    expect(sharedFailureIssueTitle(shared)).toBe(
      `Shared failure: 3 test files of obs-signals-metrics-team failed together in ${PIPELINE}`
    );
    expect(body).toContain(
      `**3 test files** owned by \`@elastic/obs-signals-metrics-team\` failed together in 2 builds ` +
        `of [\`${PIPELINE}\`](https://buildkite.com/elastic/${PIPELINE}) on \`main\`: ` +
        `[#689](https://buildkite.com/elastic/${PIPELINE}/builds/689), ` +
        `[#690](https://buildkite.com/elastic/${PIPELINE}/builds/690).`
    );
    expect(body).toContain(
      `| [#690](https://buildkite.com/elastic/${PIPELINE}/builds/690) | 2026-09-05 10:00 UTC | 2 |`
    );
    expect(body).toContain('<b>3 files</b> · Error: expect(locator).toBeVisible() failed');
    expect(body).toContain('Locator: locator(<grid>)');
    expect(body).toContain(
      `- [\`${FILES[0]}\`](https://github.com/elastic/kibana/blob/main/${FILES[0]}) · #689, #690`
    );
    expect(body).toContain(
      `- [\`${FILES[2]}\`](https://github.com/elastic/kibana/blob/main/${FILES[2]}) · #689\n`
    );
    expect(body).toContain('Files of the team failed together before in #412.');
    expect(readSharedFailureIssueMetadata(body)).toEqual({
      'group.pipeline': PIPELINE,
      'group.branch': 'main',
      'group.owner': OWNER,
      'group.buildIds': ['build-689', 'build-690'],
      'report.generatedAt': GENERATED_AT.toISOString(),
      'report.postedAt': GENERATED_AT.toISOString(),
    });
  });

  it('is related to, never tracking, the suites of its files', () => {
    const issue = filedIssue(500, failure());
    const [suite] = groupIntoSuites([flakyTest({ filePath: FILES[0] })]);
    const index = indexIssues([describeIssue(issue)]);

    expect(findMatchingIssues(suite, candidateIssues(suite, index))).toEqual([
      { issue, match: 'file' },
    ]);
  });
});

describe('findSharedFailureIssue', () => {
  it('finds the open issue of the team on the pipeline and branch, else the one closed last', () => {
    const shared = failure();
    const other = { ...shared, owner: 'elastic/kibana-management' };
    const closedEarlier = filedIssue(1, shared, {
      state: 'closed',
      closed_at: '2026-08-01T00:00:00.000Z',
    });
    const closedLater = filedIssue(2, shared, {
      state: 'closed',
      closed_at: '2026-08-20T00:00:00.000Z',
    });
    const duplicate = filedIssue(3, shared, {
      state: 'closed',
      state_reason: 'duplicate',
      closed_at: '2026-08-30T00:00:00.000Z',
    });
    const otherTeam = filedIssue(4, other);
    const otherBranch = filedIssue(5, { ...shared, branch: '9.5' });

    expect(
      findSharedFailureIssue(shared, [
        closedEarlier,
        closedLater,
        duplicate,
        otherTeam,
        otherBranch,
      ])?.number
    ).toBe(2);
    expect(findSharedFailureIssue(shared, [closedLater, filedIssue(6, shared)])?.number).toBe(6);
    expect(findSharedFailureIssue(shared, [otherTeam, githubIssue({ number: 7 })])).toBeUndefined();
  });
});

describe('planSharedFailureIssue', () => {
  const filed = failure([build(689, '2026-09-04T10:00:00.000Z')]);
  const now = failure([
    build(689, '2026-09-04T10:00:00.000Z'),
    build(692, '2026-09-06T10:00:00.000Z'),
  ]);

  it('files an issue for a shared failure without one', () => {
    expect(planSharedFailureIssue(now, undefined, report, settings)).toEqual({
      action: 'create',
      builds: now.builds,
    });
  });

  it('comments on the open issue with the builds it does not name yet', () => {
    expect(planSharedFailureIssue(now, filedIssue(500, filed), report, settings)).toEqual({
      action: 'comment',
      builds: [now.builds[1]],
    });
  });

  it('leaves the open issue alone when it names every build, or has this report', () => {
    expect(planSharedFailureIssue(filed, filedIssue(500, filed), report, settings)).toMatchObject({
      action: 'skip',
    });
    expect(
      planSharedFailureIssue(now, filedIssue(500, filed, {}, GENERATED_AT), report, settings)
    ).toEqual({ action: 'skip', why: 'already has this report' });
  });

  it('waits for the comment cooldown, leaving the new builds to the next comment', () => {
    const recent = filedIssue(500, filed, {}, new Date('2026-09-07T12:00:00.000Z'));

    expect(planSharedFailureIssue(now, recent, report, settings)).toMatchObject({
      action: 'skip',
      why: expect.stringContaining('commented less than 3 days ago'),
    });
  });

  it('files a new issue, linking the closed one, for builds failing after its close and grace', () => {
    const closed = filedIssue(500, filed, {
      state: 'closed',
      closed_at: '2026-09-05T08:00:00.000Z',
    });

    expect(planSharedFailureIssue(now, closed, report, settings)).toEqual({
      action: 'create',
      previous: closed,
      builds: [now.builds[1]],
    });
    // #692 failed within a day of the close: it may not have had the fix
    const justClosed = { ...closed, closed_at: '2026-09-06T00:00:00.000Z' };
    expect(planSharedFailureIssue(now, justClosed, report, settings)).toMatchObject({
      action: 'skip',
    });
  });
});

describe('refreshSharedFailureIssueMetadata', () => {
  it('records the report, and the builds and time of a comment', () => {
    const filed = failure();
    const body = renderSharedFailureIssueBody(filed, filed.builds, {
      generatedAt: new Date('2026-09-04T12:00:00.000Z'),
    });
    const newBuild = build(692, '2026-09-06T10:00:00.000Z');

    expect(
      readSharedFailureIssueMetadata(
        refreshSharedFailureIssueMetadata(body, filed, report, [newBuild])
      )
    ).toMatchObject({
      'group.buildIds': ['build-689', 'build-692'],
      'report.generatedAt': GENERATED_AT.toISOString(),
      'report.postedAt': GENERATED_AT.toISOString(),
    });
    expect(
      readSharedFailureIssueMetadata(refreshSharedFailureIssueMetadata(body, filed, report, []))
    ).toMatchObject({
      'group.buildIds': ['build-689'],
      'report.postedAt': '2026-09-04T12:00:00.000Z',
    });
  });
});

describe('renderSharedFailureIssueComment', () => {
  it('names the new builds, their files and errors', () => {
    const newBuild = build(692, '2026-09-06T10:00:00.000Z', FILES.slice(1));
    const comment = renderSharedFailureIssueComment(
      failure([build(689, '2026-09-04T10:00:00.000Z'), newBuild]),
      [newBuild]
    );

    expect(comment).toContain(
      'Failed together again: **2 test files** owned by `@elastic/obs-signals-metrics-team` ' +
        'failed together in a build of'
    );
    expect(comment).toContain(`[#692](https://buildkite.com/elastic/${PIPELINE}/builds/692)`);
    expect(comment).not.toContain('/builds/689');
    expect(comment).toContain('Error: expect(locator).toBeVisible() failed');
  });
});
