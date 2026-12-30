/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { z, lazySchema } from '@kbn/zod/v4';

/**
 * Bump whenever a change to the schemas below would break a consumer reading a previously
 * written report.
 */
export const FLAKY_TEST_REPORT_SCHEMA_VERSION = 2;

export const TEST_FRAMEWORKS = ['jest', 'ftr', 'cypress', 'playwright'] as const;
export const TestFrameworkSchema = z.enum(TEST_FRAMEWORKS);
export type TestFramework = z.infer<typeof TestFrameworkSchema>;

/**
 * `flaky`: failed in some builds and passed in others. `consistently-failing`: never had a
 * clean pass in the window.
 */
export const FLAKY_TEST_CLASSIFICATIONS = ['flaky', 'consistently-failing'] as const;
export const FlakyTestClassificationSchema = z.enum(FLAKY_TEST_CLASSIFICATIONS);
export type FlakyTestClassification = z.infer<typeof FlakyTestClassificationSchema>;

export const FlakyTestSampleFailureSchema = z.object({
  message: z.string(),
  buildUrl: z.optional(z.string()),
  /** Buildkite job the failure happened in; `<buildUrl>#<jobId>` opens its log. */
  jobId: z.optional(z.string()),
  /** Label of the Buildkite step, e.g. `FTR Configs #21` or `Scout Lane #3 - stateful-classic / default`. */
  stepLabel: z.optional(z.string()),
  timestamp: z.coerce.date(),
});
export type FlakyTestSampleFailure = z.infer<typeof FlakyTestSampleFailureSchema>;

/** Builds with one error on one pipeline. */
export const FlakyTestErrorPipelineSchema = lazySchema(() =>
  z.object({
    pipeline: z.string(),
    buildsCount: z.int(),
    /** Buildkite build ids, sorted; lets a consumer count builds across several tests. */
    buildIds: z.array(z.string()),
    /**
     * The newest failure with the error on this pipeline, its build and Buildkite job: lets a
     * consumer link a build of a pipeline it trusts rather than the newest of any. Absent in
     * reports written before the fields existed.
     */
    lastFailedAt: z.optional(z.coerce.date()),
    lastFailedBuildUrl: z.optional(z.string()),
    lastFailedJobId: z.optional(z.string()),
  })
);

/**
 * One distinct error of a test over the window, across every pipeline and branch, not just the
 * report scope. Errors are told apart by the first three lines of their message with ids, URLs
 * and numbers normalised away, so a diff that differs only in a count is one error.
 */
export const FlakyTestErrorSchema = lazySchema(() =>
  z.object({
    /** The normalised head the failures were grouped on; lets a consumer merge errors across tests. */
    key: z.string(),
    /** The newest failure's message, in full. */
    message: z.string(),
    /** Distinct builds with this error; retries in one build count once. */
    buildsCount: z.int(),
    /** Most builds first. */
    byPipeline: z.array(FlakyTestErrorPipelineSchema),
    /** Distinct branches, sorted; pull request builds record the head ref as `owner:branch`. */
    branches: z.array(z.string()),
    /** Distinct target modes, sorted (`unknown` for frameworks without a Scout target). */
    targets: z.array(z.string()),
    firstFailedAt: z.coerce.date(),
    lastFailedAt: z.coerce.date(),
    /** The newest failure's build and Buildkite job; `<url>#<jobId>` opens the job's log. */
    lastFailedBuildUrl: z.optional(z.string()),
    lastFailedJobId: z.optional(z.string()),
  })
);
export type FlakyTestError = z.infer<typeof FlakyTestErrorSchema>;

/**
 * Most recent run of the test on one branch within the report window, regardless of result.
 * `status` is the framework's own verdict (`passed`, `failed`, `timedOut`, `skipped`, `todo`,
 * ...); Playwright runs that passed on retry report `flaky`.
 */
export const FlakyTestBranchLatestRunSchema = z.object({
  status: z.string(),
  timestamp: z.coerce.date(),
  buildUrl: z.optional(z.string()),
  /** Buildkite job of that run; `<buildUrl>#<jobId>` opens its log. */
  jobId: z.optional(z.string()),
});
export type FlakyTestBranchLatestRun = z.infer<typeof FlakyTestBranchLatestRunSchema>;

