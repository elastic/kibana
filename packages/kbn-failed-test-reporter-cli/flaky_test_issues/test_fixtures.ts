/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  FlakyTestEntry,
  FlakyTestFileStats,
  FlakyTestPipelineStats,
  FlakyTestReport,
} from '@kbn/scout-reporting';
import type { GithubIssue } from '../failed_tests_reporter/github_api';
import { updateIssueMetadata } from '../failed_tests_reporter/issue_metadata';

export const GENERATED_AT = new Date('2026-09-09T09:04:41.000Z');

export const SUITE_PATH =
  'x-pack/solutions/observability/plugins/synthetics/test/scout/ui/tests/default_status_alert.spec.ts';

/** `count` distinct Buildkite build ids: `<prefix>-1`, `<prefix>-2`, ... */
export const buildIds = (prefix: string, count: number): string[] =>
  Array.from({ length: count }, (_, index) => `${prefix}-${index + 1}`);

export const flakyTest = (overrides: Partial<FlakyTestEntry> = {}): FlakyTestEntry => ({
  testId: 'playwright:default_status_alert:creates default alert',
  framework: 'playwright',
  title: 'creates default alert, triggers on down status, and recovers',
  filePath: SUITE_PATH,
  configPath:
    'x-pack/solutions/observability/plugins/synthetics/test/scout/ui/playwright.config.ts',
  configCategory: 'ui-test',
  owners: ['elastic/obs-signals-logs-team'],
  areas: [],
  runs: 509,
  fails: 49,
  passes: 460,
  retryFlakes: 12,
  builds: 509,
  failedBuilds: 49,
  buildFailRate: 49 / 509,
  failedBranches: 1,
  flakiestBranch: { branch: 'main', builds: 509, failedBuilds: 49, buildFailRate: 49 / 509 },
  byBranch: [
    {
      branch: 'main',
      builds: 509,
      failedBuilds: 49,
      buildFailRate: 49 / 509,
      lastFailedAt: new Date('2026-09-09T06:12:00.000Z'),
      lastFailedBuildUrl: 'https://buildkite.com/elastic/kibana-on-merge/builds/12345',
      lastFailedJobId: '0199-abcd',
      latestRun: {
        status: 'passed',
        timestamp: new Date('2026-09-09T06:04:41.000Z'),
        buildUrl: 'https://buildkite.com/elastic/kibana-on-merge/builds/12346',
      },
      failedDaysAgo: [0, 1, 3, 4, 6],
      ranDaysAgo: [0, 1, 2, 3, 4, 5, 6],
    },
  ],
  byTarget: [
    {
      mode: 'stateful-classic',
      type: 'local',
      builds: 509,
      failedBuilds: 49,
      buildFailRate: 49 / 509,
      lastFailedAt: new Date('2026-09-09T06:12:00.000Z'),
      lastFailedBuildUrl: 'https://buildkite.com/elastic/kibana-on-merge/builds/12345',
      lastFailedJobId: '0199-abcd',
    },
    {
      mode: 'serverless-observability_complete',
      type: 'local',
      builds: 426,
      failedBuilds: 0,
      buildFailRate: 0,
    },
  ],
  firstFailedAt: new Date('2026-09-02T10:00:00.000Z'),
  lastFailedAt: new Date('2026-09-09T06:12:00.000Z'),
  latestRun: {
    branch: 'main',
    status: 'passed',
    timestamp: new Date('2026-09-09T06:04:41.000Z'),
    buildUrl: 'https://buildkite.com/elastic/kibana-on-merge/builds/12346',
  },
  sampleFailures: [
    {
      message: 'Error: Timed out 30000ms waiting for expect(locator).toBeVisible()',
      buildUrl: 'https://buildkite.com/elastic/kibana-on-merge/builds/12345',
      jobId: '0199-abcd',
      stepLabel: 'Scout Lane #3 - stateful-classic / default',
      timestamp: new Date('2026-09-09T06:12:00.000Z'),
    },
  ],
  errors: [
    {
      key: 'Error: Timed out Nms waiting for expect(locator).toBeVisible()',
      message: 'Error: Timed out 30000ms waiting for expect(locator).toBeVisible()',
      buildsCount: 49,
      byPipeline: [
        { pipeline: 'kibana-on-merge', buildsCount: 40, buildIds: buildIds('merge', 40) },
        { pipeline: 'kibana-pull-request', buildsCount: 9, buildIds: buildIds('pr', 9) },
      ],
      branches: ['main', 'someone:fix-it'],
      targets: ['stateful-classic'],
      firstFailedAt: new Date('2026-09-02T10:00:00.000Z'),
      lastFailedAt: new Date('2026-09-09T06:12:00.000Z'),
      lastFailedBuildUrl: 'https://buildkite.com/elastic/kibana-on-merge/builds/12345',
      lastFailedJobId: '0199-abcd',
    },
  ],
  suiteTitle: 'Default status alert',
  ...overrides,
});

export const pipelineStats = (
  overrides: Partial<FlakyTestPipelineStats> = {}
): FlakyTestPipelineStats => ({
  pipeline: 'kibana-on-merge',
  builds: 509,
  failedBuilds: 49,
  buildFailRate: 49 / 509,
  failedBranches: 1,
  failedBranchNames: ['main'],
  lastFailedAt: new Date('2026-09-09T06:12:00.000Z'),
  lastFailedBuildUrl: 'https://buildkite.com/elastic/kibana-on-merge/builds/12345',
  lastFailedJobId: '0199-abcd',
  lastFailedStepLabel: 'Scout Lane #3 - stateful-classic / default',
  ...overrides,
});

export const flakyReport = (
  flaky: FlakyTestEntry[],
  files: FlakyTestFileStats[] = []
): FlakyTestReport => ({
  schemaVersion: 2,
  generatedAt: GENERATED_AT,
  window: {
    lookbackDays: 7,
    from: new Date('2026-09-02T09:04:41.000Z'),
    to: GENERATED_AT,
  },
  scope: {
    pipelines: ['kibana-on-merge'],
    branches: [],
    frameworks: ['jest', 'ftr', 'cypress', 'playwright'],
    classifications: ['flaky'],
  },
  thresholds: {
    minBuilds: 10,
    minFailedBuilds: 2,
    minFailRate: 0.03,
    recentBuilds: 15,
    minRecentFailedBuilds: 3,
    maxTests: 200,
  },
  summary: {
    totalFlaky: flaky.length,
    totalConsistentlyFailing: 0,
    flakyByFramework: { playwright: flaky.length },
    flakyByBranch: { main: flaky.length },
  },
  flaky,
  consistentlyFailing: [],
  files,
});

export const githubIssue = (overrides: Partial<GithubIssue> & { number: number }): GithubIssue => ({
  id: 1000 + overrides.number,
  html_url: `https://github.com/elastic/kibana/issues/${overrides.number}`,
  node_id: `node-${overrides.number}`,
  title: `Issue #${overrides.number}`,
  labels: [],
  body: '',
  state: 'open',
  ...overrides,
});

/** A suite issue about every suite of a file: `flaky-test-suite` metadata without a suite title. */
export const fileWideIssue = (
  number: number,
  overrides: Partial<GithubIssue> & { filePath?: string; framework?: string } = {}
): GithubIssue => {
  const { filePath = SUITE_PATH, framework = 'playwright', ...issue } = overrides;
  return githubIssue({
    number,
    title: `Flaky Scout suite: ${filePath}`,
    body: updateIssueMetadata(
      'Filed for the whole file',
      { 'suite.filePath': filePath, 'suite.framework': framework },
      'flaky-test-suite'
    ),
    ...issue,
  });
};
