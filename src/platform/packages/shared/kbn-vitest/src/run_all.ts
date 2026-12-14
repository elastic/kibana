/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { spawn } from 'node:child_process';
import Fs from 'node:fs';
import Os from 'node:os';
import Path from 'node:path';

import chalk from 'chalk';
import Table from 'cli-table3';
import getopts from 'getopts';
import { getTimeReporter } from '@kbn/ci-stats-reporter';
import { REPO_ROOT } from '@kbn/repo-info';
import { ToolingLog } from '@kbn/tooling-log';

import { isConfigCompleted, isInBuildkite, markConfigCompleted } from './buildkite_checkpoint';
import { getVitestConfigs } from './configs';
import type { SlowTestRecord, VitestCompletionSummary } from './reporters';
import { annotateConfigWithShard, parseShardAnnotation } from './shard_config';

export const VITEST_ALL_FAILURE_EXIT_CODE = 10;

const VITEST_BIN_PATH = Path.resolve(REPO_ROOT, 'node_modules/vitest/vitest.mjs');
const ESM_CONFIG_HOOK_PATH = Path.resolve(__dirname, 'kbn_esm_config_hook.mjs');
const DEFAULT_MAX_PARALLEL = 3;
const DEFAULT_BATCH_SIZE = 8;
const DEFAULT_TAIL_BUFFER_BYTES = 2 * 1024 * 1024; // Keep last 2 MiB in memory for diagnostics
const DEFAULT_RING_LOG_FILE_BYTES = 4 * 1024 * 1024; // Rotate temp log file every 4 MiB on disk
const DEFAULT_STREAM_PASSTHROUGH_BYTES = 4 * 1024 * 1024;
const DEFAULT_CONFIG_TIMEOUT_MS = 15 * 60 * 1000;
const DEFAULT_TEARDOWN_WATCHDOG_MS = 10_000;

export interface VitestBatchItem {
  configAbsPath: string;
  relConfig: string;
  checkpointKey: string;
  shard?: string;
}

export interface VitestBatchRunResult {
  items: VitestBatchItem[];
  passed: boolean;
  exitCode: number;
  durationMs: number;
  failureReason?: string;
  tailOutput: string;
  totalOutputBytes: number;
  slowTests: SlowTestRecord[];
  completionSummary?: VitestCompletionSummary;
}

/**
 * Bounded rolling tail buffer + optional ring-buffered log file writer that handles arbitrarily
 * large child output (>512 MiB) without ever overflowing a V8 JS string or filling disk.
 */
export class BoundedOutputTracker {
  private totalBytes = 0;
  private tailChunks: Buffer[] = [];
  private retainedBytes = 0;
  private overflowed = false;
  private logFileFd: number | undefined;
  private logFileBytes = 0;

  constructor(
    private readonly maxTotalBytes: number,
    private readonly maxRetainedBytes: number,
    private readonly logFilePath?: string,
    private readonly maxLogFileBytes: number = DEFAULT_RING_LOG_FILE_BYTES
  ) {
    if (this.logFilePath) {
      Fs.mkdirSync(Path.dirname(this.logFilePath), { recursive: true });
      this.logFileFd = Fs.openSync(this.logFilePath, 'w');
    }
  }