/** Most recent run of the test across all branches in scope. */
export const FlakyTestLatestRunSchema = FlakyTestBranchLatestRunSchema.extend({
  branch: z.string(),
});
export type FlakyTestLatestRun = z.infer<typeof FlakyTestLatestRunSchema>;

/**
 * Build counts of one test on one branch, breakages included; the entry-level counts are the sum
 * over branches less the builds of its breakages. A build where the test failed on infrastructure
 * only counts as a build, not as a failed build, here as in the entry-level counts.
 */
export const FlakyTestBranchStatsSchema = lazySchema(() =>
  z.object({
    branch: z.string(),
    /**
     * The pipeline these counts are of, when it is judged on its own (not in `judgedTogether`);
     * absent for the counts over the pipelines judged together. A branch can have one of each.
     */
    pipeline: z.optional(z.string()),
    builds: z.int(),
    failedBuilds: z.int(),
    /** `failedBuilds / builds` on this branch. */
    buildFailRate: z.number(),
    /** Absent when the test never failed on this branch. */
    lastFailedAt: z.optional(z.coerce.date()),
    /** The build of that failure and its Buildkite job; `<url>#<jobId>` opens the job's log. */
    lastFailedBuildUrl: z.optional(z.string()),
    lastFailedJobId: z.optional(z.string()),
    /** Most recent execution, i.e. run that was not skipped; absent when every run was skipped. */
    latestExecutionAt: z.optional(z.coerce.date()),
    latestRun: z.optional(FlakyTestBranchLatestRunSchema),
    /** Every setup (pipeline, config, target) that ran the test on this branch skipped it last. */
    skipped: z.optional(z.boolean()),
    /**
     * Days of the window with a failed execution on this branch, sorted, each as the number of
     * whole days before the window's end: 0 is its last 24 hours. Absent in reports written
     * before the field existed.
     */
    failedDaysAgo: z.optional(z.array(z.int())),
    /** Days of the window with an execution on this branch, counted as `failedDaysAgo`. */
    ranDaysAgo: z.optional(z.array(z.int())),
    /**
     * Days of the window with a build that failed every attempt of the test in a setup, a
     * Buildkite retry of the job included: the failures no retry rescued, counted as
     * `failedDaysAgo`. Absent when unknown: in reports written before the field existed, and for
     * tests that were not checked for breakages.
     */
    unrecoveredDaysAgo: z.optional(z.array(z.int())),
    /**
     * The branch's newest builds, at most `thresholds.recentBuilds`, and those the test failed in
     * without its breakages and infra failures. Absent when the test was not checked on them.
     */
    recentBuilds: z.optional(z.int()),
    recentFailedBuilds: z.optional(z.int()),
  })
);
export type FlakyTestBranchStats = z.infer<typeof FlakyTestBranchStatsSchema>;

/**
 * Build counts of one test on one Scout test target, any branch. Scout (Playwright) and FTR runs
 * record a target; Jest and Cypress runs, and FTR runs whose target can't be resolved, report
 * the mode `unknown`.
 */
export const FlakyTestTargetStatsSchema = lazySchema(() =>
  z.object({
    /** `<arch>-<domain>`, e.g. `stateful-classic` or `serverless-security_complete`. */
    mode: z.string(),
    /** Where the target ran: `local` or `cloud`. */
    type: z.string(),
    /**
     * The pipeline these counts are of, when it is judged on its own (not in `judgedTogether`);
     * absent for the counts over the pipelines judged together.
     */
    pipeline: z.optional(z.string()),
    /** The run scope these counts are of, for a pipeline judged on its own. */
    scope: z.optional(z.string()),
    builds: z.int(),
    failedBuilds: z.int(),
    /** `failedBuilds / builds` on this target. */
    buildFailRate: z.number(),
    /** Absent when the test never failed on this target. */
    lastFailedAt: z.optional(z.coerce.date()),
    /** The build of that failure and its Buildkite job; `<url>#<jobId>` opens the job's log. */
    lastFailedBuildUrl: z.optional(z.string()),
    lastFailedJobId: z.optional(z.string()),
  })
);
export type FlakyTestTargetStats = z.infer<typeof FlakyTestTargetStatsSchema>;

