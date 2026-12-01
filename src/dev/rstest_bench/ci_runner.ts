/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import Path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEmptyTestResult } from '@jest/test-result';
import type { AssertionResult, TestResult } from '@jest/test-result';
import { CallbackTestRunner } from 'jest-runner';
import type {
  Config,
  OnTestFailure,
  OnTestStart,
  OnTestSuccess,
  Test,
  TestWatcher,
} from 'jest-runner';
import { buildSnapshotResolver, SnapshotState } from 'jest-snapshot';
import { extract, parse } from 'jest-docblock';
import type { TestFileResult as ReportedRstestFileResult, TestRunStatus } from '@rstest/core';
import { REPO_ROOT } from '@kbn/repo-info';

type RstestFileResult = Omit<
  ReportedRstestFileResult,
  'relativeTestPath' | 'results' | 'summary'
> & {
  results: Array<Omit<ReportedRstestFileResult['results'][number], 'relativeTestPath'>>;
};

interface NativeReport {
  status: TestRunStatus;
  files: RstestFileResult[];
  unhandledErrors: Array<{ message: string; stack?: string }>;
}

const formatErrors = (errors: RstestFileResult['errors']): string[] =>
  (errors ?? []).map(({ message, stack, diff }) =>
    [stack || message, diff].filter(Boolean).join('\n')
  );

const convertResult = async (
  file: RstestFileResult,
  path: string,
  config: Config.ProjectConfig
): Promise<TestResult> => {
  const result = createEmptyTestResult();
  result.testFilePath = path;
  result.testResults = file.results.map((test): AssertionResult => ({
    ancestorTitles: test.parentNames ?? [],
    duration: test.duration,
    failureDetails: test.errors ?? [],
    failureMessages: formatErrors(test.errors),
    fullName: [...(test.parentNames ?? []), test.name].join(' '),
    invocations: (test.retryCount ?? 0) + 1,
    location: null,
    numPassingAsserts: 0,
    status: test.status === 'skipped' ? 'pending' : test.status,
    title: test.name,
  }));
  result.numPassingTests = result.testResults.filter(({ status }) => status === 'passed').length;
  result.numFailingTests = result.testResults.filter(({ status }) => status === 'failed').length;
  result.numPendingTests = result.testResults.filter(({ status }) => status === 'pending').length;
  result.numTodoTests = result.testResults.filter(({ status }) => status === 'todo').length;
  result.skipped = file.status === 'skipped' || file.status === 'todo';
  const errors = formatErrors(file.errors);
  if (file.status === 'failed' && !result.numFailingTests) {
    result.testExecError = {
      message: errors.join('\n') || 'Rstest failed while loading this file.',
      stack: errors.join('\n'),
    };
  }
  result.failureMessage = [
    ...errors,
    ...result.testResults.flatMap(({ failureMessages }) => failureMessages),
  ].join('\n');
  const duration = file.duration ?? 0;
  result.perfStats = {
    start: Date.now() - duration,
    end: Date.now(),
    runtime: duration,
    slow: false,
  };
  if (file.snapshotResult) result.snapshot = file.snapshotResult;
  const uncheckedTests = result.testResults.filter(
    ({ status }) => status === 'pending' || status === 'failed'
  );
  if (result.snapshot.uncheckedKeys.length && uncheckedTests.length) {
    const resolver = await buildSnapshotResolver(config);
    const state = new SnapshotState(resolver.resolveSnapshotPath(path), {
      updateSnapshot: 'none',
      snapshotFormat: config.snapshotFormat,
      rootDir: config.rootDir,
    });
    for (const { fullName } of uncheckedTests) state.markSnapshotsAsCheckedForTest(fullName);
    const unchecked = new Set(state.getUncheckedKeys());
    result.snapshot.uncheckedKeys = result.snapshot.uncheckedKeys.filter((key) =>
      unchecked.has(key)
    );
    result.snapshot.unchecked = result.snapshot.uncheckedKeys.length;
  }
  return result;
};

class RstestCiRunner extends CallbackTestRunner {
  readonly isSerial = true;

  async runTests(
    tests: Test[],
    watcher: TestWatcher,
    onStart: OnTestStart,
    onResult: OnTestSuccess,
    onFailure: OnTestFailure
  ): Promise<void> {
    const projects = new Map<string, { tests: Test[]; config: Config.ProjectConfig }>();
    for (const test of tests) {
      try {
        const config = test.context.config;
        const pragmas = parse(extract(await fs.readFile(test.path, 'utf8')));
        const environment = pragmas['jest-environment'];
        if (Array.isArray(environment)) {
          throw new Error(`Multiple Jest environment annotations in ${test.path}`);
        }
        if (environment && environment !== 'node' && environment !== 'jsdom') {
          throw new Error(`Rstest CI does not support Jest environment ${environment}`);
        }
        const options = pragmas['jest-environment-options'];
        const effectiveConfig: Config.ProjectConfig = {
          ...config,
          testEnvironment: environment
            ? require.resolve(`jest-environment-${environment}`)
            : config.testEnvironment,
          testEnvironmentOptions:
            typeof options === 'string'
              ? { ...config.testEnvironmentOptions, ...JSON.parse(options) }
              : config.testEnvironmentOptions,
        };
        const key = JSON.stringify(effectiveConfig);
        const project = projects.get(key) ?? { tests: [], config: effectiveConfig };
        project.tests.push(test);
        projects.set(key, project);
      } catch (error) {
        const failure = error instanceof Error ? error : new Error(String(error));
        await onStart(test);
        await onFailure(test, { message: failure.message, stack: failure.stack });
      }
    }
    for (const { tests: project, config } of projects.values()) {
      if (watcher.isInterrupted()) return;
      for (const test of project) await onStart(test);
      let files: Map<string, RstestFileResult>;
      try {
        files = await this.runProject(project, config, watcher);
      } catch (error) {
        const failure = error instanceof Error ? error : new Error(String(error));
        for (const test of project) {
          await onFailure(test, { message: failure.message, stack: failure.stack });
        }
        continue;
      }
      for (const test of project) {
        if (watcher.isInterrupted()) return;
        const file = files.get(test.path);
        if (!file) {
          await onFailure(test, {
            message: `Rstest did not execute selected file: ${test.path}`,
            stack: undefined,
          });
          continue;
        }
        await onResult(test, await convertResult(file, test.path, config));
      }
    }
  }

