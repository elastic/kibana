/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { addMessagesToReport } from './add_messages_to_report';
import { extractErrorMessage } from './failure_text';
import { getFailures, type TestFailure } from './get_failures';
import type { ProcessReportsParams } from './process_reports_types';
import { createFailureIssue, updateFailureIssue, updateSuiteIssue } from './report_failure';
import { reportFailuresToEs } from './report_failures_to_es';
import { reportFailuresToFile } from './report_failures_to_file';
import { getReportMessageIter } from './report_metadata';
import { getRootMetadata, readTestReport } from './test_report';

// For FTR reports only, at most one NEW GitHub issue is opened per report. `--bail` used to stop a
// config at its first failure, so at most one new failure per run reached the reporter; a broken
// FTR config can otherwise open an issue per test. Multiple distinct new FTR failures in one run
// usually indicate a systemic/environmental failure (e.g. out of disk space). Existing tracked
// issues are always updated regardless. Duplicate classname+name entries (e.g. retry artifacts)
// are deduplicated for every test type and do not consume the slot.
// See https://github.com/elastic/kibana/issues/278308.
//
// Jest and Cypress keep one issue per distinct new failure: a single XML file can legitimately
// contain several independent failures, and capping those would drop GitHub tracking.
//
// Failures the FTR marked as cascading are excluded from GitHub regardless of test type: they are
// trailing Mocha timeouts that describe the same event. Only the failure that caused them reaches
// GitHub; the rest are listed on its report.
//
// FTR failures sharing an error message with enough others in the same report are one event too
// (e.g. an API they all call returning 500), so the group opens at most one new issue: for its
// first failure, and only when none of its tests is tracked yet. Tracked issues are still updated.
const SAME_ERROR_MIN_FAILURES = 3;

const describeFailure = ({ name, location }: TestFailure) =>
  location && location !== 'unknown' ? `"${name}" (${location})` : `"${name}"`;

/**
 * Point every failure in a same-error group at the group's first failure. Returns, per first
 * failure, the issue of a tracked test in its group, which then stands in for a new issue.
 */
const markSameErrorFailures = (
  failures: TestFailure[],
  getTrackedIssueUrl: (failure: TestFailure) => string | undefined
) => {
  const failuresByError = new Map<string, TestFailure[]>();
  const seenKeys = new Set<string>();

  for (const failure of failures) {
    if (failure.testType !== 'ftr' || failure.likelyIrrelevant || failure.cascading) {
      continue;
    }

    const key = `${failure.classname}\n${failure.name}`;
    const errorMessage = extractErrorMessage(failure.failure);
    if (!errorMessage || seenKeys.has(key)) {
      continue;
    }
    seenKeys.add(key);

    const group = failuresByError.get(errorMessage);
    if (group) {
      group.push(failure);
    } else {
      failuresByError.set(errorMessage, [failure]);
    }
  }

  const trackedIssueUrlByFirstFailure = new Map<TestFailure, string>();
  for (const [first, ...rest] of failuresByError.values()) {
    if (rest.length + 1 < SAME_ERROR_MIN_FAILURES) {
      continue;
    }

    let trackedIssueUrl: string | undefined;
    for (const failure of rest) {
      failure.sameErrorAs = first;
      trackedIssueUrl ??= getTrackedIssueUrl(failure);
    }
    if (trackedIssueUrl) {
      trackedIssueUrlByFirstFailure.set(first, trackedIssueUrl);
    }
  }
  return trackedIssueUrlByFirstFailure;
};

