/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as Path from 'path';
import { readFileSync } from 'fs';

import getopts from 'getopts';
import type { CiStatsReportTestsOptions } from '@kbn/ci-stats-reporter';
import { CiStatsReporter } from '@kbn/ci-stats-reporter';
import { ToolingLog } from '@kbn/tooling-log';
import type { Config } from '@jest/types';
import type { Test, TestResult } from '@jest/reporters';
import { BaseReporter } from '@jest/reporters';
import type { ConsoleBuffer } from '@jest/console';
import type { BatchProjectsMap } from './batch_projects';
import { BATCH_PROJECTS_MAP_ENV, resolveConfigForTestFile } from './batch_projects';

type LogEntry = ConsoleBuffer[0];

interface ReporterOptions {
  testGroupType: string;
}

interface ConfigBucket {
  passCount: number;
  failCount: number;
  testExecErrorCount: number;
  totalRuntimeMs: number;
  testRuns: CiStatsReportTestsOptions['testRuns'];
}

const REPORT_CONCURRENCY = 8;

function formatConsoleLine({ type, message, origin }: LogEntry) {
  const originLines = origin.split('\n');

  return `console.${type}: ${message}${originLines[0] ? `\n  ${originLines[0]}` : ''}`;
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  let index = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}

/**
 * Jest reporter that reports tests to CI Stats
 * @class JestJUnitReporter
 */

// eslint-disable-next-line import/no-default-export
export default class CiStatsJestReporter extends BaseReporter {
  private reporter: CiStatsReporter | undefined;
  private readonly testGroupType: string;
  private readonly reportName: string;
  private readonly rootDir: string;
  private readonly maxWorkers: number;
  private readonly batchMap: BatchProjectsMap | undefined;
  private startTime: number | undefined;
  private passCount = 0;
  private failCount = 0;
  private testExecErrorCount = 0;

  private group: CiStatsReportTestsOptions['group'] | undefined;
  private readonly testRuns: CiStatsReportTestsOptions['testRuns'] = [];
  private readonly batchBuckets = new Map<string, ConfigBucket>();

  constructor(config: Config.GlobalConfig, options: ReporterOptions) {
    super();

    this.rootDir = config.rootDir;
    this.maxWorkers = config.maxWorkers;
    this.testGroupType = options?.testGroupType;
    if (!this.testGroupType) {
      throw new Error('missing testGroupType reporter option');
    }

    const batchMapPath = process.env[BATCH_PROJECTS_MAP_ENV];
    if (batchMapPath) {
      this.batchMap = JSON.parse(readFileSync(batchMapPath, 'utf8')) as BatchProjectsMap;
      for (const relConfig of this.batchMap.configs) {
        this.batchBuckets.set(relConfig, {
          passCount: 0,
          failCount: 0,
          testExecErrorCount: 0,
          totalRuntimeMs: 0,
          testRuns: [],
        });
      }
      this.reportName = batchMapPath;
      return;
    }

    const argv = getopts(process.argv);
    const configArg = argv.config;
    if (typeof configArg !== 'string') {
      throw new Error('expected to find a single --config arg');
    }

    // When running with --shard (e.g., --shard=1/2), include the shard annotation
    // in the report name so ci-stats tracks durations per shard independently.
    // This matches the annotated names produced by pick_test_group_run_order.ts
    // (e.g., "config.js||shard=1/2").
    const shardArg = argv.shard;
    this.reportName = typeof shardArg === 'string' ? `${configArg}||shard=${shardArg}` : configArg;
  }

  async onRunStart() {
    const reporter = CiStatsReporter.fromEnv(
      new ToolingLog({
        level: 'info',
        writeTo: process.stdout,
      })
    );

    if (!reporter.hasBuildConfig()) {
      return;
    }

    this.startTime = Date.now();
    this.reporter = reporter;

    if (!this.batchMap) {
      this.group = {
        name: this.reportName,
        type: this.testGroupType,
        startTime: new Date(this.startTime).toJSON(),
        meta: {},
        durationMs: 0,
        result: 'skip',
      };
    }
  }

