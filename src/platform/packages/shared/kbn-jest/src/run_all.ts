/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import getopts from 'getopts';
import { promises as fs } from 'fs';
import { relative } from 'path';
import { spawn } from 'child_process';
import Table from 'cli-table3';
import chalk from 'chalk';
import { ToolingLog } from '@kbn/tooling-log';
import { REPO_ROOT } from '@kbn/repo-info';
import { getTimeReporter } from '@kbn/ci-stats-reporter';
import { tmpdir } from 'os';
import { getJestConfigs } from './configs/get_jest_configs';
import { isInBuildkite, markConfigCompleted, isConfigCompleted } from './buildkite_checkpoint';
import { parseShardAnnotation, annotateConfigWithShard } from './shard_config';
import type { BatchProjectsMap, BatchResultsFile } from './batch_projects';
import {
  BATCH_PROJECTS_MAP_ENV,
  SKIP_CHECKPOINT_ENV,
  createProjectsBatchConfig,
  parseBatchOptions,
  partitionBatchableConfigs,
  resolveConfigForTestFile,
} from './batch_projects';

interface JestConfigResult {
  config: string;
  code: number;
  durationMs: number;
  slowTestsFile?: string;
  slowTestCount?: number;
  failedTests?: FailedTest[];
}

interface SlowTest {
  duration: number;
  fullName: string;
  filePath: string;
}

interface FailedTest {
  fullName: string;
  filePath: string;
  failureMessage: string;
}

const CHECKPOINT_CONCURRENCY = 8;

async function markCheckpointsWithConcurrency(relConfigs: string[]): Promise<void> {
  let index = 0;
  const runners = Array.from(
    { length: Math.min(CHECKPOINT_CONCURRENCY, relConfigs.length) },
    async () => {
      while (index < relConfigs.length) {
        const relConfig = relConfigs[index++];
        await markConfigCompleted(relConfig);
      }
    }
  );
  await Promise.all(runners);
}