/**
 * The branch that qualified a test: the one with the highest build failure rate among the
 * branches that clear the thresholds on their own, so that a clean branch cannot dilute a
 * flaky one.
 */
export const FlakyTestFlakiestBranchSchema = lazySchema(() =>
  z.object({
    branch: z.string(),
    /** The pipeline it qualified in, when that pipeline is judged on its own. */
    pipeline: z.optional(z.string()),
    builds: z.int(),
    failedBuilds: z.int(),
    /** `failedBuilds / builds` on this branch. */
    buildFailRate: z.number(),
    /** As in `FlakyTestBranchStats`: what a branch below `minFailRate` qualified on. */
    recentBuilds: z.optional(z.int()),
    recentFailedBuilds: z.optional(z.int()),
  })
);
export type FlakyTestFlakiestBranch = z.infer<typeof FlakyTestFlakiestBranchSchema>;

/**
 * One test aggregated over the report window. Counts are per execution (one per test run;
 * Playwright in-run retries collapse into a single execution) and per Buildkite build.
 */
export const FlakyTestEntrySchema = lazySchema(() =>
  z.object({
    testId: z.string(),
    framework: TestFrameworkSchema,
    title: z.string(),
    /** Title of the enclosing suite (describe blocks), when the framework reports one. */
    suiteTitle: z.optional(z.string()),
    filePath: z.string(),
    configPath: z.optional(z.string()),
    /**
     * What the config runs: `ui-test`, `api-test`, `unit-test`, `unit-integration-test` or
     * `unknown`. Absent in reports written before the field existed.
     */
    configCategory: z.optional(z.string()),
    owners: z.array(z.string()),
    areas: z.array(z.string()),
    /** Executions that were not skipped. */
    runs: z.int(),
    /** Executions with at least one failed attempt. */
    fails: z.int(),
    /** Executions that passed on the first attempt. */
    passes: z.int(),
    /** Executions that failed and then passed within the same run (Playwright retries only). */
    retryFlakes: z.int(),
    /**
     * Distinct Buildkite builds the test ran in, less the builds of its breakages: failed builds in
     * a row, too many to be chance, that a flaky test is kept despite.
     */
    builds: z.int(),
    /** Distinct Buildkite builds with at least one failed execution, less those of its breakages. */
    failedBuilds: z.int(),
    /** `failedBuilds / builds`. */
    buildFailRate: z.number(),
    /** Distinct branches with at least one failed execution. */
    failedBranches: z.int(),
    /** Per-branch breakdown of `builds` / `failedBuilds`, most failed builds first. */
    byBranch: z.array(FlakyTestBranchStatsSchema),
    /**
     * Per-target breakdown of `builds` / `failedBuilds`, most failed builds first. Defaults so
     * that reports written before the field existed still parse.
     */
    byTarget: z.array(FlakyTestTargetStatsSchema).default([]),
    firstFailedAt: z.coerce.date(),
    lastFailedAt: z.coerce.date(),
    /**
     * The branch on which the test cleared the thresholds, counted without its breakages; the
     * top-level rate above is diluted by the other branches. Absent in reports written before
     * thresholds applied per branch and for tests that qualify only through their suite's PRs.
     */
    flakiestBranch: z.optional(FlakyTestFlakiestBranchSchema),
    /** Absent only if the test emitted no execution events in the window (should not happen). */
    latestRun: z.optional(FlakyTestLatestRunSchema),
    /** This test's contribution to its suite's PR rule, after exclusions. */
    pullRequestFailures: z.optional(
      z.object({
        /** Errors from attempts in the builds and setups counted toward the PR rule. */
        errors: z.optional(z.array(FlakyTestErrorSchema)),
        headRefs: z.array(z.string().min(1)).min(1),
        /** Subset with a merge base at most 24 hours old at the time of a failure. */
        freshHeadRefs: z.optional(z.array(z.string().min(1))),
        targetBranches: z.array(z.string()),
        lastFailedAt: z.coerce.date(),
        skipped: z.boolean(),
      })
    ),
    sampleFailures: z.array(FlakyTestSampleFailureSchema),
    /**
     * The test's distinct errors over the window, most failures first. Defaults so that reports
     * written before the field existed still parse.
     */
    errors: z.array(FlakyTestErrorSchema).default([]),
  })
);
export type FlakyTestEntry = z.infer<typeof FlakyTestEntrySchema>;

