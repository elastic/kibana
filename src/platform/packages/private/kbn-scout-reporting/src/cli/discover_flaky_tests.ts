/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import path from 'node:path';
import type { Command, FlagsReader } from '@kbn/dev-cli-runner';
import { createFlagError } from '@kbn/dev-cli-errors';
import { timeoutSignal } from '@kbn/std';
import { REPO_ROOT } from '@kbn/repo-info';
import type { ToolingLog } from '@kbn/tooling-log';
import {
  SCOUT_FLAKY_TESTS_PATH,
  SCOUT_REPORTER_ES_API_KEY,
  SCOUT_REPORTER_ES_URL,
  SCOUT_REPORTER_ES_VERIFY_CERTS,
} from '@kbn/scout-info';
import { getValidatedESClient } from '../helpers/elasticsearch';
import {
  DEFAULT_FLAKY_TEST_REPORT_OPTIONS,
  FLAKY_TEST_CLASSIFICATIONS,
  ScoutFlakyTests,
  TEST_FRAMEWORKS,
  type FlakyTestClassification,
  type TestFramework,
} from '../reporting/flaky_tests';
import { previewPullRequests } from '../reporting/flaky_tests/pull_request_preview';
import { DEFAULT_TERMINAL_WIDTH, displaySummary, terminalWidth } from './flaky_tests_summary';

// The per-framework aggregations scan hundreds of millions of documents; the client default of
// 60s is not enough for them.
const ES_REQUEST_TIMEOUT_MS = 300_000;

const defaults = DEFAULT_FLAKY_TEST_REPORT_OPTIONS;

// Flag defaults, shared by the help text and the flag definitions
const DEFAULT_LOOKBACK_DAYS = defaults.lookbackDays;
const DEFAULT_PIPELINES = defaults.pipelines.join(',');
const ALL_FRAMEWORKS = TEST_FRAMEWORKS.join(',');
const ALL_CLASSIFICATIONS = FLAKY_TEST_CLASSIFICATIONS.join(',');
const DEFAULT_MIN_BUILDS = defaults.thresholds.minBuilds;
const DEFAULT_MIN_FAILED_BUILDS = defaults.thresholds.minFailedBuilds;
const DEFAULT_MIN_FAIL_RATE = defaults.thresholds.minFailRate;
const DEFAULT_RECENT_BUILDS = defaults.thresholds.recentBuilds ?? 0;
const DEFAULT_MIN_RECENT_FAILED_BUILDS = defaults.thresholds.minRecentFailedBuilds ?? 0;
const DEFAULT_MAX_TESTS = defaults.thresholds.maxTests;
const DEFAULT_SAMPLES_PER_TEST = defaults.samplesPerTest;
// Only affects the printed summary; the JSON report is bounded by --maxTests
const DEFAULT_SUMMARY_LIMIT = 10;

/** Reads a flag that may be repeated or comma-separated into a de-duplicated list. */
const readList = (flagsReader: FlagsReader, key: string): string[] => [
  ...new Set(
    (flagsReader.arrayOfStrings(key) ?? [])
      .flatMap((value) => value.split(','))
      .map((value) => value.trim())
      .filter(Boolean)
  ),
];

/** Reads a list flag whose values must all belong to `allowed`. */
const readEnumList = <T extends string>(
  flagsReader: FlagsReader,
  key: string,
  allowed: readonly T[]
): T[] => {
  const isAllowed = (value: string): value is T => (allowed as readonly string[]).includes(value);
  const values = readList(flagsReader, key);
  const invalid = values.filter((value) => !isAllowed(value));
  if (invalid.length > 0) {
    throw createFlagError(
      `--${key} contains unknown value(s) ${invalid.join(', ')}; expected any of ${allowed.join(
        ', '
      )}`
    );
  }
  return values.filter(isAllowed);
};

const readFrameworks = (flagsReader: FlagsReader): TestFramework[] =>
  readEnumList(flagsReader, 'frameworks', TEST_FRAMEWORKS);

const readClassifications = (flagsReader: FlagsReader): FlakyTestClassification[] =>
  readEnumList(flagsReader, 'classifications', FLAKY_TEST_CLASSIFICATIONS);

