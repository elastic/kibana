/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { execFile as execFileCallback, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const execBuildkiteAgent = (args: string[]): Promise<{ stdout: string }> =>
  new Promise((resolve, reject) => {
    execFileCallback('buildkite-agent', args, (error, stdout) => {
      if (error) {
        reject(error);
      } else {
        resolve({ stdout });
      }
    });
  });

/** Returns true when running inside a Buildkite CI environment. */
export const isInBuildkite = (): boolean => Boolean(process.env.BUILDKITE);

/**
 * Builds a deterministic Buildkite meta-data checkpoint key (`vitest_ckpt_*`)
 * scoped to the Buildkite step ID, parallel job index, and relative config path.
 */
export const getCheckpointKey = (config: string): string => {
  const stepId = process.env.BUILDKITE_STEP_ID || '';
  const job = process.env.BUILDKITE_PARALLEL_JOB || '0';
  const hash = createHash('sha256').update(config).digest('hex').slice(0, 12);
  return `vitest_ckpt_${stepId}_${job}_${hash}`;
};

/** Marks a config as completed in Buildkite meta-data (best-effort). */
export const markConfigCompleted = async (config: string): Promise<void> => {
  try {
    await execBuildkiteAgent(['meta-data', 'set', getCheckpointKey(config), 'done']);
  } catch {
    // Best-effort checkpoint write.
  }
};

/** Synchronous variant of `markConfigCompleted` for exit handlers (best-effort). */
export const markConfigCompletedSync = (config: string): void => {
  try {
    execFileSync('buildkite-agent', ['meta-data', 'set', getCheckpointKey(config), 'done'], {
      stdio: 'pipe',
    });
  } catch {
    // Best-effort checkpoint write.
  }
};

/** Returns true if a config was already marked completed on an earlier CI attempt. */
export const isConfigCompleted = async (config: string): Promise<boolean> => {
  try {
    const { stdout } = await execBuildkiteAgent([
      'meta-data',
      'get',
      getCheckpointKey(config),
      '--default',
      '',
    ]);
    return stdout.trim() === 'done';
  } catch {
    return false;
  }
};