/** Build counts on one Buildkite pipeline, any branch, for the tests of one file. */
export const FlakyTestPipelineStatsSchema = lazySchema(() =>
  z.object({
    pipeline: z.string(),
    builds: z.int(),
    failedBuilds: z.int(),
    /** `failedBuilds / builds` on this pipeline. */
    buildFailRate: z.number(),
    /** Distinct branches with at least one failed execution. */
    failedBranches: z.int(),
    /**
     * Names of those branches, sorted; pull request builds record the head ref as `owner:branch`.
     * Absent in reports written before the field existed.
     */
    failedBranchNames: z.optional(z.array(z.string())),
    lastFailedAt: z.optional(z.coerce.date()),
    /** The most recent build with a failure. */
    lastFailedBuildUrl: z.optional(z.string()),
    /** Buildkite job of that failure; `<lastFailedBuildUrl>#<lastFailedJobId>` opens its log. */
    lastFailedJobId: z.optional(z.string()),
    /** Label of the Buildkite step that failure ran in. */
    lastFailedStepLabel: z.optional(z.string()),
    /**
     * Days of the window with a failed build, as `FlakyTestBranchStats.failedDaysAgo`. Absent in
     * reports written before the field existed.
     */
    failedDaysAgo: z.optional(z.array(z.int())),
    /** Days of the window with a build, counted as `failedDaysAgo`. */
    ranDaysAgo: z.optional(z.array(z.int())),
    /** Days of the window with a build no retry rescued, as `FlakyTestBranchStats.unrecoveredDaysAgo`. */
    unrecoveredDaysAgo: z.optional(z.array(z.int())),
  })
);
export type FlakyTestPipelineStats = z.infer<typeof FlakyTestPipelineStatsSchema>;

/**
 * The tests of one file that made it into the report, with their failures broken down by
 * pipeline across every pipeline and branch in the window, not just the report scope. A build
 * counts once however many of the file's tests failed in it.
 */
export const FlakyTestFileStatsSchema = z.object({
  filePath: z.string(),
  framework: TestFrameworkSchema,
  testIds: z.array(z.string()),
  /** Most failed builds first. */
  byPipeline: z.array(FlakyTestPipelineStatsSchema),
});
export type FlakyTestFileStats = z.infer<typeof FlakyTestFileStatsSchema>;

/**
 * A test qualifies when a single branch clears all three build thresholds on its own: a test
 * flaky on `9.5` but clean on `main` is judged on its `9.5` numbers, not on the diluted total.
 * A branch with `minBuilds` also qualifies it on its newest builds alone (`recentBuilds`).
 */
export const FlakyTestReportThresholdsSchema = lazySchema(() =>
  z.object({
    /** Branches on which the test was seen in fewer builds than this cannot qualify it. */
    minBuilds: z.int().min(1),
    /** Branches on which the test failed in fewer builds than this cannot qualify it. */
    minFailedBuilds: z.int().min(1),
    /**
     * Branches on which `failedBuilds / builds` is below this fraction cannot qualify the test
     * (`0.03` for 3%); `0` keeps every test that clears the build counts. The schema default is
     * `0` only so that reports written before the field existed, without a rate gate, still parse.
     */
    minFailRate: z.number().min(0).max(1).default(0),
    /**
     * A branch also qualifies the test when it failed in at least `minRecentFailedBuilds` of its
     * newest `recentBuilds` builds, whatever its rate. Off when either is `0` or absent.
     */
    recentBuilds: z.optional(z.int().min(0)),
    minRecentFailedBuilds: z.optional(z.int().min(0)),
    /** Distinct PRs that qualify a suite independently of the branch rules. Off if absent or zero. */
    minFailedPRs: z.optional(z.int().nonnegative()),
    /** Limit PR evidence to the last N days of the report window. */
    prLookbackDays: z.optional(z.int().positive()),
    prRecentHours: z.optional(z.int().nonnegative()),
    /** Maximum number of tests kept per list. */
    maxTests: z.int().min(1),
  })
);
export type FlakyTestReportThresholds = z.infer<typeof FlakyTestReportThresholdsSchema>;

