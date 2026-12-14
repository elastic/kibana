/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { PlaywrightTestConfig } from '@playwright/test';
import { defineConfig, devices } from '@playwright/test';
import {
  scoutFailedTestsReporter,
  scoutFailureSummaryReporter,
  scoutPlaywrightReporter,
  generateTestRunId,
} from '@kbn/scout-reporting';
import { SCOUT_SERVERS_ROOT } from '@kbn/scout-info';
import type { ScoutPlaywrightOptions, ScoutTestOptions } from '../types';
import { VALID_CONFIG_MARKER } from '../types';
import { CLOUD_LOGIN_RETRY_BUDGET_MS } from '../../common/constants';
import { getBrowserEnvWithoutProxy } from '../utils/browser_env';

const DEFAULT_CI_RETRIES = 1;

/**
 * Cloud SAML auth hits a real service and is slower than the local mock. The test body keeps its
 * default 60 s and the Cloud login gets its own retry budget on top, so a login waiting out a rate
 * limit does not use up the time of the test or hook that triggered it.
 */
const CLOUD_TEST_TIMEOUT_MS = 60_000 + CLOUD_LOGIN_RETRY_BUDGET_MS;

/** Kept below the 60 s test body, so a stalled navigation fails as one instead of as a test timeout. */
const CLOUD_NAVIGATION_TIMEOUT_MS = 45_000;

const isBuildkiteStepRetry = (): boolean => {
  const retryCount = Number.parseInt(process.env.BUILDKITE_RETRY_COUNT ?? '', 10);
  return Number.isFinite(retryCount) && retryCount > 0;
};

/**
 * Number of Playwright retries: 1 on a step's first CI attempt, 0 locally and on step retries
 * (which already re-run only the previously failed specs). `SCOUT_TEST_RETRIES` overrides both —
 * e.g. the flaky-test runner sets it to 0.
 */
const resolveRetries = (): number => {
  const override = process.env.SCOUT_TEST_RETRIES;

  if (override === undefined) {
    return process.env.CI && !isBuildkiteStepRetry() ? DEFAULT_CI_RETRIES : 0;
  }

  const parsed = Number.parseInt(override, 10);
  if (Number.isNaN(parsed) || parsed < 0) {
    throw new Error(`SCOUT_TEST_RETRIES must be a non-negative integer, got '${override}'`);
  }

  return parsed;
};

/** CDP port chrome-devtools-mcp attaches to when SCOUT_WEBMCP=true (`--browserUrl=http://127.0.0.1:<port>`). */
export const SCOUT_WEBMCP_DEBUGGING_PORT = 9222;

/** Browser channel for the WebMCP flow: the installed Google Chrome, not Playwright's bundled Chromium. */
export const WEBMCP_BROWSER_CHANNEL = 'chrome';

/** Chromium switches that expose WebMCP and a debugging port for the `webmcp` dev-only flow. */
export const WEBMCP_CHROMIUM_ARGS = [
  '--enable-features=WebMCP',
  `--remote-debugging-port=${SCOUT_WEBMCP_DEBUGGING_PORT}`,
];

