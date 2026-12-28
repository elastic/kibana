/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'fs';
import Path from 'path';

import { createFailError, createFlagError } from '@kbn/dev-cli-errors';
import { run } from '@kbn/dev-cli-runner';
import { REPO_ROOT } from '@kbn/repo-info';
import { ScoutFlakyTests } from '@kbn/scout-reporting';

import { DEFAULT_GITHUB_REPO, GithubApi } from '../failed_tests_reporter/github_api';
import { reportFlakySuiteIssues, type IssueRepository } from './reporter';

const DEFAULT_INPUT = 'target/flaky_tests/flaky_tests.json';
const DEFAULT_SUMMARY_PATH = 'target/flaky_tests/github_issues.json';
/** The repository whose `failed-test` issues count as tracking a suite wherever issues are filed. */
const DEFAULT_TRACKING_REPO = DEFAULT_GITHUB_REPO;
/**
 * A year covers the closed issues that could still be about a test in today's report; older ones
 * are mostly about tests since fixed, moved or removed, and fetching all of them would double the
 * requests.
 */
const DEFAULT_CLOSED_SINCE_DAYS = 365;
const DEFAULT_MAX_NEW_ISSUES = 10;
/** The report would otherwise comment on a suite failing every day on each of its runs. */
const DEFAULT_COMMENT_COOLDOWN_DAYS = 3;
/** Covers builds running pre-fix code: in flight at the merge, Cloud images, pending backports. */
const DEFAULT_REOPEN_GRACE_HOURS = 24;
/** A new issue should point at a failure the team can still look at. */
const DEFAULT_RECENT_FAILURE_HOURS = 24;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** `owner/name`, as GitHub spells a repository. */
const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/;