  public append(chunk: Buffer): boolean {
    this.totalBytes += chunk.length;

    if (this.logFileFd !== undefined) {
      if (this.logFileBytes + chunk.length > this.maxLogFileBytes) {
        Fs.ftruncateSync(this.logFileFd, 0);
        this.logFileBytes = 0;
      }
      const sliceToWrite =
        chunk.length > this.maxLogFileBytes
          ? chunk.subarray(chunk.length - this.maxLogFileBytes)
          : chunk;
      Fs.writeSync(this.logFileFd, sliceToWrite, 0, sliceToWrite.length, this.logFileBytes);
      this.logFileBytes += sliceToWrite.length;
    }

    if (chunk.length >= this.maxRetainedBytes) {
      this.tailChunks = [chunk.subarray(chunk.length - this.maxRetainedBytes)];
      this.retainedBytes = this.tailChunks[0].length;
    } else {
      this.tailChunks.push(chunk);
      this.retainedBytes += chunk.length;

      while (this.retainedBytes > this.maxRetainedBytes && this.tailChunks.length > 0) {
        const dropped = this.tailChunks.shift()!;
        this.retainedBytes -= dropped.length;
      }
    }

    if (Number.isFinite(this.maxTotalBytes) && this.totalBytes > this.maxTotalBytes) {
      this.overflowed = true;
    }

    return this.overflowed;
  }

  public close(): void {
    if (this.logFileFd !== undefined) {
      try {
        Fs.closeSync(this.logFileFd);
      } catch {
        // Ignore already-closed descriptor.
      }
      this.logFileFd = undefined;
    }
  }

  public getTotalBytes(): number {
    return this.totalBytes;
  }

  public hasOverflowed(): boolean {
    return this.overflowed;
  }

  public getTailText(): string {
    return Buffer.concat(this.tailChunks).toString('utf8');
  }
}

const killProcessGroup = (pid: number | undefined): void => {
  if (!pid) {
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Process already exited.
    }
  }
};

const createBatchConfigFile = (
  batchDir: string,
  batchIndex: number,
  configAbsPaths: string[]
): string => {
  const batchConfigPath = Path.join(batchDir, `vitest.batch.${batchIndex}.config.ts`);
  const helpersPath = Path.resolve(__dirname, 'create_vitest_node_config');
  const content = [
    `import { createDefaultVitestReporters, VITEST_FS_MODULE_CACHE_PATH } from ${JSON.stringify(helpersPath)};`,
    'export default {',
    '  test: {',
    `    projects: ${JSON.stringify(configAbsPaths, null, 2)},`,
    '    pool: "forks",',
    '    execArgv: ["--disallow-code-generation-from-strings"],',
    '    snapshotFormat: { escapeString: true, printBasicPrototype: true },',
    '    reporters: createDefaultVitestReporters(),',
    '    teardownTimeout: Number(process.env.VITEST_TEARDOWN_TIMEOUT_MS ?? 10000),',
    '    fsModuleCache: true,',
    '    fsModuleCachePath: VITEST_FS_MODULE_CACHE_PATH,',
    '  },',
    '};',
    '',
  ].join('\n');

  Fs.writeFileSync(batchConfigPath, content, 'utf8');
  return batchConfigPath;
};

