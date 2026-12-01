/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Fs from 'node:fs';
import Path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { TestRunStatus } from '@rstest/core';

interface TestCounts {
  tests: number;
  passed: number;
  skipped: number;
  todo: number;
  snapshots: number;
}

interface JestReport {
  success: boolean;
  numTotalTests: number;
  numPassedTests: number;
  numPendingTests: number;
  numTodoTests: number;
  testResults: Array<{
    name: string;
    assertionResults: Array<{ ancestorTitles: string[]; title: string; fullName: string }>;
  }>;
  snapshot: {
    added: number;
    updated: number;
    matched: number;
    unmatched: number;
    failure: boolean;
  };
}

interface RstestReport {
  status: TestRunStatus;
  summary: {
    tests: number;
    passedTests: number;
    skippedTests: number;
    todoTests: number;
  };
  files: Array<{ testId: string }>;
  snapshot: {
    added: number;
    updated: number;
    matched: number;
    unmatched: number;
    failure: boolean;
  };
  unhandledErrors: Array<{ message: string }>;
}

const [phase, name, config, shards, testPathPattern] = process.argv.slice(2);
if (
  !['prepare', 'run'].includes(phase) ||
  !name ||
  !config ||
  !Number.isInteger(Number(shards)) ||
  Number(shards) < 1
) {
  throw new Error(
    'Usage: jest_bench.ts <prepare|run> <name> <jest config> <shards> [test pattern]'
  );
}

const candidateRoot = Fs.realpathSync(
  Path.resolve(Path.dirname(fileURLToPath(import.meta.url)), '../../..')
);
const workspace = Fs.realpathSync(process.cwd());
const isCandidate = workspace === candidateRoot;
const workDir = Path.join(candidateRoot, 'target/rstest_bench');
const metaDir = Path.join(workDir, 'jest_meta');
const resultDir = Path.join(workDir, 'results/jest_bench');
const manifestPath = Path.join(metaDir, `${name}.baseline.files.json`);
const countsPath = Path.join(metaDir, `${name}.baseline.counts.json`);
const reportPath = Path.join(resultDir, `${name}.${isCandidate ? 'rstest' : 'jest'}.json`);
const require = createRequire(import.meta.url);
const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'test' };
delete env.CI;
delete env.BUILDKITE;

const execute = (command: string, args: string[], overrides: NodeJS.ProcessEnv = {}): void => {
  const result = spawnSync(command, args, {
    cwd: workspace,
    env: { ...env, ...overrides },
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${name}: ${command} exits ${result.status ?? result.signal}`);
  }
};

const readJson = <T>(path: string): T => JSON.parse(Fs.readFileSync(path, 'utf8')) as T;
const relativeFiles = (files: string[]): string[] =>
  files
    .map((file) => {
      const relative = Path.relative(workspace, file);
      if (Path.isAbsolute(relative) || relative.startsWith(`..${Path.sep}`)) {
        throw new Error(`${name}: test file is outside the workspace: ${file}`);
      }
      return relative;
    })
    .sort();

const assertFiles = (actual: string[], expected: string[]): void => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${name}: runner test files differ from the merge-base Jest selection.`);
  }
};

const manifest = (): string[] => readJson<string[]>(manifestPath);
const testPaths = (): string[] =>
  manifest().map((file) => {
    const path = Path.join(workspace, file);
    if (!Fs.existsSync(path)) throw new Error(`${name}: selected test is missing: ${file}`);
    return path;
  });

