/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FlakyTestReport } from '@kbn/scout-reporting';
import { formatPercent, isPullRequestRef } from './markdown';
import type { FlakySuite } from './suites';

/** Sets the suites that fail the most builds apart from the other `failed-test` issues. */
export const HIGH_IMPACT_LABEL = 'impact:high';

/** Failed builds of one test on one branch that make its suite high impact, whatever the rate. */
const MIN_FAILED_BUILDS = 40;
/** The share of builds that does too, on a branch with enough builds for it to mean something. */
const MIN_FAIL_RATE = 0.2;
const MIN_BUILDS_FOR_FAIL_RATE = 50;

/**
 * A test of the suite failed `MIN_FAILED_BUILDS` builds of a branch in the report window, or
 * `MIN_FAIL_RATE` of at least `MIN_BUILDS_FOR_FAIL_RATE`; pull requests are left out. On a busy
 * branch a low rate is still many failed builds: 9% of a week of `main` is about 40.
 */
export const isHighImpact = ({ tests }: Pick<FlakySuite, 'tests'>): boolean =>
  tests.some(({ byBranch }) =>
    byBranch.some(
      ({ branch, builds, failedBuilds }) =>
        !isPullRequestRef(branch) &&
        (failedBuilds >= MIN_FAILED_BUILDS ||
          (builds >= MIN_BUILDS_FOR_FAIL_RATE && failedBuilds / builds >= MIN_FAIL_RATE))
    )
  );

/** Why the label was added, for the comment of the refresh that adds it. */
export const highImpactNote = ({ window }: Pick<FlakyTestReport, 'window'>): string =>
  `Labelled \`${HIGH_IMPACT_LABEL}\`: on one branch, a test failed ${MIN_FAILED_BUILDS} or more ` +
  `builds, or ${formatPercent(MIN_FAIL_RATE)} or more of at least ${MIN_BUILDS_FOR_FAIL_RATE}, ` +
  `in the past ${window.lookbackDays} days.`;
