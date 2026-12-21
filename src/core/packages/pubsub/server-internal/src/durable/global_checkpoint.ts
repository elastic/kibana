/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { setTimeout as sleep } from 'node:timers/promises';
import { random } from 'lodash';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { Logger } from '@kbn/logging';
import { EVENTS_INDEX } from './events_index';

/** The server answers before the client's 30 second request timeout, so a quiet index is not an error. */
const LONG_POLL_TIMEOUT = '20s';
const LONG_POLL_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_ERROR_LOG_INTERVAL_MS = 60_000;
const RETRY_BASE_DELAY_MS = 1_000;
const RETRY_MAX_DELAY_MS = 30_000;
const STOPPED_ERROR = 'Checkpoint source stopped.';

/** Exponential backoff with equal jitter. */
const defaultRetryDelayMs = (consecutiveErrors: number): number => {
  const half = Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_DELAY_MS * 2 ** (consecutiveErrors - 1)) / 2;
  return half + random(half);
};

export interface CheckpointSourceOptions {
  readonly client: ElasticsearchClient;
  readonly logger: Logger;
  /** Delay before polling again after the n-th consecutive error. */
  readonly retryDelayMs?: (consecutiveErrors: number) => number;
  /** Errors are logged at most once per interval. */
  readonly errorLogIntervalMs?: number;
}

/**
 * The global checkpoint of the events index. One instance per node.
 * Callers share one in-flight read. Pending calls reject once {@link CheckpointSource.stop} runs.
 */
export interface CheckpointSource {
  /**
   * The latest checkpoint known to this process. The first call reads it without waiting and
   * retries until Elasticsearch answers. Later calls return the stored number and do not poll.
   */
  getCheckpoint(): Promise<number>;
  /**
   * Resolves with a checkpoint other than `seen`, higher or lower. A stored checkpoint that
   * already differs is returned without a request. Otherwise the call parks on the single long
   * poll, shared with every other caller that is caught up. A quiet poll keeps the promise
   * pending. The result can be lower after a failed poll: the index was recreated, or a new
   * primary has not caught up.
   */
  waitForChange(seen: number): Promise<number>;
  /** Rejects pending calls and aborts the open request. */
  stop(): void;
}

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (error: Error) => void;
}

interface Waiter {
  readonly resolve: (checkpoint: number) => void;
  readonly reject: (error: Error) => void;
}