// Run multiple Jest configs in parallel, batching eligible unit configs into Jest `--projects`
// processes to amortize per-process startup overhead while keeping sharded/integration/nested-
// project configs standalone.
//
// Flags:
//   --configs       Comma-separated list of jest config file paths (optional, if not passed, all configs in the repo will be run)
//   --maxParallel   Maximum concurrent Jest worker slots (optional, defaults to env JEST_MAX_PARALLEL or 3)
export async function runJestAll() {
  const argv = getopts(process.argv.slice(2), {
    string: ['configs', 'maxParallel'],
    alias: {},
    default: {},
  });

  const log = new ToolingLog({ level: 'info', writeTo: process.stdout });
  const reporter = getTimeReporter(log, 'scripts/jest_all');
  const startAll = Date.now();

  const configsArg: string | undefined = argv.configs;
  const maxParallelRaw: string | undefined = argv.maxParallel || process.env.JEST_MAX_PARALLEL;
  const maxParallel = Math.max(1, parseInt(maxParallelRaw || '3', 10));
  let configs: string[] = [];
  const testFilesByConfig = new Map<string, string[]>();

  let hasAnyConfigs = false;

  if (configsArg) {
    const passedConfigs = configsArg
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean);

    // CI path: configs may have shard annotations (e.g., config.js||shard=1/2).
    // Strip annotations before passing to getJestConfigs, then re-annotate.
    const shardAnnotations = new Map<string, string[]>(); // cleanRelPath -> ['1/2', '2/2']
    const cleanPassedConfigs: string[] = [];

    for (const entry of passedConfigs) {
      const { config: cleanConfig, shard } = parseShardAnnotation(entry);
      if (!cleanPassedConfigs.includes(cleanConfig)) {
        cleanPassedConfigs.push(cleanConfig);
      }
      if (shard) {
        const shards = shardAnnotations.get(cleanConfig) || [];
        shards.push(shard);
        shardAnnotations.set(cleanConfig, shards);
      }
    }

    const { configsWithTests, emptyConfigs } = await getJestConfigs(cleanPassedConfigs);

    writeConfigDiscoverySummary(cleanPassedConfigs, configsWithTests, emptyConfigs, log);

    hasAnyConfigs = Boolean(configsWithTests.length || emptyConfigs.length);

    // Re-expand configs with their shard annotations from CI.
    // On CI, annotations are pre-embedded by pick_test_group_run_order.ts.
    // Locally (no annotations), configs run without sharding.
    for (const { config: absPath, testFiles } of configsWithTests) {
      testFilesByConfig.set(absPath, testFiles);
      const relPath = relative(REPO_ROOT, absPath);
      const shards = shardAnnotations.get(relPath);
      if (shards && shards.length > 0) {
        // CI path: use the explicit annotations provided upstream
        for (const shard of shards) {
          configs.push(annotateConfigWithShard(absPath, shard));
        }
      } else {
        configs.push(absPath);
      }
    }
  } else {
    log.info('--configs flag is not passed. Finding and running all configs in the repo.');

    const { configsWithTests, emptyConfigs } = await getJestConfigs();

    for (const { config: absPath, testFiles } of configsWithTests) {
      testFilesByConfig.set(absPath, testFiles);
    }

    const rawConfigs = configsWithTests.map((c) => c.config);

    hasAnyConfigs = Boolean(rawConfigs.length);

    log.info(
      `Found ${rawConfigs.length} configs to run. Found ${emptyConfigs.length} configs with no tests. Skipping them.`
    );

    // Locally, run all discovered configs without auto-sharding.
    // Sharding is only applied on CI via pick_test_group_run_order.ts annotations.
    configs = rawConfigs;
  }

  log.info(
    `Launching up to ${maxParallel} parallel Jest config processes (forcing --runInBand per process).`
  );

  if (!hasAnyConfigs) {
    log.error('No configs found after parsing --configs');
    process.exit(1);
  }

  const results = configs.length
    ? await runConfigs(configs, maxParallel, log, testFilesByConfig)
    : [];

  const hasFailures = results.some((r) => r.code !== 0);
  const globalExit = hasFailures ? 10 : 0;

  const totalMs = Date.now() - startAll;

  reporter(startAll, 'total', {
    success: globalExit === 0,
    testFiles: results.map((r) => relative(process.cwd(), r.config)),
  });

  log.write('+++ Combined Jest run summary\n');

  await writeSummary(results, log, totalMs);

  // Dedicated failure summary as the very last thing in the log — easy to spot
  const failedResults = results.filter((r) => r.code !== 0);
  if (failedResults.length > 0) {
    writeFailureSummary(failedResults, log);
  }

  process.exit(globalExit);
}

