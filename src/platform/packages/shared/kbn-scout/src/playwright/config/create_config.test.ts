/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Project } from '@playwright/test';
import { SCOUT_SERVERS_ROOT } from '@kbn/scout-info';
import {
  generateTestRunId,
  scoutFailedTestsReporter,
  scoutFailureSummaryReporter,
  scoutPlaywrightReporter,
} from '@kbn/scout-reporting';
import { VALID_CONFIG_MARKER } from '../types';
import { createPlaywrightConfig } from './create_config';

// Playwright's `teardown` is a project-config option (Project<>) but isn't part of the
// runtime `Project` interface used in expectations; cast to access it in assertions.
type PlaywrightProject = Project & { teardown?: string };

jest.mock('@kbn/scout-reporting', () => ({
  ...jest.requireActual('@kbn/scout-reporting'),
  generateTestRunId: jest.fn(),
  scoutPlaywrightReporter: jest.fn(),
  scoutFailedTestsReporter: jest.fn(),
  scoutFailureSummaryReporter: jest.fn(),
}));

describe('createPlaywrightConfig', () => {
  const mockedRunId = 'mocked-run-id';
  const mockGenerateTestRunId = generateTestRunId as jest.Mock;
  const mockedScoutPlaywrightReporter = scoutPlaywrightReporter as jest.Mock;
  const mockedScoutFailedTestsReporter = scoutFailedTestsReporter as jest.Mock;
  const mockedScoutFailureSummaryReporter = scoutFailureSummaryReporter as jest.Mock;

  const originalCI = process.env.CI;
  const originalRetries = process.env.SCOUT_TEST_RETRIES;
  const originalBuildkiteRetryCount = process.env.BUILDKITE_RETRY_COUNT;
  const originalGlobalTimeout = process.env.PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS;
  const originalUseCitadelProxy = process.env.USE_CITADEL_PROXY;
  const originalIpv6Only = process.env.KIBANA_TEST_IPV6_ONLY;
  const originalHttpsProxy = process.env.HTTPS_PROXY;
  const originalNoProxy = process.env.NO_PROXY;
  const originalNoProxyLower = process.env.no_proxy;

  const restoreEnvVar = (name: string, value: string | undefined) => {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  };

  beforeEach(() => {
    jest.clearAllMocks();
    delete process.env.TEST_RUN_ID;
    delete process.env.CI;
    delete process.env.SCOUT_TEST_RETRIES;
    delete process.env.BUILDKITE_RETRY_COUNT;
    delete process.env.PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS;
    // Set on CI builds that opt in to the Citadel proxy, including this test's own job.
    delete process.env.USE_CITADEL_PROXY;
    delete process.env.KIBANA_TEST_IPV6_ONLY;
    delete process.env.HTTPS_PROXY;
    delete process.env.NO_PROXY;
    delete process.env.no_proxy;
  });

  afterAll(() => {
    restoreEnvVar('CI', originalCI);
    restoreEnvVar('SCOUT_TEST_RETRIES', originalRetries);
    restoreEnvVar('BUILDKITE_RETRY_COUNT', originalBuildkiteRetryCount);
    restoreEnvVar('PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS', originalGlobalTimeout);
    restoreEnvVar('USE_CITADEL_PROXY', originalUseCitadelProxy);
    restoreEnvVar('KIBANA_TEST_IPV6_ONLY', originalIpv6Only);
    restoreEnvVar('HTTPS_PROXY', originalHttpsProxy);
    restoreEnvVar('NO_PROXY', originalNoProxy);
    restoreEnvVar('no_proxy', originalNoProxyLower);
  });

  it('should return a valid default Playwright configuration', () => {
    mockGenerateTestRunId.mockImplementationOnce(() => mockedRunId);
    // Scout reporters are disabled by default
    mockedScoutPlaywrightReporter.mockReturnValueOnce(['null']);
    mockedScoutFailedTestsReporter.mockReturnValueOnce(['null']);
    mockedScoutFailureSummaryReporter.mockReturnValueOnce(['null']);

    const testDir = './my_tests';
    const config = createPlaywrightConfig({ testDir });

    expect(mockGenerateTestRunId).toHaveBeenCalledTimes(1);

    expect(config.testDir).toBe(testDir);
    expect(config.retries).toBe(0);
    expect(config.workers).toBe(1);
    expect(config.fullyParallel).toBe(false);
    expect(config.use).toEqual({
      serversConfigDir: SCOUT_SERVERS_ROOT,
      [VALID_CONFIG_MARKER]: true,
      actionTimeout: 10000,
      navigationTimeout: 20000,
      screenshot: 'only-on-failure',
      testIdAttribute: 'data-test-subj',
      trace: 'off',
      timezoneId: 'GMT',
      ignoreHTTPSErrors: true,
    });
    expect(config.globalSetup).toBeUndefined();
    expect(config.globalTeardown).toBeUndefined();
    expect(config.reporter).toEqual([
      ['html', { open: 'never', outputFolder: './.scout/reports' }],
      ['json', { outputFile: './.scout/reports/test-results.json' }],
      ['null'],
      ['null'],
      ['null'],
    ]);
    expect(config.timeout).toBe(60000);
    expect(config.expect?.timeout).toBe(10000);
    expect(config.outputDir).toBe('./.scout/test-artifacts');
    expect(config.projects).toHaveLength(3);
    expect(config.projects![0].name).toEqual('local');
  });

  it('should return a Playwright configuration with Scout reporters', () => {
    mockGenerateTestRunId.mockImplementationOnce(() => mockedRunId);
    mockedScoutPlaywrightReporter.mockReturnValueOnce([
      '@kbn/scout-reporting/src/reporting/playwright/events',
      { name: 'scout-playwright', runId: mockedRunId },
    ]);
    mockedScoutFailedTestsReporter.mockReturnValueOnce([
      '@kbn/scout-reporting/src/reporting/playwright/failed_test',
      { name: 'scout-playwright-failed-tests', runId: mockedRunId },
    ]);
    mockedScoutFailureSummaryReporter.mockReturnValueOnce([
      '@kbn/scout-reporting/src/reporting/playwright/failure_summary',
      { name: 'scout-failure-summary', runId: mockedRunId },
    ]);

    const testDir = './my_tests';
    const config = createPlaywrightConfig({ testDir });

    expect(mockGenerateTestRunId).toHaveBeenCalledTimes(1);
    expect(config.reporter).toEqual([
      ['html', { open: 'never', outputFolder: './.scout/reports' }],
      ['json', { outputFile: './.scout/reports/test-results.json' }],
      [
        '@kbn/scout-reporting/src/reporting/playwright/events',
        { name: 'scout-playwright', runId: mockedRunId },
      ],
      [
        '@kbn/scout-reporting/src/reporting/playwright/failed_test',
        { name: 'scout-playwright-failed-tests', runId: mockedRunId },
      ],
      [
        '@kbn/scout-reporting/src/reporting/playwright/failure_summary',
        { name: 'scout-failure-summary', runId: mockedRunId },
      ],
    ]);
  });

  it(`should override 'workers' count`, () => {
    const testDir = './my_tests';
    const workers = 2;

    const config = createPlaywrightConfig({ testDir, workers });
    expect(config.workers).toBe(workers);

    expect(config.projects).toHaveLength(3);
    expect(config.projects![0].name).toEqual('local');
    expect(config.projects![1].name).toEqual('ech');
    expect(config.projects![2].name).toEqual('mki');
  });

  it('mki project has a higher per-project timeout than the global default', () => {
    const config = createPlaywrightConfig({ testDir: './my_tests' });
    const mki = config.projects!.find((p) => p.name === 'mki');
    const ech = config.projects!.find((p) => p.name === 'ech');
    const local = config.projects!.find((p) => p.name === 'local');

    // Cloud projects (ech/mki) need extra time: cloud SAML auth hits a real service and is slower than the local mock.
    expect(mki).toHaveProperty('timeout', 180_000);
    expect(ech).toHaveProperty('timeout', 180_000);
    // local falls back to the global 60 s default (no per-project override)
    expect(local).not.toHaveProperty('timeout');
  });

  it('cloud projects raise the navigation timeout above the global default', () => {
    const config = createPlaywrightConfig({ testDir: './my_tests' });
    const byName = (name: string) => config.projects!.find((p) => p.name === name)!.use;

    // Every test gets a fresh browser context, so a cloud navigation is a cold, remote
    // Kibana bootstrap and cannot reliably settle within the global 20 s cap.
    expect(byName('ech')).toHaveProperty('navigationTimeout', 45_000);
    expect(byName('mki')).toHaveProperty('navigationTimeout', 45_000);
    expect(byName('local')).not.toHaveProperty('navigationTimeout');
  });

  it('should add global.setup.ts and global.teardown.ts projects when runGlobalSetup is true', () => {
    const testDir = './my_tests';
    const defaultGlobalHookTimeout = 180000;

    const config = createPlaywrightConfig({ testDir, runGlobalSetup: true });
    expect(config.workers).toBe(1);

    // 3 base projects (local/ech/mki) × 3 hook projects each (setup, main, teardown)
    expect(config.projects).toHaveLength(9);

    const projectNames = config.projects!.map((p) => p.name);
    expect(projectNames).toEqual([
      'setup-local',
      'local',
      'teardown-local',
      'setup-ech',
      'ech',
      'teardown-ech',
      'setup-mki',
      'mki',
      'teardown-mki',
    ]);

    for (const projectName of ['local', 'ech', 'mki']) {
      const setup = config.projects!.find((p) => p.name === `setup-${projectName}`);
      const main = config.projects!.find((p) => p.name === projectName);
      const teardown = config.projects!.find((p) => p.name === `teardown-${projectName}`);

      expect(setup).toBeDefined();
      expect(setup!.testMatch).toEqual(/global.setup\.ts/);
      expect(setup!.timeout).toBe(defaultGlobalHookTimeout);
      // teardown is wired via Playwright's per-project `teardown` field, not `dependencies`,
      // so it runs after setup AND every project depending on it has finished — even on
      // test failure. https://playwright.dev/docs/test-projects#teardown
      expect((setup as PlaywrightProject).teardown).toBe(`teardown-${projectName}`);

      expect(main).toBeDefined();
      expect(main).toHaveProperty('dependencies', [`setup-${projectName}`]);
      if (projectName === 'mki' || projectName === 'ech') {
        expect(main).toHaveProperty('timeout', 180_000);
      } else {
        expect(main).not.toHaveProperty('timeout');
      }

      expect(teardown).toBeDefined();
      // The teardown project is always emitted; if a plugin doesn't ship `global.teardown.ts`,
      // the regex matches no files and Playwright silently skips the project — opt-in by file
      // presence with no extra config flag required.
      expect(teardown!.testMatch).toEqual(/global.teardown\.ts/);
      expect(teardown!.timeout).toBe(defaultGlobalHookTimeout);
    }
  });

  describe('retries', () => {
    it('is 0 locally (CI unset)', () => {
      const config = createPlaywrightConfig({ testDir: './my_tests' });
      expect(config.retries).toBe(0);
    });

    it('is 1 on the first CI attempt of a step', () => {
      process.env.CI = 'true';
      const config = createPlaywrightConfig({ testDir: './my_tests' });
      expect(config.retries).toBe(1);
    });

    it('is 1 when BUILDKITE_RETRY_COUNT reports the first attempt', () => {
      process.env.CI = 'true';
      process.env.BUILDKITE_RETRY_COUNT = '0';
      const config = createPlaywrightConfig({ testDir: './my_tests' });
      expect(config.retries).toBe(1);
    });

    it('is 0 when the Buildkite step is retried', () => {
      process.env.CI = 'true';
      process.env.BUILDKITE_RETRY_COUNT = '1';
      const config = createPlaywrightConfig({ testDir: './my_tests' });
      expect(config.retries).toBe(0);
    });

    it('is 1 on CI when BUILDKITE_RETRY_COUNT is not a number', () => {
      process.env.CI = 'true';
      process.env.BUILDKITE_RETRY_COUNT = '';
      const config = createPlaywrightConfig({ testDir: './my_tests' });
      expect(config.retries).toBe(1);
    });

    it('SCOUT_TEST_RETRIES wins over the step attempt count in both directions', () => {
      process.env.CI = 'true';

      // flaky runner: stays at 0 even on the first attempt
      process.env.SCOUT_TEST_RETRIES = '0';
      process.env.BUILDKITE_RETRY_COUNT = '0';
      expect(createPlaywrightConfig({ testDir: './my_tests' }).retries).toBe(0);

      // flaky runner: stays at 0 when its step is retried
      process.env.BUILDKITE_RETRY_COUNT = '2';
      expect(createPlaywrightConfig({ testDir: './my_tests' }).retries).toBe(0);

      // an explicit opt-in still applies on a retried step
      process.env.SCOUT_TEST_RETRIES = '1';
      expect(createPlaywrightConfig({ testDir: './my_tests' }).retries).toBe(1);
    });

    it('SCOUT_TEST_RETRIES=0 overrides CI=true — the flaky-runner guard', () => {
      process.env.CI = 'true';
      process.env.SCOUT_TEST_RETRIES = '0';
      const config = createPlaywrightConfig({ testDir: './my_tests' });
      expect(config.retries).toBe(0);
    });

    it('SCOUT_TEST_RETRIES overrides the local default too', () => {
      process.env.SCOUT_TEST_RETRIES = '2';
      const config = createPlaywrightConfig({ testDir: './my_tests' });
      expect(config.retries).toBe(2);
    });

    it('throws on a non-numeric override', () => {
      process.env.SCOUT_TEST_RETRIES = 'not-a-number';
      expect(() => createPlaywrightConfig({ testDir: './my_tests' })).toThrow(
        /SCOUT_TEST_RETRIES must be a non-negative integer/
      );
    });

    it('throws on a negative override', () => {
      process.env.SCOUT_TEST_RETRIES = '-1';
      expect(() => createPlaywrightConfig({ testDir: './my_tests' })).toThrow(
        /SCOUT_TEST_RETRIES must be a non-negative integer/
      );
    });
  });

  describe('globalTimeout', () => {
    it('is off locally (CI unset)', () => {
      expect(createPlaywrightConfig({ testDir: './my_tests' }).globalTimeout).toBe(0);
    });

    it('is 30 minutes on CI', () => {
      process.env.CI = 'true';
      expect(createPlaywrightConfig({ testDir: './my_tests' }).globalTimeout).toBe(30 * 60 * 1000);
    });

    it('PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS overrides the CI default and the local one', () => {
      process.env.PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS = '2700';
      expect(createPlaywrightConfig({ testDir: './my_tests' }).globalTimeout).toBe(2_700_000);

      process.env.CI = 'true';
      expect(createPlaywrightConfig({ testDir: './my_tests' }).globalTimeout).toBe(2_700_000);
    });

    it('PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS=0 turns it off on CI', () => {
      process.env.CI = 'true';
      process.env.PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS = '0';
      expect(createPlaywrightConfig({ testDir: './my_tests' }).globalTimeout).toBe(0);
    });

    it('treats an empty PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS as unset', () => {
      process.env.CI = 'true';
      process.env.PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS = '';
      expect(createPlaywrightConfig({ testDir: './my_tests' }).globalTimeout).toBe(30 * 60 * 1000);
    });

    it.each(['not-a-number', '-1', '1.5'])('throws on the invalid override %p', (value) => {
      process.env.PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS = value;
      expect(() => createPlaywrightConfig({ testDir: './my_tests' })).toThrow(
        /PLAYWRIGHT_GLOBAL_TIMEOUT_SECONDS must be a non-negative integer/
      );
    });
  });

  describe('chromium launch options', () => {
    it('sets no launch options by default', () => {
      const config = createPlaywrightConfig({ testDir: './my_tests' });
      expect(config.use).not.toHaveProperty('launchOptions');
    });

    it('hides the proxy variables from the browser when USE_CITADEL_PROXY is true', () => {
      process.env.USE_CITADEL_PROXY = 'true';
      process.env.HTTPS_PROXY = 'http://job:token@proxy.test:3128';
      const config = createPlaywrightConfig({ testDir: './my_tests' });
      const { launchOptions } = config.use ?? {};
      expect(launchOptions).not.toHaveProperty('args');
      expect(launchOptions?.env).not.toHaveProperty('HTTPS_PROXY');
      expect(launchOptions?.env).toHaveProperty('USE_CITADEL_PROXY', 'true');
    });

    it('ignores USE_CITADEL_PROXY values other than true', () => {
      process.env.USE_CITADEL_PROXY = 'false';
      const config = createPlaywrightConfig({ testDir: './my_tests' });
      expect(config.use).not.toHaveProperty('launchOptions');
      expect(config.use).not.toHaveProperty('proxy');
    });

    it('passes the Citadel proxy and its credentials to Playwright', () => {
      process.env.USE_CITADEL_PROXY = 'true';
      process.env.HTTPS_PROXY = 'http://job:token@proxy.test:3128';
      const config = createPlaywrightConfig({ testDir: './my_tests' });
      expect(config.use?.proxy).toEqual({
        server: 'http://proxy.test:3128',
        username: 'job',
        password: 'token',
      });
    });

    it('combines the IPv6-only arg with the Citadel environment', () => {
      process.env.KIBANA_TEST_IPV6_ONLY = 'true';
      process.env.USE_CITADEL_PROXY = 'true';
      const config = createPlaywrightConfig({ testDir: './my_tests' });
      const { launchOptions } = config.use ?? {};
      expect(launchOptions?.args).toEqual(['--host-resolver-rules=MAP localhost [::1]']);
      expect(launchOptions?.env).toHaveProperty('USE_CITADEL_PROXY', 'true');
    });
  });

  it('should generate and cache runId in process.env.TEST_RUN_ID', () => {
    mockGenerateTestRunId.mockReturnValue(mockedRunId);

    // First call to create config
    createPlaywrightConfig({ testDir: 'tests' });
    expect(process.env.TEST_RUN_ID).toBe(mockedRunId);

    // Second call (should use the cached value)
    createPlaywrightConfig({ testDir: 'tests' });

    expect(generateTestRunId).toHaveBeenCalledTimes(1);
    expect(process.env.TEST_RUN_ID).toBe(mockedRunId);
  });
});
