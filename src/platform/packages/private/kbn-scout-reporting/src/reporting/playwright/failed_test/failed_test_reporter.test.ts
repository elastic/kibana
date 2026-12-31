/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type {
  FullConfig,
  FullResult,
  Suite,
  TestCase,
  TestResult,
} from '@playwright/test/reporter';
import { ToolingLog } from '@kbn/tooling-log';
import { getKibanaModuleData } from '../../../helpers';
import type { TestFailure } from '../../report';
import { ScoutFailedTestReporter } from './failed_test_reporter';
import { ScoutFailureTracker } from './failure_tracking';

jest.mock('@kbn/code-owners', () => ({
  getCodeOwnersEntries: jest.fn(() => []),
  getOwningTeamsForPath: jest.fn(() => []),
}));

jest.mock('../../../helpers', () => {
  const actual = jest.requireActual('../../../helpers');
  return {
    ...actual,
    getKibanaModuleData: jest.fn(),
  };
});

const mockedGetKibanaModuleData = getKibanaModuleData as jest.MockedFunction<
  typeof getKibanaModuleData
>;

const createMockConfig = (configFile?: string): FullConfig =>
  ({ configFile }) as unknown as FullConfig;

const createMockSuite = (tests: TestCase[]): Suite =>
  ({ allTests: () => tests }) as unknown as Suite;

const createMockTestCase = (overrides: {
  outcome: ReturnType<TestCase['outcome']>;
  title?: string;
  filePath?: string;
}): TestCase => {
  const { outcome, title = 'should work', filePath = 'path/to/file.spec.ts' } = overrides;

  return {
    titlePath: () => ['', 'local', filePath, 'My Suite', title],
    title,
    location: { file: `/repo-root/${filePath}`, line: 1, column: 1 },
    parent: {
      title: 'My Suite',
      type: 'describe',
      titlePath: () => ['', 'local', filePath, 'My Suite'],
    },
    outcome: () => outcome,
  } as unknown as TestCase;
};

const createMockResult = (
  overrides: { status?: TestResult['status']; retry?: number } = {}
): TestResult =>
  ({
    status: overrides.status ?? 'failed',
    retry: overrides.retry ?? 0,
    startTime: new Date('2026-11-21T06:52:10.000Z'),
    duration: 500,
    attachments: [],
    error: { message: 'boom', stack: 'stack trace' },
    stdout: [],
  }) as unknown as TestResult;

const createMockFullResult = (): FullResult => ({ status: 'failed', duration: 1000 }) as FullResult;