async function runConfigs(
  allConfigs: string[],
  maxParallel: number,
  log: ToolingLog,
  testFilesByConfig: Map<string, string[]>
): Promise<JestConfigResult[]> {
  const skippedResults: JestConfigResult[] = [];
  let configs = allConfigs;

  // In Buildkite, skip configs already completed on a previous attempt (checkpoint resume)
  if (isInBuildkite()) {
    log.info(
      `[jest-checkpoint] Checking ${allConfigs.length} configs for prior completion (step=${
        process.env.BUILDKITE_STEP_ID || ''
      }, job=${process.env.BUILDKITE_PARALLEL_JOB || '0'}, retry=${
        process.env.BUILDKITE_RETRY_COUNT || '0'
      })`
    );

    const completionStatus = await Promise.all(
      allConfigs.map(async (config) => {
        // Use relative path for checkpoint key so it's stable across different CI agents
        const relConfig = relative(REPO_ROOT, config);
        const completed = await isConfigCompleted(relConfig);
        log.info(`[jest-checkpoint]   ${completed ? 'SKIP' : 'RUN '} ${relConfig}`);
        return { config, completed };
      })
    );

    const skipped = completionStatus.filter((c) => c.completed);
    configs = completionStatus.filter((c) => !c.completed).map((c) => c.config);

    for (const { config } of skipped) {
      skippedResults.push({ config, code: 0, durationMs: 0 });
    }

    if (skipped.length > 0) {
      log.info(
        `[jest-checkpoint] Resumed: skipped ${skipped.length} already-completed, ${configs.length} remaining`
      );
    } else {
      log.info(
        `[jest-checkpoint] No prior checkpoints found, running all ${configs.length} configs`
      );
    }
  }

  if (configs.length === 0) {
    return skippedResults;
  }

  const { standalone, batches } = await partitionBatchableConfigs(
    configs,
    maxParallel,
    parseBatchOptions()
  );

  if (batches.length > 0) {
    const batchedCount = batches.reduce((sum, b) => sum + b.length, 0);
    log.info(
      `Batching ${batchedCount} unit configs into ${batches.length} Jest --projects batch${
        batches.length > 1 ? 'es' : ''
      } (${standalone.length} standalone).`
    );
  }

  const results: JestConfigResult[] = [];
  let activeSlots = 0;
  let activeBatches = 0;
  let standaloneIndex = 0;
  let batchIndex = 0;

  // Staggered warmup: start 1 process to populate the shared Jest transform
  // cache (data/jest-cache) with common imports (EUI, React, etc.) before
  // launching the remaining processes. This avoids redundant cold compilations
  // when multiple processes start simultaneously with an empty cache.
  // Off unless JEST_WARMUP_DELAY_MS is set: SWC fills a cold cache in seconds, so the idle
  // processes cost more than the duplicate compilations they avoid.
  const warmupDelayMs = parseInt(process.env.JEST_WARMUP_DELAY_MS || '0', 10);
  const useWarmup = maxParallel > 1 && standalone.length > 1 && warmupDelayMs > 0;
  let warmupComplete = !useWarmup;

  const slowTestsDir = `${tmpdir()}/kibana-jest-slow-tests`;
  await fs.mkdir(slowTestsDir, { recursive: true });

  await new Promise<void>((resolveAll) => {
    const wallStart = Date.now();
    const minBatchWorkers = Math.ceil(maxParallel / 2);

    // Periodic heartbeat so CI logs show progress even when no config has finished yet
    const heartbeat = setInterval(() => {
      const elapsedSec = Math.round((Date.now() - wallStart) / 1000);
      const min = Math.floor(elapsedSec / 60);
      const sec = elapsedSec % 60;
      const queuedConfigs =
        standalone.length -
        standaloneIndex +
        batches.slice(batchIndex).reduce((sum, b) => sum + b.length, 0);
      log.info(
        `[jest-progress] ${activeSlots} active slot(s), ${results.length} completed, ${queuedConfigs} queued (elapsed ${min}m ${sec}s)`
      );
    }, 60_000);
    heartbeat.unref(); // don't keep the process alive just for the timer

    let warmupTimer: ReturnType<typeof setTimeout> | undefined;

    const checkDoneOrLaunch = () => {
      if (
        standaloneIndex >= standalone.length &&
        batchIndex >= batches.length &&
        activeSlots === 0
      ) {
        clearInterval(heartbeat);
        resolveAll();
        return;
      }
      launchNext();
    };

    const launchBatch = (batchConfigs: string[], currentBatchNumber: number, workers: number) => {
      const start = Date.now();
      const slowTestsFile = `${slowTestsDir}/slow-tests-batch-${currentBatchNumber}-${Date.now()}.json`;

      log.info(
        `Starting Jest --projects batch ${currentBatchNumber}/${batches.length} (${batchConfigs.length} configs, --maxWorkers=${workers})`
      );

      createProjectsBatchConfig(batchConfigs, testFilesByConfig, currentBatchNumber)
        .then((batchConfig) => {
          const args = [
            'scripts/jest',
            '--config',
            batchConfig.configPath,
            `--maxWorkers=${workers}`,
            '--coverage=false',
            '--passWithNoTests',
          ];

          const proc = spawn(process.execPath, args, {
            env: {
              ...process.env,
              SLOW_TESTS_OUTPUT_PATH: slowTestsFile,
              [BATCH_PROJECTS_MAP_ENV]: batchConfig.mapPath,
              [SKIP_CHECKPOINT_ENV]: 'true',
            },
            stdio: ['ignore', 'pipe', 'pipe'],
          });

          let buffer = '';
          let stdoutEnded = false;
          let stderrEnded = false;

          proc.stdout.on('data', (d) => {
            buffer += d.toString();
          });
          proc.stderr.on('data', (d) => {
            buffer += d.toString();
          });
          proc.stdout.on('end', () => {
            stdoutEnded = true;
          });
          proc.stderr.on('end', () => {
            stderrEnded = true;
          });

          proc.on('exit', (c) => {
            const DRAIN_TIMEOUT_MS = 3_000;
            let settled = false;

            const onReady = async () => {
              if (settled) return;
              settled = true;

              const exitCode = c == null ? 1 : c;
              const wallDurationMs = Date.now() - start;
              const cleanBuffer = buffer.replace(/\x1b\[[0-9;]*m/g, '');

              let batchResults: BatchResultsFile | undefined;
              try {
                const raw = await fs.readFile(batchConfig.resultsPath, 'utf8');
                batchResults = JSON.parse(raw) as BatchResultsFile;
              } catch {
                // Batch process exited before writing per-config outcomes.
              }

              const slowCountByRelConfig = new Map<string, number>();
              try {
                const [rawSlow, rawMap] = await Promise.all([
                  fs.readFile(slowTestsFile, 'utf8'),
                  fs.readFile(batchConfig.mapPath, 'utf8'),
                ]);
                const slowTests = JSON.parse(rawSlow) as SlowTest[];
                const batchMap = JSON.parse(rawMap) as BatchProjectsMap;
                for (const st of slowTests) {
                  const relCfg = resolveConfigForTestFile(st.filePath, batchMap);
                  if (relCfg) {
                    slowCountByRelConfig.set(relCfg, (slowCountByRelConfig.get(relCfg) ?? 0) + 1);
                  }
                }
              } catch {
                // Slow tests file is optional (only written when slow tests exist).
              }

              const outcomeByRelConfig = new Map(
                (batchResults?.outcomes ?? []).map((o) => [o.config, o])
              );
              const anyReportedFailure = (batchResults?.outcomes ?? []).some((o) => o.code !== 0);
              const fallbackFailedTests =
                exitCode !== 0 && !anyReportedFailure ? parseFailedTests(cleanBuffer) : [];

              const batchConfigResults: JestConfigResult[] = [];
              const passedRelConfigs: string[] = [];

              for (const absConfig of batchConfigs) {
                const relConfig = relative(REPO_ROOT, absConfig);
                const outcome = outcomeByRelConfig.get(relConfig);
                if (outcome && (exitCode === 0 || anyReportedFailure)) {
                  batchConfigResults.push({
                    config: absConfig,
                    code: outcome.code,
                    durationMs: outcome.durationMs,
                    slowTestCount: slowCountByRelConfig.get(relConfig) ?? 0,
                    failedTests: outcome.failedTests,
                  });
                  if (outcome.code === 0) {
                    passedRelConfigs.push(relConfig);
                  }
                } else {
                  batchConfigResults.push({
                    config: absConfig,
                    code: exitCode === 0 ? 0 : exitCode,
                    durationMs:
                      outcome?.durationMs ?? Math.round(wallDurationMs / batchConfigs.length),
                    slowTestCount: slowCountByRelConfig.get(relConfig) ?? 0,
                    failedTests: outcome?.failedTests?.length
                      ? outcome.failedTests
                      : fallbackFailedTests,
                  });
                  if (exitCode === 0) {
                    passedRelConfigs.push(relConfig);
                  }
                }
              }

              results.push(...batchConfigResults);

              const failedCount = batchConfigResults.filter((r) => r.code !== 0).length;
              const sec = Math.round(wallDurationMs / 1000);
              if (failedCount === 0 && exitCode === 0) {
                log.write(
                  `--- ✅ Jest --projects batch ${currentBatchNumber}/${batches.length} (${batchConfigs.length} configs, ${sec}s)\n`
                );
              } else {
                log.write(
                  `+++ ❌ Jest --projects batch ${currentBatchNumber}/${batches.length} (${failedCount}/${batchConfigs.length} failed, ${sec}s) - FAILED\n`
                );
              }
              log.write(buffer + '\n');

              if (isInBuildkite() && passedRelConfigs.length > 0) {
                log.info(
                  `[jest-checkpoint] Marking ${passedRelConfigs.length} completed configs from batch ${currentBatchNumber}`
                );
                await markCheckpointsWithConcurrency(passedRelConfigs);
              }

              await batchConfig.cleanup();

              const remaining = configs.length - results.length;
              log.info(`Configs left: ${remaining}`);

              activeSlots -= workers;
              activeBatches -= 1;
              checkDoneOrLaunch();
            };

            if (stdoutEnded && stderrEnded) {
              void onReady();
            } else {
              const timer = setTimeout(() => void onReady(), DRAIN_TIMEOUT_MS);
              const checkStreams = () => {
                if (stdoutEnded && stderrEnded) {
                  clearTimeout(timer);
                  void onReady();
                }
              };
              proc.stdout!.on('end', checkStreams);
              proc.stderr!.on('end', checkStreams);
            }
          });
        })
        .catch((err) => {
          log.error(`Failed to launch Jest --projects batch ${currentBatchNumber}: ${err}`);
          for (const absConfig of batchConfigs) {
            results.push({ config: absConfig, code: 1, durationMs: Date.now() - start });
          }
          activeSlots -= workers;
          activeBatches -= 1;
          checkDoneOrLaunch();
        });
    };

    const launchNext = () => {
      while (
        activeSlots < (warmupComplete ? maxParallel : 1) &&
        standaloneIndex < standalone.length
      ) {
        const config = standalone[standaloneIndex++];
        const start = Date.now();
        activeSlots += 1;

        // Parse shard annotation if present (e.g., "/abs/path/config.js||shard=1/2")
        const { config: cleanConfig, shard } = parseShardAnnotation(config);

        // Create unique output file for this config's slow tests
        const configHash = cleanConfig.replace(/[^a-zA-Z0-9]/g, '_');
        const shardSuffix = shard ? `_shard_${shard.replace('/', '_')}` : '';
        const slowTestsFile = `${slowTestsDir}/slow-tests-${configHash}${shardSuffix}-${Date.now()}.json`;

        const relConfig = relative(REPO_ROOT, config);
        log.info(`Starting ${relConfig}`);

        const args = [
          'scripts/jest',
          '--config',
          relative(REPO_ROOT, cleanConfig),
          '--runInBand',
          '--coverage=false',
          '--passWithNoTests',
          ...(shard ? [`--shard=${shard}`] : []),
        ];

        const proc = spawn(process.execPath, args, {
          env: {
            ...process.env,
            SLOW_TESTS_OUTPUT_PATH: slowTestsFile,
            [SKIP_CHECKPOINT_ENV]: 'true',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let buffer = '';
        let stdoutEnded = false;
        let stderrEnded = false;

        proc.stdout.on('data', (d) => {
          buffer += d.toString();
        });
        proc.stderr.on('data', (d) => {
          buffer += d.toString();
        });
        proc.stdout.on('end', () => {
          stdoutEnded = true;
        });
        proc.stderr.on('end', () => {
          stderrEnded = true;
        });

        // Use 'exit' (not 'close') to avoid hanging if a grandchild process
        // inherits the stdio pipes and doesn't exit. However, 'exit' can fire
        // before all pipe data has been delivered. To capture the complete output
        // (including Jest's final summary), we wait briefly for the streams to
        // drain after the process exits, with a timeout to prevent hangs.
        proc.on('exit', (c) => {
          const DRAIN_TIMEOUT_MS = 3_000;
          let settled = false;

          const onReady = () => {
            if (settled) return;
            settled = true;

            const code = c == null ? 1 : c;
            const durationMs = Date.now() - start;

            // Parse failed tests from output if the run failed.
            // Strip ANSI color codes first so regexes match on CI where Jest colorizes output.
            const cleanBuffer = buffer.replace(/\x1b\[[0-9;]*m/g, '');
            const failedTests = code !== 0 ? parseFailedTests(cleanBuffer) : [];

            results.push({ config, code, durationMs, slowTestsFile, failedTests });

            const sec = Math.round(durationMs / 1000);
            const relConfigPath = relative(REPO_ROOT, config);

            // Buildkite collapsible sections:
            //   --- (collapsed) for passing configs — full output preserved but hidden
            //   +++ (expanded) for failing configs — immediately visible
            if (code === 0) {
              log.write(`--- ✅ ${relConfigPath} (${sec}s)\n`);
            } else {
              log.write(`+++ ❌ ${relConfigPath} (${sec}s) - FAILED\n`);
            }
            log.write(buffer + '\n');

            const proceed = () => {
              // Log how many configs are left to complete (after checkpoint is written)
              const remaining = configs.length - results.length;
              log.info(`Configs left: ${remaining}`);

              activeSlots -= 1;

              // If warmup is still active and a config just completed, the shared
              // transform cache is warm — ramp to full parallelism immediately.
              if (!warmupComplete) {
                warmupComplete = true;
                if (warmupTimer) clearTimeout(warmupTimer);
                log.info(
                  `[jest-warmup] First config completed, ramping to ${maxParallel} parallel processes`
                );
              }

              checkDoneOrLaunch();
            };

            // Write checkpoint for successful configs before proceeding
            // Use relative path for stable keys across CI agents
            if (code === 0 && isInBuildkite()) {
              log.info(`[jest-checkpoint] Marking ${relConfigPath} as completed`);
              markConfigCompleted(relConfigPath).then(proceed, proceed);
            } else {
              proceed();
            }
          };

          // If streams already drained, proceed immediately
          if (stdoutEnded && stderrEnded) {
            onReady();
          } else {
            // Wait for streams to finish, with a timeout to avoid hangs
            const timer = setTimeout(onReady, DRAIN_TIMEOUT_MS);
            const checkStreams = () => {
              if (stdoutEnded && stderrEnded) {
                clearTimeout(timer);
                onReady();
              }
            };
            proc.stdout!.on('end', checkStreams);
            proc.stderr!.on('end', checkStreams);
          }
        });
      }

      while (standaloneIndex >= standalone.length && batchIndex < batches.length) {
        const freeSlots = maxParallel - activeSlots;
        const hasQueuedBatchAfter = batchIndex + 1 < batches.length;
        // Avoid locking a lone final batch to half the cores while standalones finish draining;
        // when another batch is queued (or already running), concurrent batches saturate all slots.
        const canLaunch =
          activeSlots === 0 ||
          (freeSlots >= minBatchWorkers &&
            (activeBatches > 0 || hasQueuedBatchAfter || freeSlots >= maxParallel - 1));
        if (!canLaunch) {
          break;
        }
        const workers = Math.max(1, freeSlots);
        const batchConfigs = batches[batchIndex++];
        const currentBatchNumber = batchIndex;
        activeSlots += workers;
        activeBatches += 1;
        launchBatch(batchConfigs, currentBatchNumber, workers);
      }
    };

    // Schedule warmup end: after the delay, ramp to full parallelism even if
    // the first config hasn't finished yet (the cache is partially warm by then).
    if (useWarmup) {
      log.info(
        `[jest-warmup] Starting 1 process to warm transform cache (${Math.round(
          warmupDelayMs / 1000
        )}s before full parallelism)`
      );
      warmupTimer = setTimeout(() => {
        if (!warmupComplete) {
          warmupComplete = true;
          log.info(
            `[jest-warmup] Warmup delay elapsed, ramping to ${maxParallel} parallel processes`
          );
          launchNext();
        }
      }, warmupDelayMs);
      warmupTimer.unref();
    }

    launchNext();
  });

  return [...skippedResults, ...results];
}

function parseFailedTests(output: string): FailedTest[] {
  const failedTests: FailedTest[] = [];
  const lines = output.split('\n');

  // Look for patterns like:
  // ● Test Suite Name › Test Name
  // or
  // FAIL path/to/test.ts

  let currentFile = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Detect test file from FAIL lines (may have timing info like "(10.51 s)" at end)
    const failMatch = line.match(/^\s*FAIL\s+(.+\.(?:test|spec)\.[tj]sx?)/);
    if (failMatch) {
      currentFile = failMatch[1].trim();
      continue;
    }

    // Detect failed test names (lines starting with ●)
    const testMatch = line.match(/^\s*●\s+(.+)$/);
    if (testMatch && currentFile) {
      const fullName = testMatch[1].trim();

      // Extract error message (next few lines until we hit another ● or blank line)
      let failureMessage = '';
      let j = i + 1;
      while (j < lines.length && !lines[j].match(/^\s*●/) && j < i + 10) {
        if (lines[j].trim()) {
          failureMessage += lines[j] + '\n';
        }
        j++;
      }

      failedTests.push({
        fullName,
        filePath: currentFile,
        failureMessage: failureMessage.trim().substring(0, 200), // Limit message length
      });
    }
  }

  return failedTests;
}

function writeFailureSummary(failedResults: JestConfigResult[], log: ToolingLog) {
  const cwd = process.cwd();

  log.write(
    `+++ ❌ Failed Tests Summary (${failedResults.length} config${
      failedResults.length > 1 ? 's' : ''
    } failed)\n`
  );

  for (const r of failedResults) {
    const relativePath = relative(cwd, r.config);
    const sec = Math.round(r.durationMs / 1000);
    log.info(`\n  ${relativePath} (${sec}s)`);

    if (r.failedTests && r.failedTests.length > 0) {
      // Group failed tests by file path
      const failedTestsByFile = new Map<string, FailedTest[]>();
      for (const test of r.failedTests) {
        const testRelativePath = relative(cwd, test.filePath);
        if (!failedTestsByFile.has(testRelativePath)) {
          failedTestsByFile.set(testRelativePath, []);
        }
        failedTestsByFile.get(testRelativePath)!.push(test);
      }

      for (const [filePath, tests] of failedTestsByFile) {
        log.info(`    ${filePath}`);
        for (const test of tests) {
          log.info(`      ● ${test.fullName}`);
        }
      }
    } else {
      log.info('    (no individual test failures parsed — check the full output above)');
    }
  }

  log.info('');
}

async function writeSummary(results: JestConfigResult[], log: ToolingLog, totalMs: number) {
  const cwd = process.cwd();

  const table = new Table({
    head: ['Config', 'Status', 'Slow Tests', 'Duration'],
    colAligns: ['left', 'center', 'right', 'right'],
    style: {
      head: ['cyan', 'bold'],
      border: ['gray'],
    },
  });

  // Read slow tests for each config
  for (const r of results) {
    const relativePath = relative(cwd, r.config);
    const sec = Math.round(r.durationMs / 1000);
    const statusIcon = r.code === 0 ? '✅' : '❌';

    let slowTestCount = r.slowTestCount !== undefined ? r.slowTestCount.toString() : '0';

    if (r.slowTestCount === undefined && r.slowTestsFile) {
      try {
        const fileExists = await fs
          .stat(r.slowTestsFile)
          .then(() => true)
          .catch(() => false);

        if (fileExists) {
          const content = await fs.readFile(r.slowTestsFile, 'utf8');
          const slowTests: SlowTest[] = JSON.parse(content);
          if (slowTests.length > 0) {
            slowTestCount = slowTests.length.toString();
          }
        }
      } catch {
        // Skip files that can't be read
      }
    }

    table.push([relativePath, statusIcon, slowTestCount, `${sec}s`]);
  }

  log.info(table.toString());

  log.info(`Total duration (wall to wall): ${Math.round(totalMs / 1000)}s`);
}

function writeConfigDiscoverySummary(
  passedConfigs: string[],
  configsWithTests: Array<{ config: string; testFiles: string[] }>,
  emptyConfigs: string[],
  log: ToolingLog
) {
  log.info('Config Discovery Summary:');

  const table = new Table({
    head: ['Category', 'Count'],
    colAligns: ['left', 'right'],
    style: {
      head: ['cyan', 'bold'],
      border: ['gray'],
    },
  });

  table.push(
    ['Configs passed', passedConfigs.length],
    ['Configs with test files', configsWithTests.length],
    ['Configs with no tests (skipping)', emptyConfigs.length],
    [`${chalk.bold('Configs to run ')}`, configsWithTests.length]
  );

  log.info(table.toString());
  log.info('');
  log.info(`Run with --debug to see which configs are empty`);

  log.debug(
    'Empty configs:',
    emptyConfigs.map((c) => c)
  );
}
