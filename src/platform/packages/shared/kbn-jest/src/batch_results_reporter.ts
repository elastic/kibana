/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { readFileSync, writeFileSync } from 'fs';
import type { Config } from '@jest/types';
import type { Test, TestResult } from '@jest/reporters';
import { BaseReporter } from '@jest/reporters';
import type {
  BatchConfigOutcome,
  BatchFailedTest,
  BatchProjectsMap,
  BatchResultsFile,
} from './batch_projects';
import { resolveConfigForTestFile } from './batch_projects';

interface BatchResultsReporterOptions {
  mapPath: string;
  resultsPath: string;
}

interface ConfigBucket {
  durationMs: number;
  hasFailure: boolean;
  failedTests: BatchFailedTest[];
}

/**
 * Jest reporter for batched `--projects` runs that records per-config pass/fail status,
 * failure details, and duration so `scripts/jest_all` preserves per-config reporting and
 * Buildkite checkpoints.
 */
// eslint-disable-next-line import/no-default-export
export default class BatchResultsReporter extends BaseReporter {
  private readonly resultsPath: string;
  private readonly map: BatchProjectsMap;
  private readonly buckets = new Map<string, ConfigBucket>();

  constructor(_globalConfig: Config.GlobalConfig, options: BatchResultsReporterOptions) {
    super();
    this.resultsPath = options.resultsPath;
    this.map = JSON.parse(readFileSync(options.mapPath, 'utf8')) as BatchProjectsMap;

    for (const relConfig of this.map.configs) {
      this.buckets.set(relConfig, {
        durationMs: 0,
        hasFailure: false,
        failedTests: [],
      });
    }
  }

  onTestFileResult(_test: Test, testResult: TestResult): void {
    const relConfig = resolveConfigForTestFile(testResult.testFilePath, this.map);
    if (!relConfig) {
      return;
    }

    let bucket = this.buckets.get(relConfig);
    if (!bucket) {
      bucket = { durationMs: 0, hasFailure: false, failedTests: [] };
      this.buckets.set(relConfig, bucket);
    }

    const runtime = testResult.perfStats?.runtime;
    if (typeof runtime === 'number' && runtime > 0) {
      bucket.durationMs += runtime;
    }

    if (testResult.testExecError || testResult.numFailingTests > 0) {
      bucket.hasFailure = true;
    }

    for (const assertion of testResult.testResults) {
      if (assertion.status === 'failed') {
        bucket.hasFailure = true;
        bucket.failedTests.push({
          fullName: [...assertion.ancestorTitles, assertion.title].join(' › '),
          filePath: testResult.testFilePath,
          failureMessage: (assertion.failureMessages[0] || '').trim().substring(0, 200),
        });
      }
    }

    if (testResult.testExecError && testResult.numFailingTests === 0) {
      bucket.failedTests.push({
        fullName: 'Test suite failed to run',
        filePath: testResult.testFilePath,
        failureMessage: (testResult.failureMessage || String(testResult.testExecError))
          .trim()
          .substring(0, 200),
      });
    }
  }

  onRunComplete(): void {
    const outcomes: BatchConfigOutcome[] = [];
    for (const relConfig of this.map.configs) {
      const bucket = this.buckets.get(relConfig);
      outcomes.push({
        config: relConfig,
        code: bucket?.hasFailure ? 1 : 0,
        durationMs: Math.round(bucket?.durationMs ?? 0),
        failedTests: bucket?.failedTests ?? [],
      });
    }

    const payload: BatchResultsFile = { outcomes };
    writeFileSync(this.resultsPath, JSON.stringify(payload), 'utf8');
  }
}