const run = (checkCounts: boolean): TestCounts => {
  Fs.rmSync(reportPath, { force: true });
  let counts: TestCounts;
  if (isCandidate) {
    execute(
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
        BENCH_CONFIG: name,
        BENCH_RUN: name,
        BENCH_WORKERS: '1',
        BENCH_POOL: 'forks',
        BENCH_ISOLATE: 'false',
        BENCH_JSON_REPORT: reportPath,
      }
    );
    const report = readJson<RstestReport>(reportPath);
    if (
      report.status !== 'passed' ||
      report.unhandledErrors.length > 0 ||
      report.snapshot.failure ||
      report.snapshot.added > 0 ||
      report.snapshot.updated > 0 ||
      report.snapshot.unmatched > 0
    ) {
      throw new Error(`${name}: Rstest failed or changed snapshot assertions. See ${reportPath}`);
    }
    assertFiles(relativeFiles(report.files.map(({ testId }) => fileURLToPath(testId))), manifest());
    counts = {
      tests: report.summary.tests,
      passed: report.summary.passedTests,
      skipped: report.summary.skippedTests,
      todo: report.summary.todoTests,
      snapshots: report.snapshot.matched,
    };
  } else {
    execute(process.execPath, [
      'scripts/jest',
      '--config',
      config,
      '--runInBand',
      '--ci',
      '--runTestsByPath',
      ...testPaths(),
      '--json',
      `--outputFile=${reportPath}`,
    ]);
    const report = readJson<JestReport>(reportPath);
    if (
      !report.success ||
      report.snapshot.failure ||
      report.snapshot.added > 0 ||
      report.snapshot.updated > 0 ||
      report.snapshot.unmatched > 0
    ) {
      throw new Error(`${name}: Jest failed or changed snapshot assertions. See ${reportPath}`);
    }
    assertFiles(relativeFiles(report.testResults.map(({ name: file }) => file)), manifest());
    counts = {
      tests: report.numTotalTests,
      passed: report.numPassedTests,
      skipped: report.numPendingTests,
      todo: report.numTodoTests,
      snapshots: report.snapshot.matched,
    };
  }

  if (counts.tests < 1 || !Object.values(counts).every(Number.isInteger)) {
    throw new Error(`${name}: runner did not report valid test totals. See ${reportPath}`);
  }
  if (checkCounts && JSON.stringify(counts) !== JSON.stringify(readJson<TestCounts>(countsPath))) {
    throw new Error(`${name}: test totals differ from merge-base Jest. See ${reportPath}`);
  }
  process.stdout.write(`${name}: ${isCandidate ? 'Rstest' : 'Jest'} ${JSON.stringify(counts)}\n`);
  return counts;
};

Fs.mkdirSync(metaDir, { recursive: true });
Fs.mkdirSync(resultDir, { recursive: true });

if (phase === 'prepare') {
  if (isCandidate) {
    const files = testPaths();
    const filesPath = Path.join(metaDir, `${name}.selected.files.txt`);
    Fs.writeFileSync(filesPath, `${files.join('\n')}\n`);
    execute('bash', ['src/dev/rstest_bench/run_config.sh', name], {
      MODES: '',
      BENCH_JEST_CONFIG: config,
      BENCH_TEST_FILES: filesPath,
    });
    const snapshots = Path.join(workDir, 'snaps', name);
    Fs.rmSync(snapshots, { recursive: true, force: true });
    const baseline = readJson<JestReport>(Path.join(resultDir, `${name}.jest.json`));
    for (const file of files) {
      const source = Path.join(Path.dirname(file), '__snapshots__', `${Path.basename(file)}.snap`);
      if (!Fs.existsSync(source)) continue;
      const relative = Path.relative(workspace, file);
      const titles = baseline.testResults
        .find(({ name: path }) => path.endsWith(`${Path.sep}${relative}`))
        ?.assertionResults.map(({ ancestorTitles, title, fullName }) => ({
          from: fullName,
          to: [...ancestorTitles, title].join(' > '),
        }))
        .sort((left, right) => right.from.length - left.from.length);
      const entries = Object.entries(require(source) as Record<string, string>).map(
        ([key, value]) => {
          const title = titles?.find(
            ({ from }) => key.startsWith(`${from} `) || key.startsWith(`${from}:`)
          );
          const targetKey = title ? `${title.to}${key.slice(title.from.length)}` : key;
          return `exports[${JSON.stringify(targetKey)}] = ${JSON.stringify(value)};`;
        }
      );
      const target = Path.join(snapshots, `${relative}.snap`);
      Fs.mkdirSync(Path.dirname(target), { recursive: true });
      Fs.writeFileSync(
        target,
        `${Fs.readFileSync(source, 'utf8').split('\n')[0]}\n\n${entries.join('\n')}\n`
      );
    }
    run(true);
  } else {
    const result = spawnSync(
      process.execPath,
      [
        'scripts/jest',
        '--config',
        config,
        '--listTests',
        `--shard=1/${shards}`,
        ...(testPathPattern ? ['--testPathPattern', testPathPattern] : []),
      ],
      { cwd: workspace, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
    );
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error(`${name}: Jest test discovery failed: ${result.stderr}`);
    const files = relativeFiles(result.stdout.split('\n').filter((line) => Path.isAbsolute(line)));
    if (files.length === 0) throw new Error(`${name}: Jest selected no test files.`);
    Fs.writeFileSync(manifestPath, JSON.stringify(files));
    execute(process.execPath, ['scripts/jest', '--config', config, '--clearCache']);
    Fs.writeFileSync(countsPath, JSON.stringify(run(false)));
  }
} else {
  run(true);
}
