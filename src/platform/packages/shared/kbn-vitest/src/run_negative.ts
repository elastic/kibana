/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import Path from 'node:path';

import Table from 'cli-table3';
import execa from 'execa';
import { REPO_ROOT } from '@kbn/repo-info';
import { ToolingLog } from '@kbn/tooling-log';

import { VITEST_ALL_FAILURE_EXIT_CODE } from './run_all';

const DEFAULT_SCENARIO_TIMEOUT_MS = 180_000;

export interface VitestNegativeScenario {
  name: string;
  description: string;
  configPath: string;
  expectedExitCode: number | 'timeout';
  expectedPatterns: RegExp[];
  env?: Record<string, string>;
  timeoutMs?: number;
}

export interface VitestScenarioEvaluation {
  exitCodeMatched: boolean;
  missingPatterns: RegExp[];
  passedAsExpected: boolean;
}

export interface VitestScenarioOutcome extends VitestScenarioEvaluation {
  scenario: VitestNegativeScenario;
  exitCode: number | 'timeout';
  durationMs: number;
}

const fixtureConfig = (scenario: string): string =>
  Path.join(
    'src/platform/packages/shared/kbn-vitest/src/negative/__fixtures__',
    scenario,
    'vitest.config.ts'
  );

/**
 * All 8 negative failure modes that `scripts/vitest_all` must strictly fail on with exit code 10,
 * including the 3 modes fixed relative to Jest (`log_buffer_overload`, `process_exit_zero`,
 * and `runner_hang`).
 */
export const VITEST_NEGATIVE_SCENARIOS: VitestNegativeScenario[] = [
  {
    name: 'assertion_failure',
    description: 'a plain failing assertion',
    configPath: fixtureConfig('assertion_failure'),
    expectedExitCode: VITEST_ALL_FAILURE_EXIT_CODE,
    expectedPatterns: [/assertion_failure/, /expected/i],
  },
  {
    name: 'worker_oom',
    description: 'worker process is OOM-killed',
    configPath: fixtureConfig('worker_oom'),
    expectedExitCode: VITEST_ALL_FAILURE_EXIT_CODE,
    env: { NODE_OPTIONS: '--max-old-space-size=256' },
    expectedPatterns: [
      /worker_oom/,
      /heap out of memory|out of memory|FATAL ERROR|exited unexpectedly|terminated/i,
    ],
  },
  {
    name: 'log_buffer_overload',
    description:
      '600MB stdout streams through ring-buffered logs cleanly without OOMing and exits 10',
    configPath: fixtureConfig('log_buffer_overload'),
    expectedExitCode: VITEST_ALL_FAILURE_EXIT_CODE,
    env: {
      NEGATIVE_LOG_MB: '600',
    },
    expectedPatterns: [
      /log_buffer_overload/,
      /ring-buffered log file/,
      /log_buffer_overload.*caught/i,
    ],
  },
  {
    name: 'test_timeout',
    description: 'a test that never resolves within its timeout',
    configPath: fixtureConfig('test_timeout'),
    expectedExitCode: VITEST_ALL_FAILURE_EXIT_CODE,
    expectedPatterns: [/test_timeout/, /timed out|timeout/i],
  },
  {
    name: 'suite_import_error',
    description: 'suite fails to load (unresolvable import)',
    configPath: fixtureConfig('suite_import_error'),
    expectedExitCode: VITEST_ALL_FAILURE_EXIT_CODE,
    expectedPatterns: [/suite_import_error/, /Failed to load|Cannot find|does_not_exist/i],
  },
  {
    name: 'nonzero_no_failures',
    description: 'worker exits non-zero during module evaluation before collecting tests',
    configPath: fixtureConfig('nonzero_no_failures'),
    expectedExitCode: VITEST_ALL_FAILURE_EXIT_CODE,
    expectedPatterns: [
      /nonzero_no_failures/,
      /exited unexpectedly|no individual test failures parsed|process\.exit|failed/i,
    ],
  },
  {
    name: 'process_exit_zero',
    description: 'test calls process.exit(0) mid-run; worker completion check strictly fails',
    configPath: fixtureConfig('process_exit_zero'),
    expectedExitCode: VITEST_ALL_FAILURE_EXIT_CODE,
    expectedPatterns: [
      /process_exit_zero/,
      /process\.exit|exited unexpectedly|worker completion check failed/i,
    ],
  },
  {
    name: 'runner_hang',
    description:
      'test leaves open handle / hung teardown; watchdog terminates and fails with exit 10',
    configPath: fixtureConfig('runner_hang'),
    expectedExitCode: VITEST_ALL_FAILURE_EXIT_CODE,
    env: {
      VITEST_TEARDOWN_TIMEOUT_MS: '2000',
      VITEST_TEARDOWN_WATCHDOG_MS: '3000',
      VITEST_CONFIG_TIMEOUT_MS: '12000',
    },
    expectedPatterns: [/runner_hang/, /watchdog|timeout|terminate|hung/i],
    timeoutMs: 60_000,
  },
];