export interface FlakyTestReportOptions {
  lookbackDays: number;
  pipelines: string[];
  /**
   * Pipelines of `pipelines` whose builds are judged together, per branch, as they run the same
   * tests in the same environment. Every other pipeline is judged per branch on its own, such as
   * those running the tests in another environment (FIPS mode, Elastic Cloud), so that the others'
   * builds can't dilute them. Unset, every pipeline is judged together.
   */
  judgedTogether?: string[];
  branches: string[];
  frameworks: TestFramework[];
  /** Which lists to compute; tests of an omitted classification are dropped before decoration. */
  classifications: FlakyTestClassification[];
  thresholds: FlakyTestReportThresholds;
  samplesPerTest: number;
  /** Upper bound of the window; defaults to the current time. */
  now?: Date;
}

export const DEFAULT_FLAKY_TEST_REPORT_OPTIONS: Omit<FlakyTestReportOptions, 'now'> = {
  lookbackDays: 7,
  pipelines: ['kibana-on-merge'],
  branches: [],
  frameworks: [...TEST_FRAMEWORKS],
  classifications: [...FLAKY_TEST_CLASSIFICATIONS],
  thresholds: {
    minBuilds: 10,
    minFailedBuilds: 2,
    minFailRate: 0.03,
    recentBuilds: 15,
    minRecentFailedBuilds: 3,
    maxTests: 200,
  },
  samplesPerTest: 3,
};

export const FlakyTestReportSchema = lazySchema(() =>
  z.object({
    schemaVersion: z.literal(FLAKY_TEST_REPORT_SCHEMA_VERSION),
    generatedAt: z.coerce.date(),
    window: z.object({
      lookbackDays: z.int().min(1),
      from: z.coerce.date(),
      to: z.coerce.date(),
    }),
    scope: z.object({
      pipelines: z.array(z.string()),
      /**
       * Pipelines judged together (`FlakyTestReportOptions.judgedTogether`), the others each on
       * their own; absent when every pipeline is judged together.
       */
      judgedTogether: z.optional(z.array(z.string())),
      /** Empty means no branch filter. */
      branches: z.array(z.string()),
      frameworks: z.array(TestFrameworkSchema),
      /**
       * Lists that were computed; an omitted classification has an empty list and a zero total.
       * Defaults to both so reports written before the field existed still parse.
       */
      classifications: z
        .array(FlakyTestClassificationSchema)
        .default([...FLAKY_TEST_CLASSIFICATIONS]),
    }),
    thresholds: FlakyTestReportThresholdsSchema,
    summary: z.object({
      totalFlaky: z.int(),
      totalConsistentlyFailing: z.int(),
      flakyByFramework: z.partialRecord(TestFrameworkSchema, z.int()),
      /**
       * Flaky tests by the branch they qualified on (`flakiestBranch.branch`, `main in kibana-fips`
       * for a pipeline judged on its own), largest count first. Empty in reports written before
       * thresholds applied per branch and for tests that qualify only through their suite's PRs.
       */
      flakyByBranch: z.record(z.string(), z.int()).default({}),
    }),
    /** Tests that failed in some builds and passed in others, ranked by failed builds. */
    flaky: z.array(FlakyTestEntrySchema),
    /** Tests that never had a clean pass in the window; broken rather than flaky. */
    consistentlyFailing: z.array(FlakyTestEntrySchema),
    /**
     * Per-file, per-pipeline breakdown for the tests of both lists. Defaults so that reports
     * written before the field existed still parse.
     */
    files: z.array(FlakyTestFileStatsSchema).default([]),
  })
);
export type FlakyTestReport = z.infer<typeof FlakyTestReportSchema>;
