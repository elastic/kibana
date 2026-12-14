/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Environment variables that drive test selection and pipeline behaviour.
 *
 * Hard requirements (always injected by Buildkite):
 *   BUILDKITE_BRANCH            — current branch
 *   BUILDKITE_PIPELINE_SLUG     — current pipeline slug
 *
 * Conditionally required (only when a step of that type will actually be emitted —
 * i.e. the type is in LIMIT_CONFIG_TYPE *and* ci-stats produces a non-empty group):
 *   JEST_UNIT_SCRIPT            — shell command that runs a single jest unit job
 *   JEST_INTEGRATION_SCRIPT     — shell command that runs a single jest integration job
 *   FTR_CONFIGS_SCRIPT          — shell command that runs a single ftr job
 *
 * Have sensible defaults (set in `.buildkite/scripts/common/env.sh`,
 * fall back to the same values in `env_config.ts`):
 *   TEST_GROUP_TYPE_UNIT        — ci-stats type name for jest unit groups
 *   TEST_GROUP_TYPE_INTEGRATION — ci-stats type name for jest integration groups
 *   TEST_GROUP_TYPE_FUNCTIONAL  — ci-stats type name for ftr groups
 *
 * Optional feature flags / filters (absent means "not set" / disabled):
 *   LIMIT_CONFIG_TYPE            — comma-separated subset of: unit, integration, functional
 *   LIMIT_SOLUTIONS              — comma-separated subset of: observability, search, security, vectordb
 *   FTR_CONFIG_PATTERNS          — glob patterns to restrict which FTR configs run
 *   STATEFUL_TESTS_ONLY          — skip FTR configs from the serverless manifests
 *   FUNCTIONAL_MINIMUM_ISOLATION_MIN — minimum expected isolation time for FTR groups
 *   FTR_CONFIGS_DEPS             — comma-separated Buildkite step keys this step depends on
 *   JEST_CONFIGS_DEPS            — comma-separated Buildkite step keys this step depends on
 *   FTR_EXTRA_ARGS               — extra CLI args forwarded to FTR jobs via env
 *   GITHUB_PR_NUMBER             — PR number; activates PR-specific ci-stats source
 *   GITHUB_PR_MERGE_BASE         — PR selective-testing and ci-stats base
 *   BUILDKITE_MERGE_QUEUE_BASE_COMMIT — commit the merge group is built on (for single-PR
 *                                       squash groups, the parent of HEAD); selective-testing base
 *   MERGE_QUEUE_MERGE_BASE       — merge base with main, below earlier queued PRs; ci-stats only
 *   GITHUB_PR_LABELS             — comma-separated PR labels; ci:prevent-selective-testing
 *                                  disables selective testing
 */

/**
 * Per-type wall-time limits (minutes). `JEST_UNIT_DEFAULT`, `JEST_INTEGRATION_DEFAULT`,
 * and `FUNCTIONAL_DEFAULT` are the upper bound for a single parallel job and are
 * overridable via env vars. `TOO_LONG` triggers a warning annotation when exceeded.
 */
export const MAX_MINUTES = {
  JEST_UNIT_DEFAULT: 30, // env: JEST_UNIT_MAX_MINUTES
  VITEST_UNIT_DEFAULT: 30, // env: VITEST_UNIT_MAX_MINUTES
  JEST_INTEGRATION_DEFAULT: 30, // env: JEST_INTEGRATION_MAX_MINUTES
  FUNCTIONAL_DEFAULT: 30, // env: FUNCTIONAL_MAX_MINUTES
  TOO_LONG: 27,
} as const;

/**
 * Retry counts. `TEST_DEFAULT` is the default number of test-failure retries,
 * overridable per type via env vars. `INFRA` is the fixed limit for
 * infrastructure-signal retries (-1 exit status).
 */
export const RETRIES = {
  JEST: 1, // env: JEST_CONFIGS_RETRY_COUNT
  FTR: 1, // env: FTR_CONFIGS_RETRY_COUNT
  INFRA: 3,
} as const;

/**
 * Agent queue for each type of Jest job, and how many Jest config processes one job runs at once
 * (`JEST_MAX_PARALLEL`). ci-stats sizes the groups for the same number of processes.
 */
export const JEST_AGENTS = {
  UNIT: { queue: 'n2-8-spot', maxParallel: 6 },
  INTEGRATION: { queue: 'n2-4-spot', maxParallel: 1 },
} as const;

export const VITEST_AGENTS = {
  UNIT: { queue: 'n2-8-spot', maxParallel: 6 },
} as const;

/**
 * ci-stats duration estimation parameters spread into each test-type group.
 * Controls how configs are binned into parallel jobs.
 */
export const CI_STATS_DEFAULTS = {
  JEST_UNIT: {
    defaultMin: 4,
    overheadMin: 0.2,
    warmupMin: 4,
    concurrency: JEST_AGENTS.UNIT.maxParallel,
  },
  VITEST_UNIT: {
    defaultMin: 2,
    overheadMin: 0.1,
    warmupMin: 2,
    concurrency: VITEST_AGENTS.UNIT.maxParallel,
  },
  JEST_INTEGRATION: {
    defaultMin: 15,
    overheadMin: 0.2,
    warmupMin: 5,
    concurrency: JEST_AGENTS.INTEGRATION.maxParallel,
  },
  FUNCTIONAL: {
    defaultMin: 60,
    overheadMin: 0,
    warmupMin: 3,
  },
} as const;

/** Percentile used when ci-stats estimates per-config durations. */
export const DURATION_PERCENTILE = 75;

/** Timeout applied to every test step regardless of type. */
export const TEST_STEP_TIMEOUT_MINUTES = 50;

/**
 * Agent disk sizes (GiB) per step type. `undefined` uses `DEFAULT_AGENT_IMAGE_CONFIG.diskSizeGb`;
 * set a number to override it.
 */
export const AGENT_DISK_GIB: Readonly<
  Record<'JEST_UNIT' | 'VITEST_UNIT' | 'JEST_INTEGRATION' | 'FTR', number | undefined>
> = {
  JEST_UNIT: undefined,
  VITEST_UNIT: undefined,
  JEST_INTEGRATION: undefined,
  FTR: undefined,
};

/** Well-known Buildkite pipeline slugs referenced in source prioritization. */
export const PIPELINES = {
  ON_MERGE: 'kibana-on-merge',
  MERGE_QUEUE: 'kibana-merge-queue',
  PULL_REQUEST: 'kibana-pull-request',
  ES_SERVERLESS_VERIFY: 'kibana-elasticsearch-serverless-verify-and-promote',
} as const;

/** Buildkite step/group keys of the picker and the test steps it uploads. */
export const STEP_KEYS = {
  PICK_TEST_GROUP_RUN_ORDER: 'pick_test_group_run_order',
  JEST_UNIT: 'jest',
  VITEST_UNIT: 'vitest',
  JEST_INTEGRATION: 'jest-integration',
  FTR_GROUP: 'ftr-configs',
  FTR_CONFIG_PREFIX: 'ftr_configs_',
} as const;

/** PR label that prevents selective testing. */
export const PREVENT_SELECTIVE_TESTS_LABEL = 'ci:prevent-selective-testing';
