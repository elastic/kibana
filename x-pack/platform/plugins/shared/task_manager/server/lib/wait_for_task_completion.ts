/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { Logger } from '@kbn/core/server';
import { TaskStatus } from '../task';
import type { TaskStore } from '../task_store';

// How often a wait re-reads the task document. Not configurable: there's no evidence yet that it
// needs tuning, and every wait is independent so raising it only trades latency for load.
export const TASK_COMPLETION_POLL_INTERVAL_MS = 500;

export interface WaitForTaskCompletionOptions {
  signal?: AbortSignal;
  timeoutMs: number;
}

/**
 * Resolves `true` once the task will not run again (its document is gone, or its status is
 * `failed` or `unrecognized`, which claiming never picks up), and `false` if `timeoutMs` elapses
 * or the optional `signal` aborts first. Says nothing about whether the task succeeded: a caller
 * that needs the outcome should read its own record after a `true` result.
 *
 * Rejects if the task has a schedule; waiting for a recurring task's first run isn't supported.
 */
export type WaitForTaskCompletion = (
  taskId: string,
  options: WaitForTaskCompletionOptions
) => Promise<boolean>;

export function createWaitForTaskCompletion({
  taskStore,
  logger,
}: {
  taskStore: TaskStore;
  logger: Logger;
}): WaitForTaskCompletion {
  const hasFinished = async (taskId: string): Promise<boolean> => {
    let task;
    try {
      task = await taskStore.get(taskId, { decryptApiKeys: false });
    } catch (err) {
      if (SavedObjectsErrorHelpers.isNotFoundError(err)) {
        return true;
      }
      logger.debug(
        `waitForTaskCompletion failed to read task "${taskId}", retrying: ${err.message}`
      );
      return false;
    }

    if (task.schedule) {
      throw new Error(
        `waitForTaskCompletion does not support recurring tasks (task "${taskId}" has a schedule)`
      );
    }

    return task.status === TaskStatus.Failed || task.status === TaskStatus.Unrecognized;
  };

  return async function waitForTaskCompletion(taskId, { signal, timeoutMs }) {
    const deadline = Date.now() + timeoutMs;

    while (!signal?.aborted) {
      if (await hasFinished(taskId)) {
        return true;
      }

      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        return false;
      }

      await delay(Math.min(TASK_COMPLETION_POLL_INTERVAL_MS, remainingMs), signal);
    }

    return false;
  };
}

/** Resolves after `ms`, or early on abort. */
function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }

    const finish = () => {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    const timeout = setTimeout(finish, ms);
    signal?.addEventListener('abort', finish, { once: true });
  });
}