const readJsonFile = <T>(filePath: string): T | undefined => {
  if (!Fs.existsSync(filePath)) {
    return undefined;
  }
  try {
    return JSON.parse(Fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return undefined;
  }
};

/** Evaluates child exit status, output overflow, hang watchdog, and worker completion sentinel. */
export const evaluateBatchOutcome = ({
  childExitCode,
  outputOverflowed,
  totalOutputBytes,
  maxOutputBytes,
  timedOut,
  teardownHung,
  passWithNoTests,
  summary,
}: {
  childExitCode: number;
  outputOverflowed: boolean;
  totalOutputBytes: number;
  maxOutputBytes: number;
  timedOut: boolean;
  teardownHung: boolean;
  passWithNoTests: boolean;
  summary: VitestCompletionSummary | undefined;
}): { passed: boolean; failureReason?: string } => {
  if (outputOverflowed) {
    return {
      passed: false,
      failureReason: `output limit exceeded (${totalOutputBytes} bytes > ${maxOutputBytes} bytes limit)`,
    };
  }

  if (teardownHung) {
    return {
      passed: false,
      failureReason: 'teardown hang watchdog triggered: process did not exit after tests completed',
    };
  }

  if (timedOut) {
    return {
      passed: false,
      failureReason: 'config execution timeout exceeded (runner hang watchdog triggered)',
    };
  }

  if (!summary) {
    if (childExitCode !== 0) {
      return {
        passed: false,
        failureReason: `vitest exited with code ${childExitCode} (no individual test failures parsed)`,
      };
    }
    return {
      passed: false,
      failureReason:
        'worker completion check failed: process exited 0 without writing completion sentinel (possible premature process.exit(0))',
    };
  }

  if (!summary.completed || summary.completedModules < summary.expectedModules) {
    return {
      passed: false,
      failureReason: `worker completion check failed: completed ${summary.completedModules}/${summary.expectedModules} test modules (reason=${summary.reason})`,
    };
  }

  if (summary.expectedModules === 0 && !passWithNoTests) {
    return {
      passed: false,
      failureReason: 'no test modules were executed',
    };
  }

  if (summary.failedTests > 0 || summary.moduleErrors > 0 || summary.unhandledErrors > 0) {
    return {
      passed: false,
      failureReason: `${summary.failedTests} failed test(s), ${summary.moduleErrors} module error(s), ${summary.unhandledErrors} unhandled error(s)`,
    };
  }

  if (childExitCode !== 0) {
    return {
      passed: false,
      failureReason: `vitest exited with code ${childExitCode} (no individual test failures parsed)`,
    };
  }

  return { passed: true };
};

const runVitestBatch = async ({
  items,
  batchIndex,
  batchDir,
  passWithNoTests,
  extraArgs,
  log,
}: {
  items: VitestBatchItem[];
  batchIndex: number;
  batchDir: string;
  passWithNoTests: boolean;
  extraArgs: string[];
  log: ToolingLog;
}): Promise<VitestBatchRunResult> => {
  const started = Date.now();
  const label =
    items.length === 1
      ? items[0].checkpointKey
      : `batch #${batchIndex + 1} (${items.length} configs: ${items.map((i) => i.relConfig).join(', ')})`;

  log.info(`Starting ${label}`);

  const sentinelPath = Path.join(batchDir, `completion-${batchIndex}-${Date.now()}.json`);
  const slowTestsPath = Path.join(batchDir, `slow-tests-${batchIndex}-${Date.now()}.json`);
  const ringLogPath = Path.join(batchDir, `output-${batchIndex}-${Date.now()}.log`);
  const configToPass =
    items.length === 1
      ? items[0].configAbsPath
      : createBatchConfigFile(
          batchDir,
          batchIndex,
          items.map((item) => item.configAbsPath)
        );

  const shard = items.length === 1 ? items[0].shard : undefined;
  const vitestArgs = [
    VITEST_BIN_PATH,
    'run',
    '--config',
    configToPass,
    ...(shard ? ['--shard', shard] : []),
    ...(passWithNoTests ? ['--passWithNoTests'] : []),
    ...extraArgs,
  ];

  // Unbounded streaming by default (ring-buffered to disk + 2 MiB in-memory tail);
  // callers can optionally set VITEST_MAX_OUTPUT_BYTES to enforce a hard byte ceiling.
  const maxOutputBytes = process.env.VITEST_MAX_OUTPUT_BYTES
    ? Number(process.env.VITEST_MAX_OUTPUT_BYTES)
    : Number.POSITIVE_INFINITY;
  const configTimeoutMs = Number(process.env.VITEST_CONFIG_TIMEOUT_MS ?? DEFAULT_CONFIG_TIMEOUT_MS);
  const teardownWatchdogMs = Number(
    process.env.VITEST_TEARDOWN_WATCHDOG_MS ?? DEFAULT_TEARDOWN_WATCHDOG_MS
  );
  const maxPassthroughBytes = Number(
    process.env.VITEST_PASSTHROUGH_BYTES ?? DEFAULT_STREAM_PASSTHROUGH_BYTES
  );

  const tracker = new BoundedOutputTracker(maxOutputBytes, DEFAULT_TAIL_BUFFER_BYTES, ringLogPath);
  let passthroughBytes = 0;
  let passthroughTruncatedLogged = false;
  let timedOut = false;
  let teardownHung = false;

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: process.env.NODE_ENV || 'test',
    KBN_VITEST_COMPLETION_FILE: sentinelPath,
    SLOW_TESTS_OUTPUT_PATH: slowTestsPath,
    ...(items.length === 1 ? { VITEST_CONFIG_PATH: items[0].configAbsPath } : {}),
    ...(shard ? { KBN_VITEST_SHARD: shard } : {}),
  };

  const child = spawn(process.execPath, ['--import', ESM_CONFIG_HOOK_PATH, ...vitestArgs], {
    cwd: REPO_ROOT,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: childEnv,
  });

  let teardownTimer: NodeJS.Timeout | undefined;
  let sentinelPollTimer: NodeJS.Timeout | undefined;

  const overallTimer = setTimeout(() => {
    timedOut = true;
    killProcessGroup(child.pid);
  }, configTimeoutMs);

  sentinelPollTimer = setInterval(() => {
    if (!teardownTimer && Fs.existsSync(sentinelPath)) {
      if (sentinelPollTimer) {
        clearInterval(sentinelPollTimer);
        sentinelPollTimer = undefined;
      }
      teardownTimer = setTimeout(() => {
        teardownHung = true;
        killProcessGroup(child.pid);
      }, teardownWatchdogMs);
    }
  }, 250);

  const handleChunk = (chunk: Buffer, stream: NodeJS.WriteStream) => {
    const overflowed = tracker.append(chunk);
    if (overflowed) {
      killProcessGroup(child.pid);
      return;
    }

    if (passthroughBytes < maxPassthroughBytes) {
      const remaining = maxPassthroughBytes - passthroughBytes;
      const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
      stream.write(slice);
      passthroughBytes += slice.length;
    } else if (!passthroughTruncatedLogged) {
      passthroughTruncatedLogged = true;
      log.warning(
        `[vitest_all] Output for ${label} exceeded ${maxPassthroughBytes} bytes; streaming remaining output to ring-buffered log file.`
      );
    }
  };

  child.stdout?.on('data', (chunk: Buffer) => handleChunk(chunk, process.stdout));
  child.stderr?.on('data', (chunk: Buffer) => handleChunk(chunk, process.stderr));

  const childExitCode = await new Promise<number>((resolveClose) => {
    child.on('error', () => resolveClose(1));
    child.on('close', (code, signal) => {
      if (signal) {
        resolveClose(1);
      } else {
        resolveClose(code ?? 1);
      }
    });
  });

  clearTimeout(overallTimer);
  if (teardownTimer) {
    clearTimeout(teardownTimer);
  }
  if (sentinelPollTimer) {
    clearInterval(sentinelPollTimer);
  }
  tracker.close();

  const summary = readJsonFile<VitestCompletionSummary>(sentinelPath);
  const slowTests = readJsonFile<SlowTestRecord[]>(slowTestsPath) ?? [];
  const evaluation = evaluateBatchOutcome({
    childExitCode,
    outputOverflowed: tracker.hasOverflowed(),
    totalOutputBytes: tracker.getTotalBytes(),
    maxOutputBytes,
    timedOut,
    teardownHung,
    passWithNoTests,
    summary,
  });

  const durationMs = Date.now() - started;
  const durationLabel = `${(durationMs / 1000).toFixed(1)}s`;

  if (evaluation.passed) {
    log.write(`--- ✅ ${label} (${durationLabel})`);
    if (isInBuildkite()) {
      for (const item of items) {
        await markConfigCompleted(item.checkpointKey);
      }
    }
  } else {
    log.write(`+++ ❌ ${label} (${durationLabel})`);
    log.error(`Failed ${label}: ${evaluation.failureReason ?? 'unknown error'}`);
    if (summary?.failedTestDetails.length) {
      for (const detail of summary.failedTestDetails.slice(0, 10)) {
        log.error(`  ✗ ${Path.relative(REPO_ROOT, detail.filePath)} > ${detail.fullName}`);
        log.error(`    ${detail.failureMessage.split('\n').slice(0, 6).join('\n    ')}`);
      }
    }
  }

  return {
    items,
    passed: evaluation.passed,
    exitCode: evaluation.passed ? 0 : VITEST_ALL_FAILURE_EXIT_CODE,
    durationMs,
    failureReason: evaluation.failureReason,
    tailOutput: tracker.getTailText(),
    totalOutputBytes: tracker.getTotalBytes(),
    slowTests,
    completionSummary: summary,
  };
};

