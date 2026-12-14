/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createFailError } from '@kbn/dev-cli-errors';
import { run } from '@kbn/dev-cli-runner';
import type { ProcRunner } from '@kbn/dev-proc-runner';
import {
  buildValidationCliArgs,
  describeValidationNoTargetsScope,
  formatReproductionCommand,
  hasValidationRunFlags,
  readValidationRunFlags,
  resolveValidationBaseContext,
  type ValidationBaseContext,
  VALIDATION_RUN_HELP,
  VALIDATION_RUN_STRING_FLAGS,
} from '@kbn/dev-validation-runner';
import { REPO_ROOT } from '@kbn/repo-info';
import type { ToolingLog } from '@kbn/tooling-log';

import { runVitest } from './run';
import { runVitestViaMoon, type MoonVitestTaskResult } from './run_vitest_via_moon';

export const VITEST_LABEL = 'Vitest';
export const VITEST_LOG_PREFIX = '[vitest]';

export interface VitestValidationResult {
  configCount: number;
  testCount: number;
}

const VALIDATION_FLAG_NAMES = new Set<string>(
  VALIDATION_RUN_STRING_FLAGS.map((flag) => `--${flag}`)
);

const stripValidationArgs = (args: string[]): string[] => {
  const result: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (VALIDATION_FLAG_NAMES.has(arg)) {
      index += 1;
      continue;
    }
    const equalsIdx = arg.indexOf('=');
    if (equalsIdx !== -1 && VALIDATION_FLAG_NAMES.has(arg.slice(0, equalsIdx))) {
      continue;
    }
    result.push(arg);
  }
  return result;
};

const hasArgFlag = (args: string[], flag: string): boolean =>
  args.some((arg) => arg === flag || arg.startsWith(`${flag}=`));

const isFullVitestRun = (baseContext: ValidationBaseContext): boolean =>
  baseContext.mode === 'contract' && baseContext.runContext.kind === 'full';

const formatMoonFailure = (task: MoonVitestTaskResult): string => {
  const lines = [`${VITEST_LOG_PREFIX} ${task.project} failed:`];
  for (const failure of task.failedTests) {
    lines.push(`  ✗ ${failure.file ? `${failure.file} > ` : ''}${failure.name}`);
    if (failure.message) {
      lines.push(`    ${failure.message.split('\n').slice(0, 6).join('\n    ')}`);
    }
  }
  if (task.configPath) {
    lines.push(`  Re-run: node scripts/vitest --config ${task.configPath}`);
  }
  return lines.join('\n');
};

