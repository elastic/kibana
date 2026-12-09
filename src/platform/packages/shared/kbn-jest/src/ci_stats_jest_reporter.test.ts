/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { Config } from '@jest/types';
import type { Test, TestResult } from '@jest/reporters';

const mockReportTests = jest.fn().mockResolvedValue(undefined);

jest.mock('@kbn/ci-stats-reporter', () => ({
  CiStatsReporter: {
    fromEnv: jest.fn(() => ({
      hasBuildConfig: () => true,
      reportTests: mockReportTests,
    })),
  },
}));

import { BATCH_PROJECTS_MAP_ENV } from './batch_projects';
import CiStatsJestReporter from './ci_stats_jest_reporter';

describe('CiStatsJestReporter', () => {
  let tempDir: string;
  const origEnv = process.env[BATCH_PROJECTS_MAP_ENV];

  beforeEach(async () => {
    mockReportTests.mockClear();
    tempDir = await fs.mkdtemp(join(tmpdir(), 'kbn-ci-stats-batch-'));
  });

  afterEach(async () => {
    if (origEnv === undefined) {
      delete process.env[BATCH_PROJECTS_MAP_ENV];
    } else {
      process.env[BATCH_PROJECTS_MAP_ENV] = origEnv;
    }
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('reports separate ci-stats groups per config in --projects batch mode', async () => {
    const mapPath = join(tempDir, 'batch_map.json');
    await fs.writeFile(
      mapPath,
      JSON.stringify({
        testFileToConfig: {
          '/repo/pkg/a/a.test.ts': 'pkg/a/jest.config.js',
          '/repo/pkg/b/b.test.ts': 'pkg/b/jest.config.js',
        },
        configs: ['pkg/a/jest.config.js', 'pkg/b/jest.config.js'],
      }),
      'utf8'
    );
    process.env[BATCH_PROJECTS_MAP_ENV] = mapPath;

    const reporter = new CiStatsJestReporter(
      { rootDir: '/repo', maxWorkers: 6 } as Config.GlobalConfig,
      { testGroupType: 'jest_unit' }
    );

    await reporter.onRunStart();
    await reporter.onTestFileResult(
      {} as Test,
      {
        testFilePath: '/repo/pkg/a/a.test.ts',
        perfStats: { start: 1000, end: 2500, runtime: 1500, slow: false },
        testResults: [
          {
            status: 'passed',
            title: 'passes',
            ancestorTitles: ['A'],
            duration: 50,
            failureMessages: [],
          },
        ],
      } as unknown as TestResult
    );
    await reporter.onTestFileResult(
      {} as Test,
      {
        testFilePath: '/repo/pkg/b/b.test.ts',
        perfStats: { start: 1200, end: 2000, runtime: 800, slow: false },
        testResults: [
          {
            status: 'failed',
            title: 'fails',
            ancestorTitles: ['B'],
            duration: 30,
            failureMessages: ['boom'],
          },
        ],
      } as unknown as TestResult
    );
    await reporter.onRunComplete();

    expect(mockReportTests).toHaveBeenCalledTimes(2);
    const byName = new Map(mockReportTests.mock.calls.map(([arg]) => [arg.group.name, arg]));

    expect(byName.get('pkg/a/jest.config.js').group).toMatchObject({
      name: 'pkg/a/jest.config.js',
      type: 'jest_unit',
      durationMs: 1500,
      result: 'pass',
      meta: { batched: true, batchSize: 2, maxWorkers: 6 },
    });
    expect(byName.get('pkg/a/jest.config.js').testRuns).toHaveLength(1);

    expect(byName.get('pkg/b/jest.config.js').group).toMatchObject({
      name: 'pkg/b/jest.config.js',
      type: 'jest_unit',
      durationMs: 800,
      result: 'fail',
      meta: { batched: true, batchSize: 2, maxWorkers: 6 },
    });
    expect(byName.get('pkg/b/jest.config.js').testRuns).toHaveLength(1);
  });
});