export function runReportFlakyTestIssuesCli() {
  run(
    async ({ log, flagsReader }) => {
      const startedAt = performance.now();
      const inputPath = Path.resolve(REPO_ROOT, flagsReader.requiredString('input'));
      const summaryPath = Path.resolve(REPO_ROOT, flagsReader.requiredString('summary-path'));
      const dryRun = flagsReader.boolean('dry-run');
      const omitSkippedTests = flagsReader.boolean('omit-skipped-tests');
      const updateIssues = flagsReader.boolean('update-issues');
      const replacePerTestIssues = flagsReader.boolean('replace-per-test-issues');
      const token = process.env.GITHUB_TOKEN;
      if (!token) {
        throw createFlagError('GITHUB_TOKEN must be set to read and write GitHub issues');
      }
      const githubRepo = flagsReader.requiredString('github-repo');
      if (!REPO_PATTERN.test(githubRepo)) {
        throw createFlagError('--github-repo must be of the form owner/name');
      }
      // Empty disables the check, e.g. to try the tool out against a sandbox on its own
      const trackingRepo = flagsReader.string('tracking-repo') ?? '';
      if (trackingRepo !== '' && !REPO_PATTERN.test(trackingRepo)) {
        throw createFlagError('--tracking-repo must be of the form owner/name, or empty');
      }
      const closedSinceDays = flagsReader.requiredNumber('closed-since-days');
      if (!Number.isInteger(closedSinceDays) || closedSinceDays < 1) {
        throw createFlagError('--closed-since-days must be a positive integer');
      }
      const maxNewIssues = flagsReader.requiredNumber('max-new-issues');
      if (!Number.isInteger(maxNewIssues) || maxNewIssues < 0) {
        throw createFlagError('--max-new-issues must be a non-negative integer');
      }
      const commentCooldownDays = flagsReader.requiredNumber('comment-cooldown-days');
      if (!Number.isInteger(commentCooldownDays) || commentCooldownDays < 1) {
        throw createFlagError('--comment-cooldown-days must be a positive integer');
      }
      const reopenGraceHours = flagsReader.requiredNumber('reopen-grace-hours');
      if (!Number.isInteger(reopenGraceHours) || reopenGraceHours < 0) {
        throw createFlagError('--reopen-grace-hours must be a non-negative integer');
      }
      const recentFailureHours = flagsReader.requiredNumber('recent-failure-hours');
      if (!Number.isInteger(recentFailureHours) || recentFailureHours < 0) {
        throw createFlagError('--recent-failure-hours must be a non-negative integer');
      }
      const closedSince = new Date(Date.now() - closedSinceDays * MS_PER_DAY);

      log.info(`Reading flaky test report from ${inputPath}`);
      const { data: report } = ScoutFlakyTests.fromFile(inputPath);

      // The tracking repository is only ever read, so its client is a dry-run one: listings
      // still run, anything else would be logged rather than sent
      const tracking: IssueRepository | undefined =
        trackingRepo && trackingRepo !== githubRepo
          ? {
              github: new GithubApi({ log, token, dryRun: true, repo: trackingRepo }),
              repo: trackingRepo,
            }
          : undefined;
      log.info(
        `${dryRun ? 'Dry run against' : 'Filing issues in'} ${githubRepo}: open failed-test ` +
          `issues and those closed in the last ${closedSinceDays} days count as tracking a suite, ` +
          `a closed one until the suite fails more than ${reopenGraceHours} hours after the close` +
          (tracking
            ? `, and a suite whose every test has one in ${tracking.repo} is skipped`
            : '') +
          `; at most ${maxNewIssues} new issues` +
          (recentFailureHours > 0
            ? `, only for suites that failed in the last ${recentFailureHours} hours`
            : '') +
          (omitSkippedTests ? ', flaky tests skipped since are left out' : '') +
          (updateIssues
            ? `, suite issues of suites flaky again are refreshed and commented on, with ` +
              `${commentCooldownDays} days between comments at least`
            : '') +
          (replacePerTestIssues
            ? `, open per-test issues don't count and are closed as duplicates of the suite issue`
            : '')
      );

      const summary = await reportFlakySuiteIssues({
        report,
        github: new GithubApi({ log, token, dryRun, repo: githubRepo }),
        log,
        githubRepo,
        tracking,
        closedSince,
        maxNewIssues,
        recentFailureHours,
        omitSkippedTests,
        updateIssues,
        commentCooldownDays,
        reopenGraceHours,
        replacePerTestIssues,
        dryRun,
      });

      Fs.mkdirSync(Path.dirname(summaryPath), { recursive: true });
      Fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2));

      const { created, updated, skipped, failed } = summary.counts;
      log.info(
        `${summary.suites} flaky suites: ${created} issues created, ${updated} updated, ` +
          `${skipped} skipped, ${failed} failed, ${summary.omittedTests} skipped tests left out` +
          `${dryRun ? ' (dry run, nothing was written)' : ''} (summary in ${summaryPath})`
      );
      log.success(`Finished in ${((performance.now() - startedAt) / 1000).toFixed(2)}s`);
      if (failed > 0) {
        throw createFailError(
          `${failed} GitHub issues could not be created or updated, see the log above`
        );
      }
    },
    {
      description: `
        File a GitHub failed-test issue for every flaky test suite of a report written by
        \`node scripts/scout discover-flaky-tests\` that no issue is about yet, worst suites first
        and up to --max-new-issues per run, for suites that failed in the last
        --recent-failure-hours of the report window. Lists every open failed-test issue and the recently
        closed ones in --github-repo and in --tracking-repo, then matches locally. A suite gets no
        issue when every one of its tests has one in either repository, a per-test issue about it
        or an issue about the suite or its file, open or closed after the test last failed; a
        single test without one is enough for the suite issue to be filed, which links the closed
        issues it replaces. Flaky tests skipped since are left out. A suite
        with an issue of its own in --github-repo has it refreshed: the body is rewritten with
        the report's numbers every 12 hours, a comment with them is posted when the suite failed
        since the issue was filed or last commented on, and that was --comment-cooldown-days ago at
        least, and an issue closed before such a failure is reopened, unless the failure came within
        --reopen-grace-hours of the close. A consistently failing issue keeps its text. With
        --replace-per-test-issues, open per-test issues in --github-repo don't count, and those
        about a suite's flaky tests are closed as duplicates of its issue once it is filed or
        refreshed.

        Examples:
          GITHUB_TOKEN=... node scripts/report_flaky_test_issues --input .scout/flaky_tests.json --dry-run
          GITHUB_TOKEN=... node scripts/report_flaky_test_issues --github-repo elastic/appex-qa-ai
      `,
      flags: {
        string: [
          'input',
          'summary-path',
          'github-repo',
          'tracking-repo',
          'closed-since-days',
          'max-new-issues',
          'recent-failure-hours',
          'comment-cooldown-days',
          'reopen-grace-hours',
        ],
        boolean: ['dry-run', 'omit-skipped-tests', 'update-issues', 'replace-per-test-issues'],
        default: {
          input: DEFAULT_INPUT,
          'summary-path': DEFAULT_SUMMARY_PATH,
          'github-repo': DEFAULT_GITHUB_REPO,
          'tracking-repo': DEFAULT_TRACKING_REPO,
          'closed-since-days': String(DEFAULT_CLOSED_SINCE_DAYS),
          'max-new-issues': String(DEFAULT_MAX_NEW_ISSUES),
          'recent-failure-hours': String(DEFAULT_RECENT_FAILURE_HOURS),
          'comment-cooldown-days': String(DEFAULT_COMMENT_COOLDOWN_DAYS),
          'reopen-grace-hours': String(DEFAULT_REOPEN_GRACE_HOURS),
          'dry-run': false,
          'omit-skipped-tests': true,
          'update-issues': true,
          'replace-per-test-issues': false,
        },
        help: `
          --input               Flaky test report to read [default: ${DEFAULT_INPUT}]
          --summary-path        Where to write the JSON summary [default: ${DEFAULT_SUMMARY_PATH}]
          --github-repo         owner/name of the repository the issues are filed in [default: ${DEFAULT_GITHUB_REPO}]
          --tracking-repo       owner/name whose failed-test issues cover a suite once every one of its tests has one; never written to, empty disables [default: ${DEFAULT_TRACKING_REPO}]
          --closed-since-days   Only closed issues updated within this many days count as tracking a suite [default: ${DEFAULT_CLOSED_SINCE_DAYS}]
          --max-new-issues      Issues created per run, worst suites first [default: ${DEFAULT_MAX_NEW_ISSUES}]
          --recent-failure-hours  Only file a new issue for a suite that failed within this many hours of the end of the report window; 0 disables [default: ${DEFAULT_RECENT_FAILURE_HOURS}]
          --no-omit-skipped-tests  Keep flaky tests that were skipped since
          --no-update-issues    Skip suites with an issue of their own instead of refreshing it
          --comment-cooldown-days  Days to wait after a comment before the issue can get another; reopens always comment [default: ${DEFAULT_COMMENT_COOLDOWN_DAYS}]
          --reopen-grace-hours  Hours after a close whose failures neither reopen the issue nor end its tracking, as they can come from builds without the fix; 0 disables [default: ${DEFAULT_REOPEN_GRACE_HOURS}]
          --replace-per-test-issues  Close the open per-test issues of a suite's flaky tests as duplicates of its issue, rather than count them as tracking it
          --dry-run             Read issues and log what would be filed or updated without writing
        `,
      },
    }
  );
}