/** Evaluates a negative canary run against its expected exit code and output patterns. */
export const evaluateVitestScenario = (
  scenario: VitestNegativeScenario,
  exitCode: number | 'timeout',
  output: string
): VitestScenarioEvaluation => {
  const exitCodeMatched = exitCode === scenario.expectedExitCode;
  const missingPatterns = scenario.expectedPatterns.filter((pattern) => !pattern.test(output));
  return {
    exitCodeMatched,
    missingPatterns,
    passedAsExpected: exitCodeMatched && missingPatterns.length === 0,
  };
};

const runScenario = async (
  scenario: VitestNegativeScenario,
  log: ToolingLog
): Promise<VitestScenarioOutcome> => {
  log.write(`--- Vitest negative canary: ${scenario.name} (${scenario.description})`);

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    CI_STATS_DISABLED: 'true',
    ...scenario.env,
  };
  delete childEnv.BUILDKITE;

  const started = Date.now();
  const subprocess = execa('node', ['scripts/vitest_all.js', '--configs', scenario.configPath], {
    cwd: REPO_ROOT,
    reject: false,
    all: true,
    detached: true,
    env: childEnv,
  });

  let timedOut = false;
  const killTimer = setTimeout(() => {
    timedOut = true;
    try {
      process.kill(-subprocess.pid!, 'SIGKILL');
    } catch {
      // Process group already gone.
    }
  }, scenario.timeoutMs ?? DEFAULT_SCENARIO_TIMEOUT_MS);

  const result = await subprocess;
  clearTimeout(killTimer);

  const durationMs = Date.now() - started;
  const exitCode: number | 'timeout' = timedOut ? 'timeout' : (result.exitCode ?? 1);
  const output = result.all ?? `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  const evaluation = evaluateVitestScenario(scenario, exitCode, output);

  if (evaluation.passedAsExpected) {
    log.success(`${scenario.name}: behaved as expected (exit ${exitCode})`);
  } else {
    log.error(`${scenario.name}: did NOT behave as expected (exit ${exitCode})`);
    if (!evaluation.exitCodeMatched) {
      log.error(`  expected exit ${scenario.expectedExitCode}, got ${exitCode}`);
    }
    for (const pattern of evaluation.missingPatterns) {
      log.error(`  missing expected output pattern: ${pattern}`);
    }
    log.write(output.slice(-8192));
  }

  return { scenario, exitCode, durationMs, ...evaluation };
};

const writeSummary = (outcomes: VitestScenarioOutcome[], log: ToolingLog): void => {
  const table = new Table({
    head: ['Canary', 'Expected', 'Exit', 'Result', 'Duration'],
    colAligns: ['left', 'left', 'right', 'center', 'right'],
    style: { head: ['cyan', 'bold'], border: ['gray'] },
  });

  for (const outcome of outcomes) {
    table.push([
      outcome.scenario.name,
      outcome.scenario.description,
      String(outcome.exitCode),
      outcome.passedAsExpected ? 'PASS' : 'FAIL',
      `${(outcome.durationMs / 1000).toFixed(1)}s`,
    ]);
  }

  log.write('+++ Vitest negative testing summary');
  log.info(table.toString());
};

/** Entrypoint for `scripts/vitest_negative`. */
export const runVitestNegative = async (
  rawArgs: string[] = process.argv.slice(2)
): Promise<void> => {
  const log = new ToolingLog({ level: 'info', writeTo: process.stdout });
  const filterNames = rawArgs.filter((arg) => !arg.startsWith('-'));
  const scenarios =
    filterNames.length > 0
      ? VITEST_NEGATIVE_SCENARIOS.filter((scenario) => filterNames.includes(scenario.name))
      : VITEST_NEGATIVE_SCENARIOS;

  if (scenarios.length === 0) {
    log.error(`No Vitest negative scenarios matched: ${filterNames.join(', ')}`);
    process.exit(1);
  }

  log.info(`Running ${scenarios.length} Vitest negative canary scenario(s)...`);

  const outcomes: VitestScenarioOutcome[] = [];
  for (const scenario of scenarios) {
    outcomes.push(await runScenario(scenario, log));
  }

  writeSummary(outcomes, log);

  const unexpected = outcomes.filter((outcome) => !outcome.passedAsExpected);
  if (unexpected.length > 0) {
    log.error(
      `${unexpected.length} of ${outcomes.length} Vitest negative canaries did not behave as expected.`
    );
    process.exit(1);
  }

  log.success(`All ${outcomes.length} Vitest negative canaries behaved as expected.`);
  process.exit(0);
};