export function createPlaywrightConfig(options: ScoutPlaywrightOptions): PlaywrightTestConfig {
  /**
   * Playwright loads the config file multiple times, so we need to generate a unique run id
   * and store it in the environment to be used across all config function calls.
   */
  let runId = process.env.TEST_RUN_ID;
  if (!runId) {
    runId = generateTestRunId();
    process.env.TEST_RUN_ID = runId;
  }

  const scoutDefaultProjects: PlaywrightTestConfig<ScoutTestOptions>['projects'] = [
    {
      name: 'local',
      use: { ...devices['Desktop Chrome'], configName: 'local' },
    },
    {
      name: 'ech',
      timeout: CLOUD_TEST_TIMEOUT_MS,
      testIgnore: [
        // TODO: remove when AI suggestions are supported on ECH or when the new tagging system is in place
        '**/ai_suggestions_*.spec.ts',
        // TODO: remove when we find a way to run "no data" tests without being affected by others
        '**/no_data_*.spec.ts',
      ],
      use: {
        ...devices['Desktop Chrome'],
        configName: 'cloud_ech',
        // Each test gets a fresh browser context, so every navigation is a cold, remote
        // Kibana bootstrap; the 20 s global cap is calibrated for a local stack.
        navigationTimeout: CLOUD_NAVIGATION_TIMEOUT_MS,
      },
    },
    {
      name: 'mki',
      timeout: CLOUD_TEST_TIMEOUT_MS,
      testIgnore: [
        // TODO: remove when we find a way to run "no data" tests without being affected by others
        '**/no_data_*.spec.ts',
      ],
      use: {
        ...devices['Desktop Chrome'],
        configName: 'cloud_mki',
        // Each test gets a fresh browser context, so every navigation is a cold, remote
        // Kibana bootstrap; the 20 s global cap is calibrated for a local stack.
        navigationTimeout: CLOUD_NAVIGATION_TIMEOUT_MS,
      },
    },
  ];

  let scoutProjects: PlaywrightTestConfig<ScoutTestOptions>['projects'] = [];

  /**
   * When runGlobalSetup is true, we add a setup project as a dependency for each project.
   * While Playwright doesn't allow to read 'use' from the parent project, we have to create
   * a setup project with the explicit 'use' object for each parent project.
   * This is a workaround for https://github.com/microsoft/playwright/issues/32547
   *
   * The matching teardown project is always emitted: if no `global.teardown.ts` exists in
   * `testDir`, the project's `testMatch` finds no tests and Playwright silently skips it,
   * so plugins opt-in to teardown simply by adding the file. Linking it via Playwright's
   * `teardown` field on the setup project guarantees teardown runs after the setup project
   * AND every project depending on it has finished — including on test failure.
   */
  const GLOBAL_HOOK_TIMEOUT_MS = 180000; // 3 minutes
  scoutProjects = options.runGlobalSetup
    ? scoutDefaultProjects.flatMap((project) => [
        {
          name: `setup-${project?.name}`,
          use: project?.use ? { ...project.use } : {},
          testMatch: /global.setup\.ts/,
          timeout: GLOBAL_HOOK_TIMEOUT_MS,
          teardown: `teardown-${project?.name}`,
        },
        { ...project, dependencies: [`setup-${project?.name}`] },
        {
          name: `teardown-${project?.name}`,
          use: project?.use ? { ...project.use } : {},
          testMatch: /global.teardown\.ts/,
          timeout: GLOBAL_HOOK_TIMEOUT_MS,
        },
      ])
    : scoutDefaultProjects;

  const chromiumArgs = [
    // Chrome needs this even though the agent maps localhost to ::1; see setup_ipv6_only.sh.
    ...(process.env.KIBANA_TEST_IPV6_ONLY === 'true'
      ? ['--host-resolver-rules=MAP localhost [::1]']
      : []),
  ];
  // Chromium strips credentials embedded in HTTP(S)_PROXY, so it cannot use
  // Citadel's per-job authenticated proxy URL. Keep only the browser direct;
  // the Playwright runner and the rest of the job remain proxied.
  // The headless shell ignores --no-proxy-server, so hide the proxy variables from it.
  // SCOUT_WEBMCP=true turns on the browser's WebMCP API (document.modelContext) and opens a
  // CDP debugging port so an external agent (chrome-devtools-mcp --browserUrl) can attach to the
  // browser Scout drives. Dev-only; pair it with the `webmcp` server config set.
  if (process.env.SCOUT_WEBMCP === 'true') {
    chromiumArgs.push(...WEBMCP_CHROMIUM_ARGS);
  }
  const browserEnv = getBrowserEnvWithoutProxy();
  const launchOptions = {
    ...(chromiumArgs.length > 0 ? { args: chromiumArgs } : {}),
    ...(browserEnv ? { env: browserEnv } : {}),
  };

  return defineConfig<ScoutTestOptions>({
    testDir: options.testDir,
    metadata: options.metadata,
    /* Run tests in files in parallel */
    fullyParallel: false,
    /* Fail the build on CI if you accidentally left test.only in the source code. */
    forbidOnly: !!process.env.CI,
    /* Retries happen immediately, in a fresh worker. See resolveRetries(). */
    retries: options.retries ?? resolveRetries(),
    /* Opt out of parallel tests on CI. */
    workers: options.workers ?? 1,
    /* Reporter to use. See https://playwright.dev/docs/test-reporters */
    reporter: [
      ['html', { outputFolder: './.scout/reports', open: 'never' }], // HTML report configuration
      ['json', { outputFile: './.scout/reports/test-results.json' }], // JSON report
      scoutPlaywrightReporter({ name: 'scout-playwright', runId }), // Scout events report
      scoutFailedTestsReporter({ name: 'scout-playwright-failed-tests', runId }), // Scout failed test report
      scoutFailureSummaryReporter({ name: 'scout-failure-summary', runId }), // Scout failure summary (local only)
    ],
    /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
    use: {
      actionTimeout: 10000, // Shorten timeout for actions like `click()`
      navigationTimeout: 20000, // Shorter timeout for page navigations
      // 'configName' is not defined by default to enforce using '--project' flag when running the tests
      testIdAttribute: 'data-test-subj',
      serversConfigDir: SCOUT_SERVERS_ROOT,
      [VALID_CONFIG_MARKER]: true,
      runGlobalSetup: options.runGlobalSetup,
      /* Base URL to use in actions like `await page.goto('/')`. */
      // baseURL: 'http://127.0.0.1:3000',

      /* Tracing adds per-test overhead (screenshots, DOM snapshots, network/console capture)
       * for every attempt, which can push already-marginal tests over their timeout in a
       * shared CI lane. Keep it off, as it was before retries existed. */
      trace: 'off',
      screenshot: 'only-on-failure',
      // video: 'retain-on-failure',
      // storageState: './output/reports/state.json', // Store session state (like cookies)
      timezoneId: 'GMT',
      ignoreHTTPSErrors: true,
      ...(Object.keys(launchOptions).length > 0 ? { launchOptions } : {}),
      // Playwright's bundled Chromium (153) has no WebMCP implementation; the installed Chrome does.
      ...(process.env.SCOUT_WEBMCP === 'true' ? { channel: WEBMCP_BROWSER_CHANNEL } : {}),
    },

    // Timeout for each test, includes test, hooks and fixtures
    timeout: 60000,

    // Timeout for each assertion
    expect: {
      timeout: 10000,
    },

    outputDir: './.scout/test-artifacts', // For other test artifacts (screenshots, videos, traces)

    projects: scoutProjects,
  });
}
