/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'path';

import type { ToolingLog } from '@kbn/tooling-log';
import { createHash } from 'crypto';
import fs from 'fs';
import { globby } from 'globby';
import type { BuildkiteMetadata } from './buildkite_metadata';
import type { ExistingFailedTestIssues } from './existing_failed_test_issues';
import type { ScoutTestFailureExtended } from './get_scout_failures';
import {
  SCOUT_GITHUB_ISSUES_FILENAME,
  type ScoutGithubIssueDetails,
} from './process_scout_reports';

const SCOUT_TEST_FAILURE_DIR_PATTERN = '.scout/reports/scout-playwright-test-failures-*';
const SUMMARY_REPORT_FILENAME = 'test-failures-summary.json';

// `processScoutReports` persists the GitHub issue link and failure count per failure id in
// `SCOUT_GITHUB_ISSUES_FILENAME`. Load it so the Buildkite/Slack failure summary can render
// the `[N failures]` link the same way it does for FTR failures.
const loadGithubIssues = (dirPath: string): Record<string, ScoutGithubIssueDetails> => {
  const filePath = Path.join(dirPath, SCOUT_GITHUB_ISSUES_FILENAME);
  if (!fs.existsSync(filePath)) {
    return {};
  }
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
};

interface SummaryEntry {
  name: string;
  htmlReportFilename: string;
  /** Set for tests that failed, then passed on a retry, along with the fields below. */
  flaky?: boolean;
  target?: string;
  suite?: string;
  title?: string;
  location?: string;
}

const getFailureId = ({ htmlReportFilename }: SummaryEntry): string =>
  Path.basename(htmlReportFilename, '.html');

/** The flaky tests of the summaries, as failures the issue lookup can identify. */
const getFlakyTests = (summaryData: SummaryEntry[]): ScoutTestFailureExtended[] =>
  summaryData.flatMap((entry) => {
    const { flaky, target, suite, title, location } = entry;
    if (!flaky || !target || !suite || !title || !location) {
      return [];
    }
    return [
      {
        id: getFailureId(entry),
        classname: suite,
        name: title,
        target,
        location,
        // the lookup does not read the rest
        failure: '',
        likelyIrrelevant: false,
        time: '0',
        duration: 0,
        owners: '',
      },
    ];
  });

/** Finds the issue tracking each flaky test, by test id, without updating it. */
const findFlakyTestIssues = async (
  flakyTests: ScoutTestFailureExtended[],
  existingIssues: ExistingFailedTestIssues,
  log: ToolingLog
): Promise<Map<string, string>> => {
  const issues = new Map<string, string>();
  if (flakyTests.length === 0) {
    return issues;
  }

  try {
    await existingIssues.loadForFailures(flakyTests);
  } catch (error) {
    log.warning(`Unable to look up the issues of flaky Scout tests: ${error}`);
    return issues;
  }

  for (const flakyTest of flakyTests) {
    const issue =
      existingIssues.getSuiteIssueForFailure(flakyTest) ?? existingIssues.getForFailure(flakyTest);
    if (issue) {
      issues.set(flakyTest.id, issue.github.htmlUrl);
    }
  }
  return issues;
};

export async function generateScoutTestFailureArtifacts({
  log,
  bkMeta,
  existingIssues,
  flakyOnly = false,
}: {
  log: ToolingLog;
  bkMeta: BuildkiteMetadata;
  /** Used to link flaky tests to the issue that tracks them. */
  existingIssues?: ExistingFailedTestIssues;
  /** Only write the artifacts of tests that failed, then passed on a retry. */
  flakyOnly?: boolean;
}) {
  log.info('Searching for Scout test failure reports');

  const dirs = await globby(SCOUT_TEST_FAILURE_DIR_PATTERN, {
    onlyDirectories: true,
  });

  if (dirs.length === 0) {
    log.info(`No directories found matching pattern: ${SCOUT_TEST_FAILURE_DIR_PATTERN}`);
    return;
  }

  log.info(`Found ${dirs.length} directories matching pattern: ${SCOUT_TEST_FAILURE_DIR_PATTERN}`);
  const reports: Array<{ dirPath: string; summaryData: SummaryEntry[] }> = [];
  for (const dirPath of dirs) {
    const summaryFilePath = Path.join(dirPath, SUMMARY_REPORT_FILENAME);
    // Check if summary JSON exists
    if (!fs.existsSync(summaryFilePath)) {
      log.info(`Summary file not found in: ${dirPath}, skipping artifact generation`);
      continue;
    }
    reports.push({ dirPath, summaryData: JSON.parse(fs.readFileSync(summaryFilePath, 'utf-8')) });
  }

  const flakyTestIssues = existingIssues
    ? await findFlakyTestIssues(
        getFlakyTests(reports.flatMap(({ summaryData }) => summaryData)),
        existingIssues,
        log
      )
    : new Map<string, string>();

  for (const { dirPath, summaryData } of reports) {
    const githubIssues = loadGithubIssues(dirPath);

    log.info(`Creating failure artifacts for report in ${dirPath}`);
    for (const entry of summaryData) {
      const { name, htmlReportFilename, flaky } = entry;
      if (flakyOnly && !flaky) {
        continue;
      }
      const htmlFilePath = Path.join(dirPath, htmlReportFilename);
      const failureHTML = fs.readFileSync(htmlFilePath, 'utf-8');
      const failureId = getFailureId(entry);
      const {
        githubIssue = flakyTestIssues.get(failureId),
        failureCount,
        infraReason,
      } = githubIssues[failureId] ?? {};

      const hash = createHash('sha256').update(name).digest('hex');
      const filenameBase = `${
        process.env.BUILDKITE_JOB_ID ? process.env.BUILDKITE_JOB_ID + '_' : ''
      }${hash}`;
      const dir = Path.join('target', 'test_failures');
      const failureJSON = JSON.stringify(
        {
          name,
          hash,
          buildId: bkMeta.buildId,
          jobId: bkMeta.jobId,
          url: bkMeta.url,
          jobUrl: bkMeta.jobUrl,
          jobName: bkMeta.jobName,
          ...(flaky ? { flaky } : {}),
          ...(githubIssue ? { githubIssue } : {}),
          ...(failureCount !== undefined ? { failureCount } : {}),
          ...(infraReason ? { infraReason } : {}),
        },
        null,
        2
      );
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(Path.join(dir, `${filenameBase}.html`), failureHTML, 'utf8');
      fs.writeFileSync(Path.join(dir, `${filenameBase}.json`), failureJSON, 'utf8');
    }
  }
}