/** Groups items into batches: sharded configs run solo; unsharded configs batch into Vitest `projects`. */
export const createVitestBatches = (
  items: VitestBatchItem[],
  batchSize: number
): VitestBatchItem[][] => {
  const effectiveBatchSize = Math.max(1, batchSize);
  const batches: VitestBatchItem[][] = [];
  const unsharded: VitestBatchItem[] = [];

  for (const item of items) {
    if (item.shard) {
      batches.push([item]);
    } else {
      unsharded.push(item);
    }
  }

  for (let index = 0; index < unsharded.length; index += effectiveBatchSize) {
    batches.push(unsharded.slice(index, index + effectiveBatchSize));
  }

  return batches;
};

const writeSummaryTable = (results: VitestBatchRunResult[], log: ToolingLog): void => {
  const table = new Table({
    head: ['Config', 'Status', 'Duration', 'Details'],
    style: { head: ['cyan', 'bold'], border: ['gray'] },
  });

  for (const result of results) {
    for (const item of result.items) {
      table.push([
        item.checkpointKey,
        result.passed ? chalk.green('PASS') : chalk.red('FAIL'),
        `${(result.durationMs / 1000).toFixed(1)}s`,
        result.failureReason ?? '',
      ]);
    }
  }

  log.info(`\n${table.toString()}`);

  const allSlowTests = results
    .flatMap((result) => result.slowTests)
    .sort((left, right) => right.duration - left.duration);
  if (allSlowTests.length > 0) {
    log.info(`Top slow Vitest tests (>300ms): ${allSlowTests.length} total`);
    for (const slow of allSlowTests.slice(0, 5)) {
      log.info(
        `  • ${Path.relative(REPO_ROOT, slow.filePath)} > ${slow.fullName} (${slow.duration} ms)`
      );
    }
  }
};

