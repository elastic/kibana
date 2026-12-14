/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'node:path';

import getopts from 'getopts';
import type { Reporter, SerializedError, TestModule } from 'vitest/node';

type VitestUserConsoleLog = Parameters<NonNullable<Reporter['onUserConsoleLog']>>[0];
import { CiStatsReporter, type CiStatsReportTestsOptions } from '@kbn/ci-stats-reporter';
import { REPO_ROOT } from '@kbn/repo-info';
import { ToolingLog } from '@kbn/tooling-log';

import { annotateConfigWithShard } from '../shard_config';
import { formatSerializedError, getAncestorTitles } from './test_case_utils';

export const DEFAULT_TEST_GROUP_TYPE_VITEST_UNIT = 'Vitest Unit Tests';

export interface CiStatsVitestReporterOptions {
  testGroupType?: string;
  configPath?: string;
  shard?: string;
}

interface ProjectReportBucket {
  reportName: string;
  startTime: number;
  passCount: number;
  failCount: number;
  execErrorCount: number;
  testRuns: CiStatsReportTestsOptions['testRuns'];
}

/**
 * Vitest reporter that sends per-config test execution timings and outcomes to CI Stats
 * under `TEST_GROUP_TYPE_VITEST_UNIT` (`"Vitest Unit Tests"`), supporting both single-config
 * runs (`--config ... [--shard i/N]`) and batched multi-project runs.
 */
export class CiStatsVitestReporter implements Reporter {
  private reporter: CiStatsReporter | undefined;
  private readonly testGroupType: string;
  private readonly explicitConfigPath?: string;
  private readonly explicitShard?: string;
  private readonly buckets = new Map<string, ProjectReportBucket>();
  private readonly logsByModule = new Map<string, string[]>();
  private runStartTime = Date.now();

  constructor(options: CiStatsVitestReporterOptions = {}) {
    this.testGroupType =
      options.testGroupType ||
      process.env.TEST_GROUP_TYPE_VITEST_UNIT ||
      DEFAULT_TEST_GROUP_TYPE_VITEST_UNIT;
    this.explicitConfigPath = options.configPath;
    this.explicitShard = options.shard;
  }

  public onTestRunStart(): void {
    const reporter = CiStatsReporter.fromEnv(
      new ToolingLog({
        level: 'info',
        writeTo: process.stdout,
      })
    );

    if (!reporter.hasBuildConfig()) {
      return;
    }

    this.reporter = reporter;
    this.runStartTime = Date.now();
    this.buckets.clear();
    this.logsByModule.clear();
  }

  public onUserConsoleLog(log: VitestUserConsoleLog): void {
    if (!this.reporter || process.env.CI_STATS_INGEST_TEST_LOGS !== 'true') {
      return;
    }
    const key = log.taskId ?? 'global';
    const entries = this.logsByModule.get(key) ?? [];
    entries.push(`console.${log.type}: ${log.content}`);
    this.logsByModule.set(key, entries);
  }

  public onTestModuleEnd(testModule: TestModule): void {
    if (!this.reporter) {
      return;
    }

    const reportName = this.resolveReportName(testModule);
    const bucket = this.getOrCreateBucket(reportName);

    const moduleErrors = testModule.errors();
    if (moduleErrors.length > 0) {
      bucket.execErrorCount += moduleErrors.length;
    }

    const relFile = Path.relative(REPO_ROOT, testModule.moduleId);
    const consoleOutput =
      process.env.CI_STATS_INGEST_TEST_LOGS === 'true'
        ? this.logsByModule.get(testModule.id)?.join('\n')
        : undefined;

    for (const testCase of testModule.children.allTests()) {
      const testResult = testCase.result();
      const diagnostic = testCase.diagnostic();
      const result: 'pass' | 'fail' | 'skip' =
        testResult.state === 'failed' ? 'fail' : testResult.state === 'passed' ? 'pass' : 'skip';

      if (result === 'fail') {
        bucket.failCount += 1;
      } else if (result === 'pass') {
        bucket.passCount += 1;
      }

      const errorText =
        testResult.state === 'failed'
          ? testResult.errors.map(formatSerializedError).join('\n\n')
          : '';

      bucket.testRuns.push({
        startTime: new Date(diagnostic?.startTime ?? this.runStartTime).toJSON(),
        durationMs: Math.round(diagnostic?.duration ?? 0),
        seq: bucket.testRuns.length + 1,
        file: relFile,
        name: testCase.name,
        result,
        suites: getAncestorTitles(testCase),
        type: 'test',
        error: errorText,
        stdout: consoleOutput,
      });
    }
  }

  public async onTestRunEnd(
    _testModules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<SerializedError>
  ): Promise<void> {
    if (!this.reporter) {
      return;
    }

    const endTime = Date.now();
    for (const bucket of this.buckets.values()) {
      const hasFailures =
        bucket.failCount > 0 || bucket.execErrorCount > 0 || unhandledErrors.length > 0;
      const result: 'pass' | 'fail' | 'skip' = hasFailures
        ? 'fail'
        : bucket.passCount > 0
          ? 'pass'
          : 'skip';

      await this.reporter.reportTests({
        group: {
          name: bucket.reportName,
          type: this.testGroupType,
          startTime: new Date(bucket.startTime).toJSON(),
          meta: {},
          durationMs: Math.max(0, endTime - bucket.startTime),
          result,
        },
        testRuns: bucket.testRuns,
      });
    }
  }

  private resolveReportName(testModule: TestModule): string {
    const argv = getopts(process.argv.slice(2));
    const shard =
      this.explicitShard ??
      (typeof argv.shard === 'string' ? argv.shard : process.env.KBN_VITEST_SHARD);

    const projectName = testModule.project.name;
    let configRelPath = this.explicitConfigPath ?? process.env.VITEST_CONFIG_PATH;

    if (!configRelPath && typeof argv.config === 'string') {
      configRelPath = argv.config;
    }

    if (projectName && projectName.includes('vitest.config.')) {
      configRelPath = projectName;
    } else if (!configRelPath && projectName) {
      configRelPath = Path.posix.join(projectName, 'vitest.config.ts');
    }

    const normalized = configRelPath
      ? Path.isAbsolute(configRelPath)
        ? Path.relative(REPO_ROOT, configRelPath)
        : configRelPath
      : 'vitest.config.ts';

    return shard ? annotateConfigWithShard(normalized, shard) : normalized;
  }

  private getOrCreateBucket(reportName: string): ProjectReportBucket {
    let bucket = this.buckets.get(reportName);
    if (!bucket) {
      bucket = {
        reportName,
        startTime: this.runStartTime,
        passCount: 0,
        failCount: 0,
        execErrorCount: 0,
        testRuns: [],
      };
      this.buckets.set(reportName, bucket);
    }
    return bucket;
  }
}