/** Executes scoped Vitest validation under the shared validation contract. */
export const executeVitestValidation = async ({
  baseContext,
  log,
  passthroughArgs = [],
  procRunner,
}: {
  baseContext: ValidationBaseContext;
  log: ToolingLog;
  passthroughArgs?: string[];
  procRunner: Pick<ProcRunner, 'run'>;
}): Promise<VitestValidationResult | null> => {
  if (baseContext.mode === 'direct_target') {
    throw createFailError(
      'scripts/vitest validation contract mode does not accept direct targets; use --profile/--scope instead.'
    );
  }

  const resolvedBase =
    baseContext.runContext.kind === 'affected' ? baseContext.runContext.resolvedBase : undefined;
  const shouldRunAllConfigs = isFullVitestRun(baseContext);
  const cliArgs = buildValidationCliArgs({
    contract: baseContext.contract,
    resolvedBase,
    forceFullProfile: shouldRunAllConfigs,
  });

  log.info(`Running \`${formatReproductionCommand('vitest', cliArgs.logArgs)}\``);

  if (shouldRunAllConfigs) {
    log.info('Contract resolved to a full Vitest run; delegating to scripts/vitest_all.');
    await procRunner.run('vitest_all', {
      cmd: process.execPath,
      args: ['scripts/vitest_all.js', ...passthroughArgs],
      cwd: REPO_ROOT,
    });
    return null;
  }

  if (baseContext.runContext.kind === 'skip') {
    log.info(
      `No changed files found ${describeValidationNoTargetsScope(baseContext)}; skipping vitest.`
    );
    return null;
  }

  if (baseContext.runContext.kind !== 'affected') {
    return null;
  }

  const { changedFiles } = baseContext.runContext;
  if (changedFiles.length === 0) {
    log.info(
      `No changed files found ${describeValidationNoTargetsScope(baseContext)}; skipping vitest.`
    );
    return null;
  }

  log.info(`${VITEST_LOG_PREFIX} running affected configs via Moon...`);
  const result = await runVitestViaMoon({
    changedFiles,
    downstream: baseContext.contract.downstream,
  });

  if (result.warnings) {
    for (const warning of result.warnings) {
      log.warning(warning);
    }
  }

  if (result.taskCount === 0 && result.exitCode !== 0) {
    const excerptLines = result.failureExcerpt ?? [];
    throw createFailError(
      [
        `${VITEST_LABEL} failed (Moon exited with code ${result.exitCode}).`,
        ...excerptLines.map((entry) => `  ${entry}`),
        ...(result.logPath ? [`Full Vitest output: ${result.logPath}`] : []),
        'Re-run with: node scripts/vitest --profile quick',
      ].join('\n')
    );
  }

  if (result.taskCount === 0) {
    log.info(
      `No affected Vitest configs found ${describeValidationNoTargetsScope(
        baseContext
      )}; skipping Vitest.`
    );
    return null;
  }

  const { cachedCount } = result;
  const ranCount = result.taskCount - cachedCount;

  if (result.failed.length > 0) {
    for (const task of result.failed) {
      log.write('');
      log.error(formatMoonFailure(task));
    }
    log.write('');
    throw createFailError(
      `${VITEST_LABEL} failed for ${result.failed.length} config(s) (${ranCount} ran, ${cachedCount} cached; ${result.totalTests} tests).`
    );
  }

  const parts: string[] = [];
  if (ranCount > 0) parts.push(`${ranCount} ran`);
  if (cachedCount > 0) parts.push(`${cachedCount} cached`);
  parts.push(`${result.totalTests} tests`);
  log.success(`${VITEST_LOG_PREFIX} passed (${parts.join(', ')})`);

  return { configCount: result.taskCount, testCount: result.totalTests };
};

/** Runs the validation-contract-aware `scripts/vitest` CLI entrypoint. */
export const runVitestContract = (): void => {
  run(
    async ({ log, flags, flagsReader, procRunner }) => {
      const rawArgs = process.argv.slice(2);
      const hasContractFlags = hasValidationRunFlags(rawArgs);
      const hasExplicitTargets =
        flags._.length > 0 || hasArgFlag(rawArgs, '--config') || hasArgFlag(rawArgs, '-c');

      if (hasExplicitTargets && !hasContractFlags) {
        await runVitest(rawArgs);
        return;
      }

      if (hasExplicitTargets && hasContractFlags) {
        throw createFailError(
          'scripts/vitest only supports validation-contract execution with --profile/--scope when no explicit targets are passed.'
        );
      }

      const passthroughArgs = stripValidationArgs(rawArgs);
      const validationFlags = readValidationRunFlags(flagsReader);
      const baseContext = await resolveValidationBaseContext({
        flags: validationFlags,
        runnerDescription: 'vitest',
        onWarning: (message) => log.warning(message),
      });

      await executeVitestValidation({
        baseContext,
        log,
        passthroughArgs,
        procRunner,
      });
    },
    {
      description: `
      Run Vitest using the shared validation contract to select scoped targets.

      Examples:
        node scripts/vitest --profile quick
        node scripts/vitest --profile agent
        node scripts/vitest --profile pr
        node scripts/vitest --profile full
      `,
      flags: {
        string: [...VALIDATION_RUN_STRING_FLAGS],
        allowUnexpected: true,
        help: [...VALIDATION_RUN_HELP],
      },
    }
  );
};
