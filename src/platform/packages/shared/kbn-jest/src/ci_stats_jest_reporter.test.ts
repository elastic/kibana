/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { Config } from '@jest/types';
import type { Test, TestResult } from '@jest/reporters';
import { CiStatsReporter } from '@kbn/ci-stats-reporter';
import CiStatsJestReporter from './ci_stats_jest_reporter';

const mockReportTests = jest.fn().mockResolvedValue(undefined);
const mockFromEnv = jest.spyOn(CiStatsReporter, 'fromEnv').mockReturnValue({
  hasBuildConfig: () => true,
  reportTests: mockReportTests,
} as unknown as CiStatsReporter);

const makeTestResult = (runtime: number): TestResult =>
  ({
    testFilePath: '/repo/foo.test.ts',
    perfStats: { start: 1000, end: 1000 + runtime, runtime, slow: false },
    testResults: [
      {
        status: 'passed',
        title: 'works',
        ancestorTitles: [],
        duration: runtime,
        failureMessages: [],
      },
    ],
  }) as unknown as TestResult;

describe('CiStatsJestReporter', () => {
  const originalArgv = process.argv;

  beforeEach(() => {
    jest.clearAllMocks();
    mockFromEnv.mockReturnValue({
      hasBuildConfig: () => true,
      reportTests: mockReportTests,
    } as unknown as CiStatsReporter);
    process.argv = ['node', 'scripts/jest', '--config', 'x-pack/foo/jest.config.js'];
  });

  afterAll(() => {
    process.argv = originalArgv;
  });

  it('reports wall duration when running with maxWorkers=1', async () => {
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValueOnce(10_000).mockReturnValueOnce(15_000);
    try {
      const reporter = new CiStatsJestReporter(
        { rootDir: '/repo', maxWorkers: 1 } as Config.GlobalConfig,
        { testGroupType: 'Jest Unit Tests' }
      );
      await reporter.onRunStart();
      await reporter.onTestFileResult({} as Test, makeTestResult(2_000));
      await reporter.onTestFileResult({} as Test, makeTestResult(2_500));
      await reporter.onRunComplete();

      expect(mockReportTests).toHaveBeenCalledWith(
        expect.objectContaining({
          group: expect.objectContaining({ durationMs: 5_000 }),
        })
      );
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('scales summed per-file runtime sublinearly when maxWorkers > 1 exceeds wall time', async () => {
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValueOnce(10_000).mockReturnValueOnce(14_000);
    try {
      const reporter = new CiStatsJestReporter(
        { rootDir: '/repo', maxWorkers: 6 } as Config.GlobalConfig,
        { testGroupType: 'Jest Unit Tests' }
      );
      await reporter.onRunStart();
      await reporter.onTestFileResult({} as Test, makeTestResult(3_500));
      await reporter.onTestFileResult({} as Test, makeTestResult(3_500));
      await reporter.onTestFileResult({} as Test, makeTestResult(3_000));
      await reporter.onRunComplete();

      expect(mockReportTests).toHaveBeenCalledWith(
        expect.objectContaining({
          group: expect.objectContaining({
            durationMs: Math.round(4_000 * Math.pow(10_000 / 4_000, 0.75)),
            meta: { maxWorkers: 6, wallDurationMs: 4_000 },
          }),
        })
      );
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('falls back to wall duration when maxWorkers > 1 runtime does not exceed wall time', async () => {
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValueOnce(10_000).mockReturnValueOnce(14_000);
    try {
      const reporter = new CiStatsJestReporter(
        { rootDir: '/repo', maxWorkers: 6 } as Config.GlobalConfig,
        { testGroupType: 'Jest Unit Tests' }
      );
      await reporter.onRunStart();
      await reporter.onTestFileResult({} as Test, makeTestResult(1_500));
      await reporter.onRunComplete();

      expect(mockReportTests).toHaveBeenCalledWith(
        expect.objectContaining({
          group: expect.objectContaining({ durationMs: 4_000 }),
        })
      );
    } finally {
      nowSpy.mockRestore();
    }
  });
});
