/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';

/**
 * Runs `use`, then `restore` whether or not it succeeded. A failed restore leaves the stack
 * changed, so it fails the run, unless `use` already failed: then that error is kept and the
 * restore failure is only logged.
 */
export const runThenRestore = async ({
  what,
  use,
  restore,
  log,
}: {
  what: string;
  use: () => Promise<void>;
  restore: () => Promise<void>;
  log: ToolingLog;
}): Promise<void> => {
  const tryRestore = async (): Promise<Error | undefined> => {
    try {
      await restore();
    } catch (error) {
      const message = `Failed to restore ${what}: ${
        error instanceof Error ? error.message : String(error)
      }`;
      log.warning(message);
      return new Error(message);
    }
    return undefined;
  };

  try {
    await use();
  } catch (error) {
    await tryRestore();
    throw error;
  }
  const failure = await tryRestore();
  if (failure) {
    throw failure;
  }
};
