/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { random } from 'lodash';
import {
  defer,
  distinctUntilChanged,
  exhaustMap,
  interval,
  map,
  merge,
  Observable,
  ReplaySubject,
  scan,
  share,
  takeUntil,
} from 'rxjs';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { Logger } from '@kbn/logging';
import { EVENTS_INDEX } from './events_index';

/** The server answers before the client's 30 second request timeout, so a quiet index is not an error. */
const LONG_POLL_TIMEOUT = '20s';
const LONG_POLL_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_BACKUP_INTERVAL_MS = 5_000;
const DEFAULT_ERROR_LOG_INTERVAL_MS = 60_000;
const RETRY_BASE_DELAY_MS = 1_000;
const RETRY_MAX_DELAY_MS = 30_000;

/** Exponential backoff with equal jitter. */
const defaultRetryDelayMs = (consecutiveErrors: number): number => {
  const half = Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_DELAY_MS * 2 ** (consecutiveErrors - 1)) / 2;
  return half + random(half);
};

export interface CheckpointWatcherOptions {
  readonly client: ElasticsearchClient;
  readonly logger: Logger;
  /** How often the checkpoint is also read without waiting, in case a wake-up is missed. */
  readonly backupIntervalMs?: number;
  /** Delay before polling again after the n-th consecutive error. */
  readonly retryDelayMs?: (consecutiveErrors: number) => number;
  /** Errors are logged at most once per interval. */
  readonly errorLogIntervalMs?: number;
}

export interface CheckpointWatcher {
  /**
   * The global checkpoint of the events index, each time it changes, starting with its current
   * value. `-1` while the index has no events. Every subscriber shares one long poll, which only
   * runs while there is at least one subscriber. Never errors.
   *
   * It only grows, except after Elasticsearch failed to answer: a recreated index, or a new
   * primary that has not caught up yet, can report a lower checkpoint.
   */
  readonly checkpoint$: Observable<number>;
  /** Completes `checkpoint$` and aborts the open requests. */
  stop(): void;
}

/** Reads the current global checkpoint of the events index, without waiting. */
export const readGlobalCheckpoint = async (
  client: ElasticsearchClient,
  signal?: AbortSignal
): Promise<number> => {
  const {
    global_checkpoints: [checkpoint],
  } = await client.fleet.globalCheckpoints(
    { index: EVENTS_INDEX, wait_for_advance: false },
    { signal }
  );
  return checkpoint;
};

/** Resolves after `ms`, or early on abort. */
const delay = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const finish = () => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timeout = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });

/** The client aborts the signal it is given on its own timeout, so each request gets its own. */
const withRequestSignal = async <T>(
  runSignal: AbortSignal,
  request: (signal: AbortSignal) => Promise<T>
): Promise<T> => {
  const controller = new AbortController();
  const abort = () => controller.abort();
  runSignal.addEventListener('abort', abort, { once: true });
  try {
    return await request(controller.signal);
  } finally {
    runSignal.removeEventListener('abort', abort);
  }
};

interface Reading {
  readonly generation: number;
  readonly checkpoint: number;
}

const newest = (current: Reading, next: Reading): Reading =>
  next.generation > current.generation ||
  (next.generation === current.generation && next.checkpoint > current.checkpoint)
    ? next
    : current;

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const createCheckpointWatcher = ({
  client,
  logger,
  backupIntervalMs = DEFAULT_BACKUP_INTERVAL_MS,
  retryDelayMs = defaultRetryDelayMs,
  errorLogIntervalMs = DEFAULT_ERROR_LOG_INTERVAL_MS,
}: CheckpointWatcherOptions): CheckpointWatcher => {
  // Replays the stop, so subscribing after `stop()` completes at once.
  const stop$ = new ReplaySubject<void>(1);
  let lastErrorLoggedAt = -Infinity;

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

  const watch$ = defer(() => {
    // A long poll error starts a new generation: the index may have been recreated, or its primary
    // moved, so the next checkpoint may be lower. Within a generation the checkpoint only grows.
    let generation = 0;

    const longPoll$ = new Observable<Reading>((subscriber) => {
      const run = new AbortController();

      const loop = async () => {
        // Unset until the first answer, and after an error.
        let lastSeen: number | undefined;
        let consecutiveErrors = 0;
        while (!run.signal.aborted) {
          try {
            // A long poll without checkpoints waits for the checkpoint to pass -1, so on an empty
            // index it would not answer: the starting value is read without waiting.
            const {
              global_checkpoints: [checkpoint],
              timed_out: timedOut,
            } = await withRequestSignal(run.signal, (signal) =>
              lastSeen === undefined
                ? client.fleet.globalCheckpoints(
                    { index: EVENTS_INDEX, wait_for_advance: false },
                    { signal }
                  )
                : client.fleet.globalCheckpoints(
                    {
                      index: EVENTS_INDEX,
                      wait_for_advance: true,
                      checkpoints: [lastSeen],
                      timeout: LONG_POLL_TIMEOUT,
                    },
                    {
                      signal,
                      requestTimeout: LONG_POLL_REQUEST_TIMEOUT_MS,
                      retryOnTimeout: false,
                      maxRetries: 0,
                    }
                  )
            );
            consecutiveErrors = 0;
            if (!timedOut && !run.signal.aborted) {
              lastSeen = checkpoint;
              subscriber.next({ generation, checkpoint });
            }
          } catch (error) {
            if (run.signal.aborted) {
              return;
            }
            consecutiveErrors += 1;
            generation += 1;
            lastSeen = undefined;
            const retryInMs = retryDelayMs(consecutiveErrors);
            logThrottled(error, retryInMs);
            await delay(retryInMs, run.signal);
          }
        }
      };

      loop().catch((error) => {
        logger.error(
          `Stopped watching the global checkpoint of ${EVENTS_INDEX}: ${errorMessage(error)}`
        );
      });
      return () => run.abort();
    });

    /** Errors are left to the long poll, which logs them. */
    const readOnce$ = () =>
      new Observable<Reading>((subscriber) => {
        const readGeneration = generation;
        const controller = new AbortController();
        readGlobalCheckpoint(client, controller.signal).then(
          (checkpoint) => {
            subscriber.next({ generation: readGeneration, checkpoint });
            subscriber.complete();
          },
          () => subscriber.complete()
        );
        return () => controller.abort();
      });

    const backup$ = interval(backupIntervalMs).pipe(exhaustMap(readOnce$));

    // The backup read and the long poll answer out of order, so an older answer can arrive last.
    return merge(longPoll$, backup$).pipe(
      scan(newest),
      map(({ checkpoint }) => checkpoint),
      distinctUntilChanged()
    );
  });

  const checkpoint$ = watch$.pipe(
    takeUntil(stop$),
    // Late subscribers get the current checkpoint; nothing is kept once the last one leaves.
    share({ connector: () => new ReplaySubject<number>(1), resetOnRefCountZero: true })
  );

  return {
    checkpoint$,
    stop: () => {
      stop$.next();
      stop$.complete();
    },
  };
};
