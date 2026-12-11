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

// Default for how often a wait re-reads the task document; callers can override it per wait.
export const TASK_COMPLETION_POLL_INTERVAL_MS = 500;
// Smallest accepted caller-supplied interval, so a tiny value can't turn the wait into a busy loop.
export const MIN_TASK_COMPLETION_POLL_INTERVAL_MS = 50;

export interface WaitForTaskCompletionOptions {
  signal?: AbortSignal;
  timeoutMs: number;
  /** How often to re-read the task. Defaults to 500ms; must be at least 50ms. */
  intervalMs?: number;
}

/**
 * Resolves `true` once the task will not run again (its document is gone, or its status is
 * `failed` or `unrecognized`, which claiming never picks up), and `false` if `timeoutMs` elapses
 * or the optional `signal` aborts first. Says nothing about whether the task succeeded: a caller
 * that needs the outcome should read its own record after a `true` result.
 *
 * Rejects if `intervalMs` is below 50ms, or if the task has a schedule; waiting for a recurring task's first run isn't supported.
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
  const hasFinished = async (
    taskId: string,
    deadline: number,
    signal?: AbortSignal
  ): Promise<boolean> => {
    let task;
    try {
      task = await raceWithDeadline(
        taskStore.get(taskId, { decryptApiKeys: false }),
        deadline - Date.now(),
        signal
      );
      if (task === undefined) {
        return false;
      }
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

  return async function waitForTaskCompletion(taskId, { signal, timeoutMs, intervalMs }) {
    const deadline = Date.now() + timeoutMs;
    const pollIntervalMs = intervalMs ?? TASK_COMPLETION_POLL_INTERVAL_MS;
    if (!(pollIntervalMs >= MIN_TASK_COMPLETION_POLL_INTERVAL_MS)) {
      throw new Error(
        `waitForTaskCompletion intervalMs must be at least ${MIN_TASK_COMPLETION_POLL_INTERVAL_MS}ms (got ${pollIntervalMs})`
      );
    }

    while (!signal?.aborted) {
      if (await hasFinished(taskId, deadline, signal)) {
        return true;
      }

      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        return false;
      }

      await delay(Math.min(pollIntervalMs, remainingMs), signal);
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

/** Resolves with `promise`'s result, or `undefined` once `ms` elapses or `signal` aborts first. */
function raceWithDeadline<T>(
  promise: Promise<T>,
  ms: number,
  signal?: AbortSignal
): Promise<T | undefined> {
  return new Promise<T | undefined>((resolve, reject) => {
    const finish = (result?: T, error?: unknown) => {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', onGiveUp);
      if (error !== undefined) {
        reject(error);
      } else {
        resolve(result);
      }
    };
    const onGiveUp = () => finish(undefined);
    const timeout = setTimeout(onGiveUp, Math.max(ms, 0));
    if (signal?.aborted) {
      onGiveUp();
      return;
    }
    signal?.addEventListener('abort', onGiveUp, { once: true });
    promise.then(
      (result) => finish(result),
      (error) => finish(undefined, error ?? new Error('unknown error'))
    );
  });
}