/**
 * The pipelines of `pipelines` judged together, from those `--judgedTogether` lists: undefined,
 * every pipeline together, only when the flag is unset. Pipelines the report doesn't read are left
 * out, so a report that overrides --pipelines alone, inheriting the list from the environment,
 * still runs; when none is left, every pipeline is judged on its own, as pooling them could let
 * one environment hide the flakiness of another.
 */
export const judgedTogetherOf = (
  listed: readonly string[] | undefined,
  pipelines: readonly string[],
  log: ToolingLog
): string[] | undefined => {
  if (listed === undefined) {
    return undefined;
  }
  const read = listed.filter((pipeline) => pipelines.includes(pipeline));
  const unread = listed.filter((pipeline) => !pipelines.includes(pipeline));
  if (unread.length > 0) {
    log.info(`--judgedTogether: left out ${unread.join(', ')}, not in --pipelines`);
  }
  return read;
};

export const discoverFlakyTests: Command<void> = {
  name: 'discover-flaky-tests',
  description: `
  Aggregate Scout test events (Jest, FTR, Cypress, Playwright) from Elasticsearch into a
  flaky test report and store it locally under ${SCOUT_FLAKY_TESTS_PATH}. Read-only.

  The build thresholds apply per branch: a test qualifies when one branch clears all of them
  on its own, so a clean branch cannot dilute a flaky one. With --judgedTogether, only those
  pipelines' builds are counted together; every other pipeline, e.g. one running the tests in
  another environment, is judged per branch on its own, so their builds cannot dilute it.

  Examples:
    # Last ${DEFAULT_LOOKBACK_DAYS} days of ${DEFAULT_PIPELINES}, all frameworks
    node scripts/scout discover-flaky-tests

    # Include PR builds and widen the window
    node scripts/scout discover-flaky-tests --pipelines kibana-on-merge,kibana-pull-request --lookbackDays 14

    # Judge the on-merge pipelines together, and the FIPS pipeline on its own
    node scripts/scout discover-flaky-tests --pipelines kibana-on-merge,kibana-security-solution-on-merge,kibana-fips --judgedTogether kibana-on-merge,kibana-security-solution-on-merge

    # Only Jest and FTR, custom output path, summary suppressed
    node scripts/scout discover-flaky-tests --frameworks jest,ftr --outputPath target/flaky.json --quiet

    # Flaky tests only, leaving consistently failing tests out of the report
    node scripts/scout discover-flaky-tests --classifications flaky

    # Show the 25 worst offenders in the summary table
    node scripts/scout discover-flaky-tests --summaryLimit 25
  `,
  flags: {
    string: [
      'esURL',
      'esAPIKey',
      'esMaxRetries',
      'lookbackDays',
      'pipelines',
      'judgedTogether',
      'branches',
      'frameworks',
      'classifications',
      'previewMinFailedPRs',
      'previewRecentHours',
      'minBuilds',
      'minFailedBuilds',
      'minFailRate',
      'recentBuilds',
      'minRecentFailedBuilds',
      'maxTests',
      'samplesPerTest',
      'outputPath',
      'summaryLimit',
      'summaryWidth',
    ],
    boolean: ['verifyTLSCerts'],
    default: {
      esURL: SCOUT_REPORTER_ES_URL,
      esAPIKey: SCOUT_REPORTER_ES_API_KEY,
      esMaxRetries: '1',
      verifyTLSCerts: SCOUT_REPORTER_ES_VERIFY_CERTS,
      lookbackDays: String(DEFAULT_LOOKBACK_DAYS),
      previewMinFailedPRs: '0',
      previewRecentHours: '24',
      pipelines: DEFAULT_PIPELINES,
      classifications: ALL_CLASSIFICATIONS,
      minBuilds: String(DEFAULT_MIN_BUILDS),
      minFailedBuilds: String(DEFAULT_MIN_FAILED_BUILDS),
      minFailRate: String(DEFAULT_MIN_FAIL_RATE),
      recentBuilds: String(DEFAULT_RECENT_BUILDS),
      minRecentFailedBuilds: String(DEFAULT_MIN_RECENT_FAILED_BUILDS),
      maxTests: String(DEFAULT_MAX_TESTS),
      samplesPerTest: String(DEFAULT_SAMPLES_PER_TEST),
      outputPath: SCOUT_FLAKY_TESTS_PATH,
      summaryLimit: String(DEFAULT_SUMMARY_LIMIT),
    },
    help: `
    --esURL              (required)  Elasticsearch URL [env: SCOUT_REPORTER_ES_URL]
    --esAPIKey           (required)  Elasticsearch API Key [env: SCOUT_REPORTER_ES_API_KEY]
    --esMaxRetries       (optional)  How many times should Elasticsearch API requests be retried [default: 1]
    --verifyTLSCerts     (optional)  Verify TLS certificates [env: SCOUT_REPORTER_ES_VERIFY_CERTS]
    --lookbackDays       (optional)  How many days to look back when aggregating [default: ${DEFAULT_LOOKBACK_DAYS}]
    --pipelines          (optional)  Comma-separated Buildkite pipeline slugs [default: ${DEFAULT_PIPELINES}]
    --judgedTogether     (optional)  Comma-separated pipelines whose builds are counted together per branch; the others of --pipelines are each judged on their own, and those not in --pipelines are ignored [default: all together]
    --branches           (optional)  Comma-separated branches; no filter when omitted
    --frameworks         (optional)  Comma-separated subset of ${ALL_FRAMEWORKS} [default: all]
    --classifications    (optional)  Comma-separated subset of ${ALL_CLASSIFICATIONS} [default: all]
    --previewMinFailedPRs (optional) Preview suites failing in this many distinct PRs without filing issues. 0 disables [default: 0]
    --previewRecentHours (optional) Require a qualifying PR failure within this many hours. 0 disables the recency check [default: 24]
    --minBuilds          (optional)  Builds a branch must have run the test in to qualify it [default: ${DEFAULT_MIN_BUILDS}]
    --minFailedBuilds    (optional)  Builds a branch must have failed the test in to qualify it [default: ${DEFAULT_MIN_FAILED_BUILDS}]
    --minFailRate        (optional)  Fraction (0-1) of its builds a branch must have failed the test in to qualify it; 0 disables [default: ${DEFAULT_MIN_FAIL_RATE}, i.e. 3%]
    --recentBuilds       (optional)  Newest builds of a branch that qualify the test on their own, whatever its rate; 0 disables [default: ${DEFAULT_RECENT_BUILDS}]
    --minRecentFailedBuilds (optional)  Builds of --recentBuilds the test must have failed in [default: ${DEFAULT_MIN_RECENT_FAILED_BUILDS}]
    --maxTests           (optional)  Maximum tests per list in the report [default: ${DEFAULT_MAX_TESTS}]
    --samplesPerTest     (optional)  Recent failure messages per test [default: ${DEFAULT_SAMPLES_PER_TEST}]
    --outputPath         (optional)  Where to write the flaky test report [default: ${SCOUT_FLAKY_TESTS_PATH}]
    --summaryLimit       (optional)  Tests shown in the summary table; 0 hides it [default: ${DEFAULT_SUMMARY_LIMIT}]
    --summaryWidth       (optional)  Columns the summary table may use [default: terminal width, or ${DEFAULT_TERMINAL_WIDTH} when not a terminal]
    `,
  },
  run: async ({ flagsReader, log }) => {
    const startedAt = performance.now();
    const esURL = flagsReader.requiredString('esURL');
    const esAPIKey = flagsReader.requiredString('esAPIKey');
    const outputPath = path.resolve(REPO_ROOT, flagsReader.requiredString('outputPath'));
    const frameworks = readFrameworks(flagsReader);
    const classifications = readClassifications(flagsReader);
    if (classifications.length === 0) {
      throw createFlagError(
        `--classifications must include at least one of ${ALL_CLASSIFICATIONS}`
      );
    }
    const lookbackDays = flagsReader.requiredNumber('lookbackDays');
    if (!Number.isInteger(lookbackDays) || lookbackDays < 1) {
      throw createFlagError('--lookbackDays must be a positive integer');
    }
    const minimum = flagsReader.requiredNumber('previewMinFailedPRs');
    const recentHours = flagsReader.requiredNumber('previewRecentHours');
    if (![minimum, recentHours].every((value) => Number.isSafeInteger(value) && value >= 0)) {
      throw createFlagError(
        '--previewMinFailedPRs and --previewRecentHours must be non-negative integers'
      );
    }
    const minFailRate = flagsReader.requiredNumber('minFailRate');
    if (!(minFailRate >= 0 && minFailRate <= 1)) {
      throw createFlagError('--minFailRate must be a number between 0 and 1');
    }
    const recentBuilds = flagsReader.requiredNumber('recentBuilds');
    const minRecentFailedBuilds = flagsReader.requiredNumber('minRecentFailedBuilds');
    if (
      ![recentBuilds, minRecentFailedBuilds].every((value) => Number.isInteger(value) && value >= 0)
    ) {
      throw createFlagError(
        '--recentBuilds and --minRecentFailedBuilds must be non-negative integers'
      );
    }
    const summaryLimit = flagsReader.requiredNumber('summaryLimit');
    if (!Number.isInteger(summaryLimit) || summaryLimit < 0) {
      throw createFlagError('--summaryLimit must be a non-negative integer');
    }
    const summaryWidth = flagsReader.number('summaryWidth') ?? terminalWidth();
    if (!Number.isInteger(summaryWidth) || summaryWidth < 1) {
      throw createFlagError('--summaryWidth must be a positive integer');
    }
    const pipelines = readList(flagsReader, 'pipelines');
    const judgedTogether = judgedTogetherOf(
      flagsReader.arrayOfStrings('judgedTogether') === undefined
        ? undefined
        : readList(flagsReader, 'judgedTogether'),
      pipelines,
      log
    );

    log.info(`Connecting to Elasticsearch at ${esURL}`);
    const es = await getValidatedESClient(
      {
        node: esURL,
        auth: { apiKey: esAPIKey },
        tls: { rejectUnauthorized: flagsReader.boolean('verifyTLSCerts') },
        requestTimeout: ES_REQUEST_TIMEOUT_MS,
        maxRetries: flagsReader.requiredNumber('esMaxRetries'),
      },
      { log, cli: true }
    );

    const flakyTests = await ScoutFlakyTests.fromElasticsearch(
      es,
      {
        lookbackDays,
        pipelines,
        judgedTogether,
        branches: readList(flagsReader, 'branches'),
        frameworks: frameworks.length > 0 ? frameworks : defaults.frameworks,
        classifications,
        thresholds: {
          minBuilds: flagsReader.requiredNumber('minBuilds'),
          minFailedBuilds: flagsReader.requiredNumber('minFailedBuilds'),
          minFailRate,
          recentBuilds,
          minRecentFailedBuilds,
          maxTests: flagsReader.requiredNumber('maxTests'),
        },
        samplesPerTest: flagsReader.requiredNumber('samplesPerTest'),
      },
      log
    );

    const { data: report } = flakyTests;
    if (minimum > 0) {
      const signal = timeoutSignal(5 * 60 * 1000);
      try {
        report.pullRequestPreview = await previewPullRequests(
          es,
          report,
          minimum,
          recentHours,
          signal
        );
        log.info(
          `Dry run: ${report.pullRequestPreview.suites.length} suites failed in at least ${minimum} distinct PRs`
        );
      } catch (error) {
        // A missing mapping during rollout or a failed preview must not suppress regular reporting.
        log.warning(`PR preview unavailable: ${error.message}`);
      } finally {
        signal.dispose();
      }
    }

    log.info(
      `Writing ${report.summary.totalFlaky} flaky and ${report.summary.totalConsistentlyFailing}` +
        ` consistently failing tests to ${outputPath}`
    );
    flakyTests.writeToFile(outputPath);

    // `--quiet` is one of the runner's built-in log level flags; honour it for the summary too
    if (!flagsReader.boolean('quiet')) {
      displaySummary(report, summaryLimit, log, summaryWidth);
    }

    log.success(`Finished in ${((performance.now() - startedAt) / 1000).toFixed(2)}s`);
  },
};
