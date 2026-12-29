/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FlakyTestReport } from '@kbn/scout-reporting';
import { formatPercent, formatScope, isPullRequestRef } from './markdown';
import type { FlakySuite } from './suites';

/** Sets the suites that fail the most builds apart from the other `failed-test` issues. */
export const HIGH_IMPACT_LABEL = 'impact:high';

/** Failed builds of one test on one branch that make its suite high impact, whatever the rate. */
const MIN_FAILED_BUILDS = 40;
/** The share of builds that does too, on a branch with enough builds for it to mean something. */
const MIN_FAIL_RATE = 0.2;
const MIN_BUILDS_FOR_FAIL_RATE = 50;
/** Pull requests the suite failed in that make it high impact, whatever its branches say. */
const MIN_PULL_REQUESTS = 100;

// Prefer the verified PR numbers. Older reports only recorded the head refs in test errors.
export const failedPullRequests = ({ tests }: Pick<FlakySuite, 'tests'>): number => {
  const numbers = tests.flatMap(({ pullRequestFailures }) => pullRequestFailures?.numbers ?? []);
  if (numbers.length) return new Set(numbers).size;
  return new Set(
    tests
      .flatMap(({ errors }) => errors.flatMap(({ branches }) => branches))
      .filter(isPullRequestRef)
  ).size;
};

/**
 * Whether the builds a test failed on a branch are enough to make its suite high impact. Never
 * for a pull request.
 */
export const isHighImpactBranch = ({
  branch,
  builds,
  failedBuilds,
}: {
  branch: string;
  builds: number;
  failedBuilds: number;
}): boolean =>
  !isPullRequestRef(branch) &&
  (failedBuilds >= MIN_FAILED_BUILDS ||
    (builds >= MIN_BUILDS_FOR_FAIL_RATE && failedBuilds / builds >= MIN_FAIL_RATE));

/** Whether the pull requests a suite failed in are enough to make it high impact. */
export const isHighImpactPullRequests = (pullRequests: number): boolean =>
  pullRequests >= MIN_PULL_REQUESTS;

/**
 * What makes the suite high impact, each with its own numbers; nothing when it is not:
 *
 * - a test failed `MIN_FAILED_BUILDS` builds of a branch in the report window, or `MIN_FAIL_RATE`
 *   of at least `MIN_BUILDS_FOR_FAIL_RATE`, pull requests left out. On a busy branch a low rate is
 *   still many failed builds: 9% of a week of `main` is about 40. Of the branches that qualify,
 *   the one with the most failed builds is named;
 * - the suite failed in `MIN_PULL_REQUESTS` pull requests. One pull request can break a test
 *   itself, a hundred that fail on it don't.
 */
const highImpactReasons = (suite: Pick<FlakySuite, 'tests'>): string[] => {
  const [worst] = suite.tests
    .flatMap(({ byBranch }) => byBranch)
    .filter(isHighImpactBranch)
    .sort((a, b) => b.failedBuilds - a.failedBuilds);
  const pullRequests = failedPullRequests(suite);
  const reasons: string[] = [];
  if (worst && worst.failedBuilds >= MIN_FAILED_BUILDS) {
    reasons.push(
      `a test failed ${worst.failedBuilds} builds on ${formatScope(worst)} ` +
        `(threshold: ${MIN_FAILED_BUILDS})`
    );
  } else if (worst) {
    reasons.push(
      `a test failed ${formatPercent(worst.failedBuilds / worst.builds)} of builds ` +
        `(${worst.failedBuilds} / ${worst.builds}) on ${formatScope(worst)} ` +
        `(threshold: ${formatPercent(MIN_FAIL_RATE)})`
    );
  }
  if (isHighImpactPullRequests(pullRequests)) {
    reasons.push(
      `the suite failed in ${pullRequests} pull requests (threshold: ${MIN_PULL_REQUESTS})`
    );
  }
  return reasons;
};

export const isHighImpact = (suite: Pick<FlakySuite, 'tests'>): boolean =>
  highImpactReasons(suite).length > 0;

/**
 * Why the label is added, with the numbers that got the suite it, for the comment of the refresh
 * that adds it. Undefined for a suite that is not high impact.
 */
export const highImpactNote = (
  suite: Pick<FlakySuite, 'tests'>,
  { window }: Pick<FlakyTestReport, 'window'>
): string | undefined => {
  const reasons = highImpactReasons(suite);
  return reasons.length > 0
    ? `Adding the \`${HIGH_IMPACT_LABEL}\` label because, in the past ${window.lookbackDays} ` +
        `days, ${reasons.join(' and ')}.`
    : undefined;
};
