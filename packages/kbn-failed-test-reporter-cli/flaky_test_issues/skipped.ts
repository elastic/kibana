/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  describeScope,
  type FlakyTestBranchStats,
  type FlakyTestEntry,
} from '@kbn/scout-reporting';
import { isPullRequestRef } from './markdown';

const failedBranches = (test: FlakyTestEntry): FlakyTestBranchStats[] =>
  test.byBranch.filter(({ branch, failedBuilds }) => failedBuilds > 0 && !isPullRequestRef(branch));

/** Omit the test only when every rule it qualified under has been skipped. */
export const isSkippedTest = (test: FlakyTestEntry): boolean => {
  const { pullRequestFailures } = test;
  if (pullRequestFailures) {
    if (!test.flakiestBranch) return pullRequestFailures.skipped;
    if (!pullRequestFailures.skipped) return false;
  }
  const failed = failedBranches(test);
  return failed.length > 0 && failed.every(({ skipped }) => skipped === true);
};

export const skippedBranches = (test: FlakyTestEntry): string[] =>
  test.pullRequestFailures && !test.flakiestBranch
    ? test.pullRequestFailures.targetBranches.map((branch) => `PRs targeting ${branch}`)
    : failedBranches(test).map(describeScope);