describe('ScoutFailedTestReporter', () => {
  let reporter: ScoutFailedTestReporter;
  let reportLogEventSpy: jest.SpyInstance;
  let reportSaveSpy: jest.SpyInstance;
  let trackerSaveSpy: jest.SpyInstance;
  let trackerAddFailureSpy: jest.SpyInstance;

  beforeEach(() => {
    reporter = new ScoutFailedTestReporter({ runId: 'test-run-id' });
    reportLogEventSpy = jest
      .spyOn((reporter as any).report, 'logEvent')
      .mockImplementation(() => {});
    reportSaveSpy = jest.spyOn((reporter as any).report, 'save').mockImplementation(() => {});
    jest.spyOn((reporter as any).report, 'conclude').mockImplementation(() => {});
    trackerSaveSpy = jest.spyOn(ScoutFailureTracker.prototype, 'save').mockImplementation(() => {});
    trackerAddFailureSpy = jest.spyOn(ScoutFailureTracker.prototype, 'addFailure');
    mockedGetKibanaModuleData.mockReset();
  });

  afterEach(() => {
    // Spies on ScoutFailureTracker.prototype are shared across tests and must be restored.
    jest.restoreAllMocks();
  });

  it('logs a flaky test to the report artifact but excludes it from the tracker', () => {
    const flakyTest = createMockTestCase({ outcome: 'flaky', title: 'flaky test' });
    const hardFailure = createMockTestCase({ outcome: 'unexpected', title: 'hard failure' });

    reporter.onBegin(createMockConfig(), createMockSuite([flakyTest, hardFailure]));

    // Flaky test: fails once, then passes. onTestEnd only ever forwards a failing attempt.
    reporter.onTestEnd(flakyTest, createMockResult({ status: 'failed', retry: 0 }));
    reporter.onTestEnd(flakyTest, createMockResult({ status: 'passed', retry: 1 }));

    // Hard failure: fails on both attempts.
    reporter.onTestEnd(hardFailure, createMockResult({ status: 'failed', retry: 0 }));
    reporter.onTestEnd(hardFailure, createMockResult({ status: 'failed', retry: 1 }));

    reporter.onEnd(createMockFullResult());

    // Every failing attempt of both tests lands in the report artifact — including the
    // flaky test's failing first attempt, which is still useful debugging material.
    const loggedTitles = reportLogEventSpy.mock.calls.map(([failure]) => failure.title);
    expect(loggedTitles).toEqual(['flaky test', 'hard failure', 'hard failure']);

    // Only the flaky test is excluded from the GitHub-issue tracker.
    expect(trackerSaveSpy).toHaveBeenCalledTimes(1);
    const { excludeTestIds } = trackerSaveSpy.mock.calls[0][0];
    const flakyId = reportLogEventSpy.mock.calls[0][0].id;
    const hardFailureId = reportLogEventSpy.mock.calls[1][0].id;

    expect(excludeTestIds.has(flakyId)).toBe(true);
    expect(excludeTestIds.has(hardFailureId)).toBe(false);

    // The report artifact gets the same ids, to mark the flaky test in its summary.
    expect(reportSaveSpy).toHaveBeenCalledWith(expect.any(String), {
      flakyTestIds: new Set([flakyId]),
    });
  });

  it('stamps distinct attempt numbers on each attempt of a repeatedly-failing test', () => {
    const hardFailure = createMockTestCase({ outcome: 'unexpected', title: 'hard failure' });
    reporter.onBegin(createMockConfig(), createMockSuite([hardFailure]));

    reporter.onTestEnd(hardFailure, createMockResult({ status: 'failed', retry: 0 }));
    reporter.onTestEnd(hardFailure, createMockResult({ status: 'failed', retry: 1 }));

    const attempts = reportLogEventSpy.mock.calls.map(([failure]) => failure.attempt);
    expect(attempts).toEqual([0, 1]);
  });

  it('tracks a repeatedly-failing test once, not once per attempt (avoids double-updating its GitHub issue)', () => {
    const hardFailure = createMockTestCase({ outcome: 'unexpected', title: 'hard failure' });
    reporter.onBegin(createMockConfig(), createMockSuite([hardFailure]));

    reporter.onTestEnd(hardFailure, createMockResult({ status: 'failed', retry: 0 }));
    reporter.onTestEnd(hardFailure, createMockResult({ status: 'failed', retry: 1 }));

    // The artifact keeps both attempts (asserted above); the tracker must not, or the test's
    // GitHub issue would get bumped twice for one CI run.
    expect(trackerAddFailureSpy).toHaveBeenCalledTimes(2);
    expect((reporter as any).failureTracker.failures.size).toBe(1);
  });

  it('ignores a passed attempt entirely: no artifact entry, no tracker entry', () => {
    const flakyTest = createMockTestCase({ outcome: 'flaky', title: 'flaky test' });
    reporter.onBegin(createMockConfig(), createMockSuite([flakyTest]));

    reporter.onTestEnd(flakyTest, createMockResult({ status: 'passed', retry: 1 }));

    expect(reportLogEventSpy).not.toHaveBeenCalled();
    expect(trackerAddFailureSpy).not.toHaveBeenCalled();
  });

  it('excludes nothing when no test in the suite ended up flaky', () => {
    const hardFailure = createMockTestCase({ outcome: 'unexpected', title: 'hard failure' });
    reporter.onBegin(createMockConfig(), createMockSuite([hardFailure]));

    expect(() => reporter.onEnd(createMockFullResult())).not.toThrow();
    expect(trackerSaveSpy).toHaveBeenCalledWith({ excludeTestIds: new Set() });
  });

  it('leaves kibanaModule unset and keeps reporting when kibana.jsonc cannot be resolved', () => {
    const configFile =
      '/repo/src/core/packages/user-storage/test/scout_user_storage/api/playwright.config.ts';
    mockedGetKibanaModuleData.mockImplementation(() => {
      throw new Error('Manifest file not found: /repo/src/core/packages/user-storage/kibana.jsonc');
    });
    const warningSpy = jest.spyOn(ToolingLog.prototype, 'warning').mockImplementation(() => {});
    const hardFailure = createMockTestCase({ outcome: 'unexpected', title: 'hard failure' });

    expect(() =>
      reporter.onBegin(createMockConfig(configFile), createMockSuite([hardFailure]))
    ).not.toThrow();

    expect(warningSpy).toHaveBeenCalledWith(
      expect.stringContaining(`Unable to resolve kibana.jsonc for Scout config ${configFile}`)
    );
    expect(warningSpy).toHaveBeenCalledWith(expect.stringContaining('Manifest file not found'));

    reporter.onTestEnd(hardFailure, createMockResult({ status: 'failed', retry: 0 }));
    reporter.onEnd(createMockFullResult());

    expect(reportLogEventSpy.mock.calls[0][0].kibanaModule).toBeUndefined();
    expect(trackerSaveSpy).toHaveBeenCalledTimes(1);
  });

  it('stamps kibanaModule onto failures when the manifest is resolved', () => {
    mockedGetKibanaModuleData.mockReturnValue({
      id: '@kbn/my-plugin',
      type: 'plugin',
      visibility: 'shared',
      group: 'platform',
      owner: ['@elastic/kibana-qa'],
    });
    const hardFailure = createMockTestCase({ outcome: 'unexpected', title: 'hard failure' });

    reporter.onBegin(
      createMockConfig('/repo/plugins/my_plugin/test/scout/ui/playwright.config.ts'),
      createMockSuite([hardFailure])
    );
    reporter.onTestEnd(hardFailure, createMockResult({ status: 'failed', retry: 0 }));

    expect(reportLogEventSpy.mock.calls[0][0].kibanaModule).toEqual({
      id: '@kbn/my-plugin',
      type: 'plugin',
      visibility: 'shared',
      group: 'platform',
    });
  });

  describe('Elastic Cloud runs', () => {
    const CLOUD_ENV = {
      SCOUT_TARGET_ELASTIC_CLOUD_PROJECT_ID: 'cf0e5979c7e74167b6abe94e7f5bd148',
      SCOUT_TARGET_ELASTIC_CLOUD_REGION: 'aws-eu-west-1',
      SCOUT_TARGET_ELASTIC_CLOUD_ENVIRONMENT: 'qa',
    };
    const originalEnv = { ...process.env };

    afterEach(() => {
      process.env = { ...originalEnv };
    });

    const logFailureWithEnv = (env: Partial<typeof CLOUD_ENV>): TestFailure => {
      for (const name of Object.keys(CLOUD_ENV)) {
        delete process.env[name];
      }
      Object.assign(process.env, env);
      const envReporter = new ScoutFailedTestReporter({ runId: 'test-run-id' });
      const logEventSpy = jest
        .spyOn((envReporter as any).report, 'logEvent')
        .mockImplementation(() => {});
      const hardFailure = createMockTestCase({ outcome: 'unexpected', title: 'hard failure' });

      envReporter.onBegin(createMockConfig(), createMockSuite([hardFailure]));
      envReporter.onTestEnd(hardFailure, createMockResult({ status: 'failed', retry: 0 }));
      const [[failure]] = logEventSpy.mock.calls as Array<[TestFailure]>;
      return failure;
    };

    it('stamps the start time and the Cloud target onto failures, for links to the project logs', () => {
      expect(logFailureWithEnv(CLOUD_ENV)).toMatchObject({
        startTime: '2026-11-21T06:52:10.000Z',
        elasticCloud: {
          project: { id: 'cf0e5979c7e74167b6abe94e7f5bd148' },
          region: 'aws-eu-west-1',
          environment: 'qa',
        },
      });
    });

    it('leaves the Cloud target unset for local runs', () => {
      const failure = logFailureWithEnv({});

      expect(failure.elasticCloud).toBeUndefined();
      expect(failure.startTime).toBe('2026-11-21T06:52:10.000Z');
    });
  });

  describe('onEnd contract', () => {
    const runWithOneFailure = () => {
      const hardFailure = createMockTestCase({ outcome: 'unexpected', title: 'hard failure' });
      reporter.onBegin(createMockConfig(), createMockSuite([hardFailure]));
      reporter.onTestEnd(hardFailure, createMockResult({ status: 'failed', retry: 0 }));
    };

    it('returns synchronously so the run is never waiting on a reporter hook', () => {
      runWithOneFailure();

      expect(reporter.onEnd(createMockFullResult())).toBeUndefined();
    });

    it('still writes the tracking file when the report artifact fails to save', () => {
      runWithOneFailure();
      jest.spyOn((reporter as any).report, 'save').mockImplementation(() => {
        throw new Error('Save destination path already exists');
      });
      const concludeSpy = jest.spyOn((reporter as any).report, 'conclude');

      expect(() => reporter.onEnd(createMockFullResult())).not.toThrow();
      expect(trackerSaveSpy).toHaveBeenCalledTimes(1);
      expect(concludeSpy).toHaveBeenCalledTimes(1);
    });

    it('concludes the report when the tracking file fails to save', () => {
      runWithOneFailure();
      trackerSaveSpy.mockImplementation(() => {
        throw new Error('EACCES: permission denied');
      });
      const concludeSpy = jest.spyOn((reporter as any).report, 'conclude');

      expect(() => reporter.onEnd(createMockFullResult())).not.toThrow();
      expect(concludeSpy).toHaveBeenCalledTimes(1);
    });
  });
});
