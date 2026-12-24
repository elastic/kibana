/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import execa from 'execa';
import { createFailError } from '@kbn/dev-cli-errors';

export interface ExecOptions {
  cwd?: string;
  /** Text piped to the command's stdin. */
  input?: string;
  env?: NodeJS.ProcessEnv;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/** Runs a command and returns its outcome without throwing, for calls where failure is an answer. */
export const tryExec = async (
  command: string,
  args: string[],
  { cwd, input, env }: ExecOptions = {}
): Promise<ExecResult> => {
  try {
    const { stdout, stderr, exitCode } = await execa(command, args, {
      cwd,
      input,
      env,
      extendEnv: true,
      reject: false,
    });
    return { stdout, stderr, exitCode };
  } catch (error) {
    // execa only throws with `reject: false` when the binary could not be started at all.
    if (isNodeError(error) && error.code === 'ENOENT') {
      throw createFailError(`"${command}" is not installed or not on PATH.`);
    }
    throw error;
  }
};

/** Runs a command and returns its stdout, failing with the command's own error output. */
export const exec = async (
  command: string,
  args: string[],
  options: ExecOptions = {}
): Promise<string> => {
  const { stdout, stderr, exitCode } = await tryExec(command, args, options);
  if (exitCode !== 0) {
    throw createFailError(
      `${command} ${args.join(' ')} failed (exit ${exitCode}):\n${(stderr || stdout).trim()}`
    );
  }
  return stdout;
};

/** Whether a binary can be started, used by the prerequisite checks. */
export const isInstalled = async (command: string): Promise<boolean> => {
  // A binary that cannot be started is reported in the result, with no exit code.
  const { exitCode } = await execa(command, ['--help'], { reject: false, stdio: 'ignore' });
  return exitCode !== undefined;
};

const isNodeError = (error: unknown): error is NodeJS.ErrnoException =>
  error instanceof Error && 'code' in error;