const createDeferred = <T>(): Deferred<T> => {
  let resolvePromise: ((value: T) => void) | undefined;
  let rejectPromise: ((error: Error) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  return {
    promise,
    resolve: (value) => resolvePromise?.(value),
    reject: (error) => rejectPromise?.(error),
  };
};

const stoppedError = (): Error => new Error(STOPPED_ERROR);

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const isPosition = (value: number): boolean => Number.isSafeInteger(value) && value >= -1;

export const createCheckpointSource = ({
  client,
  logger,
  retryDelayMs = defaultRetryDelayMs,
  errorLogIntervalMs = DEFAULT_ERROR_LOG_INTERVAL_MS,
}: CheckpointSourceOptions): CheckpointSource => {
  let current: number | undefined;
  /** `undefined` means the next request reads without waiting. A failed poll clears it. */
  let lastSeen: number | undefined;
  let baseline: Deferred<number> | undefined;
  let waiters: Waiter[] = [];
  let stopped = false;
  let running = false;
  let abortInFlight: (() => void) | undefined;
  let lastErrorLoggedAt = -Infinity;
  // Only a long poll that answers resets this. The read without waiting that follows an error can
  // succeed while the long poll keeps failing, and resetting there would keep every retry short.
  let consecutiveErrors = 0;

  const logThrottled = (error: unknown, retryInMs: number) => {
    const now = Date.now();
    if (now - lastErrorLoggedAt < errorLogIntervalMs) {
      return;
    }
    lastErrorLoggedAt = now;
    logger.warn(
      `Failed to watch the global checkpoint of ${EVENTS_INDEX}, retrying in ~${retryInMs}ms: ${errorMessage(
        error
      )}`
    );
  };

  const checkpointFrom = (checkpoints: readonly number[] | undefined): number => {
    const checkpoint = checkpoints?.[0];
    if (checkpoint == null) {
      throw new Error(`Global checkpoint of ${EVENTS_INDEX} is missing.`);
    }
    return checkpoint;
  };

  const readCheckpoint = async (signal: AbortSignal): Promise<number> => {
    const { global_checkpoints: checkpoints } = await client.fleet.globalCheckpoints(
      { index: EVENTS_INDEX, wait_for_advance: false },
      { signal }
    );
    return checkpointFrom(checkpoints);
  };

  /** The body is the current checkpoint even when the poll times out. */
  const longPoll = async (seen: number, signal: AbortSignal): Promise<number> => {
    const { global_checkpoints: checkpoints } = await client.fleet.globalCheckpoints(
      {
        index: EVENTS_INDEX,
        wait_for_advance: true,
        checkpoints: [seen],
        timeout: LONG_POLL_TIMEOUT,
      },
      {
        signal,
        requestTimeout: LONG_POLL_REQUEST_TIMEOUT_MS,
        retryOnTimeout: false,
        maxRetries: 0,
      }
    );
    return checkpointFrom(checkpoints);
  };

  const hasDemand = (): boolean => current === undefined || waiters.length > 0;

  const publish = (next: number) => {
    const previous = current;
    current = next;
    const pendingBaseline = baseline;
    baseline = undefined;
    pendingBaseline?.resolve(next);
    if (previous === next) {
      return;
    }
    const pending = waiters;
    waiters = [];
    pending.forEach((waiter) => waiter.resolve(next));
  };

  const run = async (signal: AbortSignal): Promise<void> => {
    try {
      while (!stopped && !signal.aborted && hasDemand()) {
        try {
          const next =
            lastSeen === undefined
              ? await readCheckpoint(signal)
              : await longPoll(lastSeen, signal);
          if (lastSeen !== undefined) {
            consecutiveErrors = 0;
          }
          lastSeen = next;
          publish(next);
        } catch (error) {
          if (stopped || signal.aborted) {
            return;
          }
          lastSeen = undefined;
          consecutiveErrors += 1;
          const retryInMs = retryDelayMs(consecutiveErrors);
          logThrottled(error, retryInMs);
          await sleep(retryInMs, undefined, { signal }).catch(() => undefined);
        }
      }
    } finally {
      running = false;
      abortInFlight = undefined;
      // A waiter resumed by `publish` runs after this, and starts its own poll.
      if (!stopped && hasDemand()) {
        kick();
      }
    }
  };

  const kick = (): void => {
    if (stopped || running) {
      return;
    }
    running = true;
    const controller = new AbortController();
    abortInFlight = () => controller.abort();
    void run(controller.signal);
  };

  const getCheckpoint = (): Promise<number> => {
    if (stopped) {
      return Promise.reject(stoppedError());
    }
    if (current !== undefined) {
      return Promise.resolve(current);
    }
    if (!baseline) {
      baseline = createDeferred();
      kick();
    }
    return baseline.promise;
  };

  const waitForChange = async (seen: number): Promise<number> => {
    if (!isPosition(seen)) {
      throw new Error(`Checkpoint must be an integer of at least -1, got ${seen}.`);
    }
    await getCheckpoint();
    const known = current;
    if (stopped || known === undefined) {
      throw stoppedError();
    }
    if (known !== seen) {
      return known;
    }
    return new Promise((resolve, reject) => {
      const latest = current;
      if (stopped || latest === undefined) {
        reject(stoppedError());
        return;
      }
      if (latest !== seen) {
        resolve(latest);
        return;
      }
      waiters.push({ resolve, reject });
      kick();
    });
  };

  const stop = (): void => {
    if (stopped) {
      return;
    }
    stopped = true;
    abortInFlight?.();
    const error = stoppedError();
    const pending = waiters;
    waiters = [];
    pending.forEach((waiter) => waiter.reject(error));
    baseline?.reject(error);
    baseline = undefined;
  };

  return { getCheckpoint, waitForChange, stop };
};
