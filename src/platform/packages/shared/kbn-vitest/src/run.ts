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
import Path from 'node:path';

import { getTimeReporter } from '@kbn/ci-stats-reporter';
import { REPO_ROOT } from '@kbn/repo-info';
import { ToolingLog } from '@kbn/tooling-log';

import { isConfigCompleted, isInBuildkite, markConfigCompletedSync } from './buildkite_checkpoint';
import { findVitestConfig } from './configs';
import { annotateConfigWithShard, parseShardAnnotation } from './shard_config';

const VITEST_BIN_PATH = Path.resolve(REPO_ROOT, 'node_modules/vitest/vitest.mjs');
const ESM_CONFIG_HOOK_PATH = Path.resolve(__dirname, 'kbn_esm_config_hook.mjs');

interface ParsedVitestArgs {
  config?: string;
  shard?: string;
  watch: boolean;
  verbose: boolean;
  positionals: string[];
  forwardedArgs: string[];
}

const parseVitestArgs = (rawArgs: string[]): ParsedVitestArgs => {
  let config: string | undefined;
  let shard: string | undefined;
  let watch = false;
  let verbose = false;
  const positionals: string[] = [];
  const forwardedArgs: string[] = [];

  for (let index = 0; index < rawArgs.length; index += 1) {
    const arg = rawArgs[index];

    if (arg === '--config' || arg === '-c') {
      const next = rawArgs[index + 1];
      if (next !== undefined) {
        config = next;
        index += 1;
        continue;
      }
    } else if (arg.startsWith('--config=')) {
      config = arg.slice('--config='.length);
      continue;
    } else if (arg === '--shard') {
      const next = rawArgs[index + 1];
      if (next !== undefined) {
        shard = next;
        index += 1;
        continue;
      }
    } else if (arg.startsWith('--shard=')) {
      shard = arg.slice('--shard='.length);
      continue;
    } else if (arg === '--watch' || arg === '-w' || arg === 'watch') {
      watch = true;
      forwardedArgs.push(arg);
      continue;
    } else if (arg === 'run') {
      continue;
    } else if (arg === '--verbose') {
      verbose = true;
      forwardedArgs.push(arg);
      continue;
    }

    if (!arg.startsWith('-')) {
      positionals.push(arg);
    }
    forwardedArgs.push(arg);
  }

  return { config, shard, watch, verbose, positionals, forwardedArgs };
};

const discoverConfigFromArgs = (positionals: string[], cwd: string): string | undefined => {
  for (const target of positionals) {
    const absTarget = Path.isAbsolute(target) ? target : Path.resolve(cwd, target);
    if (Fs.existsSync(absTarget)) {
      const found = findVitestConfig(absTarget);
      if (found) {
        return found;
      }
    }
  }

  return findVitestConfig(cwd);
};

/**
 * Runs Vitest unit tests with automatic `vitest.config.*` discovery, `||shard=i/N` annotation
 * parsing, Buildkite checkpoint resume (`vitest_ckpt_*`), and argument forwarding.
 */
export const runVitest = async (rawArgs: string[] = process.argv.slice(2)): Promise<void> => {
  const parsed = parseVitestArgs(rawArgs);
  const log = new ToolingLog({
    level: parsed.verbose ? 'verbose' : 'info',
    writeTo: process.stdout,
  });

  const runStartTime = Date.now();
  const reportTime = getTimeReporter(log, 'scripts/vitest');

  if (!process.env.NODE_ENV) {
    process.env.NODE_ENV = 'test';
  }

  let configPath = parsed.config;
  let shard = parsed.shard;

  if (configPath) {
    const annotation = parseShardAnnotation(configPath);
    configPath = annotation.config;
    if (annotation.shard && !shard) {
      shard = annotation.shard;
    }
  }

  const cwd = process.env.INIT_CWD || process.cwd();
  if (!configPath) {
    configPath = discoverConfigFromArgs(parsed.positionals, cwd);
  }

  const resolvedConfigPath = configPath
    ? Path.isAbsolute(configPath)
      ? configPath
      : Path.resolve(cwd, configPath)
    : undefined;

  if (!resolvedConfigPath) {
    log.error(
      'Unable to locate a vitest.config.{ts,mts,js,mjs} file. Pass --config <path> or target a file inside a Vitest-configured package.'
    );
    process.exitCode = 1;
    return;
  }

  const relConfig = Path.relative(REPO_ROOT, resolvedConfigPath);
  const checkpointConfig = shard ? annotateConfigWithShard(relConfig, shard) : relConfig;

  if (isInBuildkite()) {
    const alreadyCompleted = await isConfigCompleted(checkpointConfig);
    if (alreadyCompleted) {
      log.info(
        `[vitest-checkpoint] Skipping ${checkpointConfig} (already completed on previous attempt)`
      );
      process.exit(0);
    }
  }

  const vitestArgs: string[] = [];
  if (!parsed.watch) {
    vitestArgs.push('run');
  }
  vitestArgs.push('--config', resolvedConfigPath);
  if (shard) {
    vitestArgs.push('--shard', shard);
  }

  // Normalize positional test paths relative to the config root or absolute so Vitest
  // matches them cleanly regardless of whether the caller invoked scripts/vitest from REPO_ROOT.
  for (const arg of parsed.forwardedArgs) {
    if (!arg.startsWith('-') && parsed.positionals.includes(arg)) {
      const absCandidate = Path.isAbsolute(arg) ? arg : Path.resolve(cwd, arg);
      vitestArgs.push(Fs.existsSync(absCandidate) ? absCandidate : arg);
    } else {
      vitestArgs.push(arg);
    }
  }

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    VITEST_CONFIG_PATH: resolvedConfigPath,
    ...(shard ? { KBN_VITEST_SHARD: shard } : {}),
  };

  const exitCode = await new Promise<number>((resolveExit, rejectExit) => {
    const child = spawn(
      process.execPath,
      ['--import', ESM_CONFIG_HOOK_PATH, VITEST_BIN_PATH, ...vitestArgs],
      {
        cwd: REPO_ROOT,
        stdio: 'inherit',
        env: childEnv,
      }
    );

    child.on('error', rejectExit);
    child.on('close', (code, signal) => {
      if (signal) {
        resolveExit(1);
      } else {
        resolveExit(code ?? 1);
      }
    });
  });

  if (exitCode === 0 && isInBuildkite()) {
    markConfigCompletedSync(checkpointConfig);
  }

  await reportTime(runStartTime, 'run', { config: relConfig });
  process.exitCode = exitCode;
};