/**
 * Runs multiple Vitest configs using batched Vitest `projects` with `experimental.fsModuleCache`,
 * ring-buffered streaming output, worker completion checks, and teardown hang watchdogs.
 */
export const runVitestAll = async (rawArgs: string[] = process.argv.slice(2)): Promise<void> => {
  const argv = getopts(rawArgs, {
    string: ['configs', 'maxParallel', 'batchSize'],
    boolean: ['passWithNoTests', 'coverage'],
    default: {
      passWithNoTests: false,
      coverage: false,
    },
  });

  const log = new ToolingLog({ level: 'info', writeTo: process.stdout });
  const reporter = getTimeReporter(log, 'scripts/vitest_all');
  const startAll = Date.now();

  const maxParallel = Math.max(
    1,
    parseInt(
      String(argv.maxParallel || process.env.VITEST_MAX_PARALLEL || DEFAULT_MAX_PARALLEL),
      10
    )
  );
  const batchSize = Math.max(
    1,
    parseInt(String(argv.batchSize || process.env.VITEST_BATCH_SIZE || DEFAULT_BATCH_SIZE), 10)
  );
  const passWithNoTests = Boolean(argv.passWithNoTests);

  const items: VitestBatchItem[] = [];
  if (argv.configs) {
    const passedEntries = String(argv.configs)
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);

    const shardAnnotations = new Map<string, string[]>();
    const cleanPassedConfigs: string[] = [];

    for (const entry of passedEntries) {
      const { config: cleanConfig, shard } = parseShardAnnotation(entry);
      if (!cleanPassedConfigs.includes(cleanConfig)) {
        cleanPassedConfigs.push(cleanConfig);
      }
      if (shard) {
        const list = shardAnnotations.get(cleanConfig) ?? [];
        list.push(shard);
        shardAnnotations.set(cleanConfig, list);
      }
    }

    const { configsWithTests, emptyConfigs } = await getVitestConfigs(cleanPassedConfigs);
    if (configsWithTests.length === 0 && emptyConfigs.length === 0) {
      log.error('No Vitest configs found after parsing --configs');
      process.exit(1);
    }

    for (const { config: absPath } of configsWithTests) {
      const relPath = Path.relative(REPO_ROOT, absPath);
      const shards = shardAnnotations.get(relPath);
      if (shards && shards.length > 0) {
        for (const shard of shards) {
          items.push({
            configAbsPath: absPath,
            relConfig: relPath,
            checkpointKey: annotateConfigWithShard(relPath, shard),
            shard,
          });
        }
      } else {
        items.push({
          configAbsPath: absPath,
          relConfig: relPath,
          checkpointKey: relPath,
        });
      }
    }
  } else {
    const { configsWithTests, emptyConfigs } = await getVitestConfigs();
    log.info(
      `Discovered ${configsWithTests.length} Vitest config(s) with tests (${emptyConfigs.length} empty skipped).`
    );
    for (const { config: absPath } of configsWithTests) {
      const relPath = Path.relative(REPO_ROOT, absPath);
      items.push({
        configAbsPath: absPath,
        relConfig: relPath,
        checkpointKey: relPath,
      });
    }
  }

  const pendingItems: VitestBatchItem[] = [];
  for (const item of items) {
    if (isInBuildkite() && (await isConfigCompleted(item.checkpointKey))) {
      log.info(
        `[vitest-checkpoint] Skipping ${item.checkpointKey} (already completed on previous attempt)`
      );
      continue;
    }
    pendingItems.push(item);
  }

  if (pendingItems.length === 0) {
    log.success('All Vitest configs completed or skipped.');
    await reporter(startAll, 'run_all', { configCount: pendingItems.length });
    process.exit(0);
  }

  const extraArgs: string[] = [];
  if (argv.coverage === true) {
    extraArgs.push('--coverage');
  }

  const batches = createVitestBatches(pendingItems, batchSize);
  log.info(
    `Running ${pendingItems.length} Vitest config(s) across ${batches.length} batch(es) (maxParallel=${maxParallel}, batchSize=${batchSize}, fsModuleCache=true).`
  );

  const batchDir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'kbn-vitest-all-'));
  const results: VitestBatchRunResult[] = [];
  let cursor = 0;

  try {
    const workers = Array.from({ length: Math.min(maxParallel, batches.length) }, async () => {
      while (cursor < batches.length) {
        const currentIndex = cursor;
        cursor += 1;
        const batchResult = await runVitestBatch({
          items: batches[currentIndex],
          batchIndex: currentIndex,
          batchDir,
          passWithNoTests,
          extraArgs,
          log,
        });
        results.push(batchResult);
      }
    });

    await Promise.all(workers);
  } finally {
    Fs.rmSync(batchDir, { recursive: true, force: true });
  }

  writeSummaryTable(results, log);

  const failedBatches = results.filter((result) => !result.passed);
  await reporter(startAll, 'run_all', { configCount: pendingItems.length });

  if (failedBatches.length > 0) {
    log.error(`${failedBatches.length} Vitest batch(es) failed.`);
    process.exit(VITEST_ALL_FAILURE_EXIT_CODE);
  }

  log.success(`All ${pendingItems.length} Vitest config(s) passed.`);
  process.exit(0);
};
