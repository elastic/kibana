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
import {
  DEFAULT_BATCH_MAX_SIZE,
  hasNestedProjects,
  parseBatchOptions,
  partitionBatchableConfigs,
  resolveConfigForTestFile,
} from './batch_projects';
import BatchResultsReporter from './batch_results_reporter';

describe('batch_projects', () => {
  describe('parseBatchOptions', () => {
    it('enables batching by default with DEFAULT_BATCH_MAX_SIZE', () => {
      expect(parseBatchOptions({})).toEqual({
        enabled: true,
        maxBatchSize: DEFAULT_BATCH_MAX_SIZE,
      });
    });

    it('disables batching when JEST_BATCH_PROJECTS is false or 0', () => {
      expect(parseBatchOptions({ JEST_BATCH_PROJECTS: 'false' }).enabled).toBe(false);
      expect(parseBatchOptions({ JEST_BATCH_PROJECTS: '0' }).enabled).toBe(false);
    });

    it('parses JEST_BATCH_MAX_SIZE and falls back when invalid', () => {
      expect(parseBatchOptions({ JEST_BATCH_MAX_SIZE: '25' }).maxBatchSize).toBe(25);
      expect(parseBatchOptions({ JEST_BATCH_MAX_SIZE: '1' }).maxBatchSize).toBe(
        DEFAULT_BATCH_MAX_SIZE
      );
      expect(parseBatchOptions({ JEST_BATCH_MAX_SIZE: 'abc' }).maxBatchSize).toBe(
        DEFAULT_BATCH_MAX_SIZE
      );
    });
  });

  describe('partitionBatchableConfigs', () => {
    let tempDir: string;

    beforeEach(async () => {
      tempDir = await fs.mkdtemp(join(tmpdir(), 'kbn-jest-batch-test-'));
    });

    afterEach(async () => {
      await fs.rm(tempDir, { recursive: true, force: true });
    });

    const createConfig = async (
      subDir: string,
      filename: string,
      content = 'module.exports = {};'
    ) => {
      const dir = join(tempDir, subDir);
      await fs.mkdir(dir, { recursive: true });
      const file = join(dir, filename);
      await fs.writeFile(file, content, 'utf8');
      return file;
    };

    it('keeps everything standalone when disabled or maxParallel <= 1', async () => {
      const a = await createConfig('a', 'jest.config.js');
      const b = await createConfig('b', 'jest.config.js');

      expect(
        await partitionBatchableConfigs([a, b], 6, { enabled: false, maxBatchSize: 60 })
      ).toEqual({ standalone: [a, b], batches: [] });

      expect(
        await partitionBatchableConfigs([a, b], 1, { enabled: true, maxBatchSize: 60 })
      ).toEqual({ standalone: [a, b], batches: [] });
    });

    it('keeps sharded, integration, nested-projects, and custom global-option configs standalone', async () => {
      const unitA = await createConfig('a', 'jest.config.js');
      const unitB = await createConfig('b', 'jest.config.js');
      const sharded = `${await createConfig('c', 'jest.config.js')}||shard=1/2`;
      const integration = await createConfig('d', 'jest.integration.config.js');
      const nested = await createConfig(
        'e',
        'jest.config.js',
        `module.exports = { projects: ['<rootDir>/sub/jest.config.dev.js'] };`
      );
      const customTimeout = await createConfig(
        'f',
        'jest.config.js',
        `module.exports = { testTimeout: 30_000 };`
      );

      expect(await hasNestedProjects(nested)).toBe(true);
      expect(await hasNestedProjects(customTimeout)).toBe(true);
      expect(await hasNestedProjects(unitA)).toBe(false);

      const result = await partitionBatchableConfigs(
        [unitA, sharded, integration, nested, customTimeout, unitB],
        6,
        { enabled: true, maxBatchSize: 60 }
      );

      expect(result.standalone).toEqual([sharded, integration, nested, customTimeout]);
      expect(result.batches).toEqual([[unitA, unitB]]);
    });

    it('distributes batchable configs round-robin across balanced batches and avoids 1-config batches', async () => {
      const cfgs = await Promise.all(
        ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => createConfig(name, 'jest.config.js'))
      );

      const balanced = await partitionBatchableConfigs(cfgs.slice(0, 5), 6, {
        enabled: true,
        maxBatchSize: 3,
      });
      expect(balanced.batches).toEqual([
        [cfgs[0], cfgs[2], cfgs[4]],
        [cfgs[1], cfgs[3]],
      ]);
      expect(balanced.standalone).toEqual([]);

      const withSingleton = await partitionBatchableConfigs(cfgs.slice(0, 5), 6, {
        enabled: true,
        maxBatchSize: 2,
      });
      expect(withSingleton.batches).toEqual([
        [cfgs[0], cfgs[3]],
        [cfgs[1], cfgs[4]],
      ]);
      expect(withSingleton.standalone).toEqual([cfgs[2]]);
    });
  });

  describe('resolveConfigForTestFile', () => {
    it('resolves direct testFileToConfig entries and falls back to longest directory prefix', () => {
      const map = {
        testFileToConfig: {
          '/repo/packages/foo/src/a.test.ts': 'packages/foo/jest.config.js',
        },
        configs: ['packages/foo/jest.config.js', 'packages/foo/sub/jest.config.js'],
      };

      expect(resolveConfigForTestFile('/repo/packages/foo/src/a.test.ts', map, '/repo')).toBe(
        'packages/foo/jest.config.js'
      );
      expect(resolveConfigForTestFile('/repo/packages/foo/sub/bar.test.ts', map, '/repo')).toBe(
        'packages/foo/sub/jest.config.js'
      );
    });
  });

  describe('BatchResultsReporter', () => {
    let tempDir: string;

    beforeEach(async () => {
      tempDir = await fs.mkdtemp(join(tmpdir(), 'kbn-jest-batch-reporter-'));
    });

    afterEach(async () => {
      await fs.rm(tempDir, { recursive: true, force: true });
    });

    it('records per-config pass/fail outcomes, durations, and failed tests', async () => {
      const mapPath = join(tempDir, 'map.json');
      const resultsPath = join(tempDir, 'results.json');
      const map = {
        testFileToConfig: {
          '/repo/pkg/a/ok.test.ts': 'pkg/a/jest.config.js',
          '/repo/pkg/b/fail.test.ts': 'pkg/b/jest.config.js',
        },
        configs: ['pkg/a/jest.config.js', 'pkg/b/jest.config.js'],
      };
      await fs.writeFile(mapPath, JSON.stringify(map), 'utf8');

      const reporter = new BatchResultsReporter({} as Config.GlobalConfig, {
        mapPath,
        resultsPath,
      });

      reporter.onTestFileResult(
        {} as Test,
        {
          testFilePath: '/repo/pkg/a/ok.test.ts',
          perfStats: { runtime: 1200, start: 0, end: 1200, slow: false },
          numFailingTests: 0,
          testResults: [
            { status: 'passed', ancestorTitles: ['suite'], title: 'works', failureMessages: [] },
          ],
        } as unknown as TestResult
      );

      reporter.onTestFileResult(
        {} as Test,
        {
          testFilePath: '/repo/pkg/b/fail.test.ts',
          perfStats: { runtime: 800, start: 0, end: 800, slow: false },
          numFailingTests: 1,
          testResults: [
            {
              status: 'failed',
              ancestorTitles: ['broken'],
              title: 'fails assertion',
              failureMessages: ['Expected 1 to be 2'],
            },
          ],
        } as unknown as TestResult
      );

      reporter.onRunComplete();

      const written = JSON.parse(await fs.readFile(resultsPath, 'utf8'));
      expect(written.outcomes).toEqual([
        {
          config: 'pkg/a/jest.config.js',
          code: 0,
          durationMs: 1200,
          failedTests: [],
        },
        {
          config: 'pkg/b/jest.config.js',
          code: 1,
          durationMs: 800,
          failedTests: [
            {
              fullName: 'broken › fails assertion',
              filePath: '/repo/pkg/b/fail.test.ts',
              failureMessage: 'Expected 1 to be 2',
            },
          ],
        },
      ]);
    });
  });
});