  private async runProject(
    tests: Test[],
    config: Config.ProjectConfig,
    watcher: TestWatcher
  ): Promise<Map<string, RstestFileResult>> {
    if (!/[\\/]jest-environment-(node|jsdom)[\\/]/.test(config.testEnvironment)) {
      throw new Error(`Rstest CI does not support Jest environment ${config.testEnvironment}`);
    }
    if (this._globalConfig.bail) {
      throw new Error('Rstest CI does not support Jest suite-count bail.');
    }
    if (Object.hasOwn(config.testEnvironmentOptions, 'customExportConditions')) {
      throw new Error('Rstest CI does not support Jest customExportConditions.');
    }
    structuredClone(config.testEnvironmentOptions);
    // Rstest does not use Jest's generated seed, which changes on every invocation.
    const metadata = {
      configs: [config],
      globalConfig: { ...this._globalConfig, seed: undefined },
    };
    const fileManifest = `${tests.map(({ path }) => path).join('\n')}\n`;
    const name = `ci-${createHash('sha256')
      .update(JSON.stringify(metadata))
      .update(fileManifest)
      .digest('hex')
      .slice(0, 20)}`;
    const work = Path.join(REPO_ROOT, 'target/rstest_bench');
    const meta = Path.join(work, 'jest_meta');
    const reportPath = Path.join(work, 'results', `${name}.json`);
    const snaps = Path.join(work, 'snaps', name);
    await fs.mkdir(meta, { recursive: true });
    await fs.mkdir(Path.dirname(reportPath), { recursive: true });
    await fs.rm(reportPath, { force: true });
    await fs.rm(snaps, { recursive: true, force: true });
    await fs.writeFile(Path.join(meta, `${name}.config.json`), JSON.stringify(metadata));
    await fs.writeFile(Path.join(meta, `${name}.files.txt`), fileManifest);
    const snapshots = await buildSnapshotResolver(config);
    for (const test of tests) {
      const source = snapshots.resolveSnapshotPath(test.path);
      const destination = Path.join(snaps, `${Path.relative(REPO_ROOT, test.path)}.snap`);
      try {
        await fs.mkdir(Path.dirname(destination), { recursive: true });
        await fs.copyFile(source, destination);
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      }
    }
    process.stdout.write(
      `Rstest executes ${tests.length} selected files with Jest CI orchestration.\n`
    );
    const code = await new Promise<number>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          'node_modules/@rstest/core/bin/rstest.js',
          'run',
          '--no-update',
          '--config-loader',
          'jiti',
          '-c',
          'src/dev/rstest_bench/rstest.config.ts',
        ],
        {
          cwd: REPO_ROOT,
          stdio: 'inherit',
          env: {
            ...process.env,
            BENCH_CONFIG: name,
            BENCH_RUN: name,
            BENCH_WORKERS: '1',
            BENCH_POOL: 'forks',
            BENCH_ISOLATE: 'false',
            BENCH_JSON_REPORT: reportPath,
            KBN_RSTEST_JEST_COMPAT: '1',
          },
        }
      );
      const unsubscribe = watcher.on('change', ({ interrupted }) => {
        if (interrupted) child.kill('SIGTERM');
      });
      child.on('error', (error) => {
        unsubscribe();
        reject(error);
      });
      child.on('exit', (exitCode) => {
        unsubscribe();
        resolve(exitCode ?? 1);
      });
    });
    const report = JSON.parse(await fs.readFile(reportPath, 'utf8')) as NativeReport;
    if (report.unhandledErrors.length) {
      throw new Error(
        report.unhandledErrors.map(({ stack, message }) => stack || message).join('\n')
      );
    }
    const files = new Map(report.files.map((file) => [fileURLToPath(file.testId), file]));
    if (files.size !== tests.length || tests.some(({ path }) => !files.has(path))) {
      throw new Error('Rstest executed a different set of files than Jest selected.');
    }
    if (
      (code !== 0 || report.status !== 'passed') &&
      report.files.every(({ status }) => status !== 'failed')
    ) {
      throw new Error(
        `Rstest exits ${code} with status ${report.status} without a reported file failure.`
      );
    }
    if (
      report.files.some(({ snapshotResult }) => snapshotResult?.added || snapshotResult?.updated)
    ) {
      throw new Error('Rstest adds or updates snapshot assertions with snapshot updates disabled.');
    }
    return files;
  }
}

module.exports = RstestCiRunner;