  async onTestFileResult(_: Test, testResult: TestResult) {
    if (!this.reporter) {
      return;
    }

    if (this.batchMap) {
      const relConfig = resolveConfigForTestFile(
        testResult.testFilePath,
        this.batchMap,
        this.rootDir
      );
      if (!relConfig) {
        return;
      }

      let bucket = this.batchBuckets.get(relConfig);
      if (!bucket) {
        bucket = {
          passCount: 0,
          failCount: 0,
          testExecErrorCount: 0,
          totalRuntimeMs: 0,
          testRuns: [],
        };
        this.batchBuckets.set(relConfig, bucket);
      }

      const runtime = testResult.perfStats?.runtime;
      if (typeof runtime === 'number' && runtime > 0) {
        bucket.totalRuntimeMs += runtime;
      }
      if (testResult.testExecError) {
        bucket.testExecErrorCount += 1;
      }

      this.recordTestResults(testResult, bucket.testRuns, (result) => {
        if (result === 'fail') bucket!.failCount += 1;
        else if (result === 'pass') bucket!.passCount += 1;
      });
      return;
    }

    if (!this.group) {
      return;
    }

    if (testResult.testExecError) {
      this.testExecErrorCount += 1;
    }

    this.recordTestResults(testResult, this.testRuns, (result) => {
      if (result === 'fail') this.failCount += 1;
      else if (result === 'pass') this.passCount += 1;
    });
  }

  private recordTestResults(
    testResult: TestResult,
    target: CiStatsReportTestsOptions['testRuns'],
    onResult: (result: 'pass' | 'fail' | 'skip') => void
  ) {
    let elapsedTime = 0;
    for (const t of testResult.testResults) {
      const result = t.status === 'failed' ? 'fail' : t.status === 'passed' ? 'pass' : 'skip';
      onResult(result);

      const startTime = new Date(testResult.perfStats.start + elapsedTime).toJSON();
      elapsedTime += t.duration ?? 0;
      target.push({
        startTime,
        durationMs: t.duration ?? 0,
        seq: target.length + 1,
        file: Path.relative(this.rootDir, testResult.testFilePath),
        name: t.title,
        result,
        suites: t.ancestorTitles,
        type: 'test',
        error: t.failureMessages.join('\n\n'),
        stdout:
          process.env.CI_STATS_INGEST_TEST_LOGS === 'true'
            ? testResult.console?.map(formatConsoleLine).join('\n')
            : undefined,
      });
    }
  }

  async onRunComplete() {
    if (!this.reporter || !this.startTime) {
      return;
    }

    if (this.batchMap) {
      const reporter = this.reporter;
      const startTimeIso = new Date(this.startTime).toJSON();
      const batchSize = this.batchMap.configs.length;
      const entries = Array.from(this.batchBuckets.entries());

      await runWithConcurrency(entries, REPORT_CONCURRENCY, async ([relConfig, bucket]) => {
        const result =
          bucket.failCount || bucket.testExecErrorCount
            ? 'fail'
            : bucket.passCount
              ? 'pass'
              : 'skip';
        await reporter.reportTests({
          group: {
            name: relConfig,
            type: this.testGroupType,
            startTime: startTimeIso,
            meta: {
              batched: true,
              batchSize,
              maxWorkers: this.maxWorkers,
            },
            durationMs: Math.round(bucket.totalRuntimeMs),
            result,
          },
          testRuns: bucket.testRuns,
        });
      });
      return;
    }

    if (!this.group) {
      return;
    }

    this.group.durationMs = Date.now() - this.startTime;
    this.group.result =
      this.failCount || this.testExecErrorCount ? 'fail' : this.passCount ? 'pass' : 'skip';

    await this.reporter.reportTests({
      group: this.group,
      testRuns: this.testRuns,
    });
  }
}