/** Returns the failures considered for an issue: not irrelevant, not cascading, no duplicates. */
export async function processJUnitReports(
  reportPaths: string[],
  params: ProcessReportsParams
): Promise<TestFailure[]> {
  const considered: TestFailure[] = [];
  const {
    log,
    existingIssues,
    buildUrl,
    githubApi,
    branch,
    pipeline,
    prependTitle,
    updateGithub,
    perTestIssues,
    suiteIssueComments,
    indexInEs,
    reportUpdate,
    bkMeta,
  } = params;

  for (const reportPath of reportPaths) {
    const report = await readTestReport(reportPath);
    const messages = Array.from(getReportMessageIter(report));
    const failures = getFailures(report);

    await existingIssues.loadForFailures(failures);

    if (indexInEs) {
      await reportFailuresToEs(log, failures);
    }

    const trackedSameErrorIssueUrls = markSameErrorFailures(
      failures,
      (failure) =>
        (existingIssues.getSuiteIssueForFailure(failure) ?? existingIssues.getForFailure(failure))
          ?.github.htmlUrl
    );

    const seenNewIssueKeys = new Set<string>();
    let newIssueCreated = false;
    let skippedNewFailures = 0;
    let cascadingFailures = 0;
    let sameErrorFailures = 0;

    for (const failure of failures) {
      const pushMessage = (msg: string) => {
        messages.push({
          classname: failure.classname,
          name: failure.name,
          message: msg,
        });
      };

      if (failure.likelyIrrelevant) {
        const { infraReason } = failure;
        if (infraReason) {
          log.info(
            `FTR failure is likely an infrastructure issue (${infraReason.category}): ` +
              `${failure.classname} - ${failure.name}`
          );
        }
        pushMessage(
          (infraReason
            ? `Failure is likely an infrastructure issue (${infraReason.category})`
            : 'Failure is likely irrelevant') +
            (updateGithub ? ', so an issue was not created or updated' : '') +
            (infraReason ? `. ${infraReason.message}` : '')
        );
        continue;
      }

      if (failure.cascading) {
        cascadingFailures += 1;
        pushMessage(
          'Failure is a consequence of an earlier Mocha timeout that aborted the config run, so an ' +
            'issue was not created or updated. See the failure that caused the abort.'
        );
        failure.failureCount = 0;
        continue;
      }

      // Deduplicate by classname+name: retry artifacts can emit the same test twice in one XML.
      const key = `${failure.classname}\n${failure.name}`;
      if (seenNewIssueKeys.has(key)) {
        failure.failureCount = 0;
        continue;
      }
      seenNewIssueKeys.add(key);
      considered.push(failure);

      // a test tracked by a suite issue gets its failures counted there, not on an issue of its own;
      // the daily report and the consistent failure check comment on it, or this job without the check
      const suiteIssue = existingIssues.getSuiteIssueForFailure(failure);
      if (suiteIssue) {
        const { newBody, newCount } = await updateSuiteIssue(
          suiteIssue,
          githubApi,
          suiteIssueComments ? { buildUrl, branch, pipeline, failure } : undefined
        );
        const url = suiteIssue.github.htmlUrl;
        // in dry-run nothing was written, so the next failure of the suite counts from the same body
        if (updateGithub) {
          suiteIssue.github.body = newBody;
        }
        failure.githubIssue = url;
        failure.failureCount = updateGithub ? newCount : newCount - 1;
        pushMessage(
          `Test is tracked by a flaky suite issue with ${
            newCount - 1
          } failures on tracked branches: ${url}`
        );
        if (updateGithub) {
          pushMessage(`Updated flaky suite issue: ${url} (fail count: ${newCount})`);
        }
        continue;
      }

      // its per-test issue, if any, is left for the suite issue it gets to replace
      if (!perTestIssues) {
        pushMessage('No suite issue tracks this test yet');
        failure.failureCount = 0;
        continue;
      }

      const existingIssue = existingIssues.getForFailure(failure);
      if (existingIssue) {
        const { newBody, newCount } = await updateFailureIssue(
          buildUrl,
          existingIssue,
          githubApi,
          branch,
          pipeline,
          failure
        );
        const url = existingIssue.github.htmlUrl;
        if (updateGithub) {
          existingIssue.github.body = newBody;
        }
        failure.githubIssue = url;
        failure.failureCount = updateGithub ? newCount : newCount - 1;
        pushMessage(`Test has failed ${newCount - 1} times on tracked branches: ${url}`);
        if (updateGithub) {
          pushMessage(`Updated existing issue: ${url} (fail count: ${newCount})`);
        }
        continue;
      }

      if (failure.sameErrorAs) {
        sameErrorFailures += 1;
        pushMessage(
          `Skipped opening a new issue: failed with the same error as ` +
            `${describeFailure(failure.sameErrorAs)}, an earlier failure in this run`
        );
        failure.failureCount = 0;
        continue;
      }

      const trackedSameErrorIssueUrl = trackedSameErrorIssueUrls.get(failure);
      if (trackedSameErrorIssueUrl) {
        sameErrorFailures += 1;
        pushMessage(
          'Skipped opening a new issue: later tests in this run failed with the same error and ' +
            `one is already tracked: ${trackedSameErrorIssueUrl}`
        );
        failure.failureCount = 0;
        continue;
      }

      // Cap new issues only for FTR. Jest/Cypress (and unrecognized types) keep one issue each.
      const capNewIssues = failure.testType === 'ftr';
      if (capNewIssues && newIssueCreated) {
        skippedNewFailures += 1;
        pushMessage(
          'Skipped opening a new issue: only the first new FTR failure in a report opens a GitHub ' +
            'issue, multiple new failures in one run usually indicate a systemic failure'
        );
        failure.failureCount = 0;
        continue;
      }

      if (capNewIssues) {
        newIssueCreated = true;
      }
      const newIssue = await createFailureIssue(
        buildUrl,
        failure,
        githubApi,
        branch,
        pipeline,
        prependTitle
      );
      existingIssues.addNewlyCreated(failure, newIssue);
      pushMessage('Test has not failed recently on tracked branches');
      if (updateGithub) {
        pushMessage(`Created new issue: ${newIssue.html_url}`);
        failure.githubIssue = newIssue.html_url;
      }
      failure.failureCount = updateGithub ? 1 : 0;
    }

    if (cascadingFailures > 0) {
      log.info(
        `Ignored ${cascadingFailures} failure(s) in ${reportPath} that cascaded from an earlier ` +
          `Mocha timeout aborting the config run. They are listed on the report of the failure ` +
          `that caused the abort.`
      );
    }

    if (sameErrorFailures > 0) {
      log.info(
        `Skipped opening new issues for ${sameErrorFailures} failure(s) in ${reportPath} that ` +
          `share their error with other failures in the run. Tracked issues were updated normally.`
      );
    }

    if (skippedNewFailures > 0) {
      log.warning(
        `Opened one new issue for the first new FTR failure and skipped ${skippedNewFailures} ` +
          `additional new FTR failure(s) for ${reportPath}, likely a systemic failure. Existing ` +
          `tracked issues were updated normally. All failures are still indexed to ES and ` +
          `written to the failure report.`
      );
    }

    // mutates report to include messages and writes updated report to disk
    await addMessagesToReport({
      report,
      messages,
      log,
      reportPath,
      dryRun: !reportUpdate,
    });

    await reportFailuresToFile(log, failures, bkMeta, getRootMetadata(report));
  }

  return considered;
}
