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
import { distinctUntilChanged, Observable, ReplaySubject, share, takeUntil } from 'rxjs';
import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import type { Logger } from '@kbn/logging';
import { EVENTS_INDEX } from './events_index';

/** The server answers before the client's 30 second request timeout, so a quiet index is not an error. */
const LONG_POLL_TIMEOUT = '20s';
const LONG_POLL_REQUEST_TIMEOUT_MS = 30_000;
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
   * Each poll sends the last checkpoint it saw, so an advance between two polls is never missed.
   * A poll that hangs fails on the client's request timeout, and the watcher reads again.
   *
   * It only grows, except after Elasticsearch failed to answer: a recreated index, or a new
   * primary that has not caught up yet, can report a lower checkpoint.
   */
  readonly checkpoint$: Observable<number>;
  /** Completes `checkpoint$` and aborts the open requests. */
  stop(): void;
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const createCheckpointWatcher = ({
  client,
  logger,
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

  // A long poll without checkpoints waits for the checkpoint to pass -1, so on an empty index it
  // would not answer: the starting value is read without waiting.
  const readCheckpoint = async (signal: AbortSignal): Promise<number> => {
    const {
      global_checkpoints: [checkpoint],
    } = await client.fleet.globalCheckpoints(
      { index: EVENTS_INDEX, wait_for_advance: false },
      { signal }
    );
    return checkpoint;
  };

  /** Answers once the checkpoint passes `lastSeen`, or with `lastSeen` when the poll times out. */
  const longPoll = async (lastSeen: number, signal: AbortSignal): Promise<number> => {
    const {
      global_checkpoints: [checkpoint],
      timed_out: timedOut,
    } = await client.fleet.globalCheckpoints(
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
    );
    return timedOut ? lastSeen : checkpoint;
  };

  /** Logs the error, throttled, and waits before the next attempt. Returns early on abort. */
  const backOff = async (
    error: unknown,
    consecutiveErrors: number,
    signal: AbortSignal
  ): Promise<void> => {
    const retryInMs = retryDelayMs(consecutiveErrors);
    logThrottled(error, retryInMs);
    await sleep(retryInMs, undefined, { signal }).catch(() => {});
  };

  /** Emits the current checkpoint, then every answer of the long poll, until `signal` aborts. */
  const watch = async (signal: AbortSignal, emit: (checkpoint: number) => void): Promise<void> => {
    // Unset until the first answer, and after an error: the index may have been recreated, or its
    // primary moved, so the next checkpoint is read without waiting, and may be lower.
    let lastSeen: number | undefined;
    // Counts failed requests in a row. Only a long poll that answers resets it: the read without
    // waiting that follows an error can succeed while the long poll keeps failing, and resetting
    // here would keep every retry at the shortest delay.
    let consecutiveErrors = 0;
    while (!signal.aborted) {
      try {
        if (lastSeen === undefined) {
          lastSeen = await readCheckpoint(signal);
        } else {
          lastSeen = await longPoll(lastSeen, signal);
          consecutiveErrors = 0;
        }
        emit(lastSeen);
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        lastSeen = undefined;
        consecutiveErrors += 1;
        await backOff(error, consecutiveErrors, signal);
      }
    }
  };

  const longPoll$ = new Observable<number>((subscriber) => {
    const controller = new AbortController();
    void watch(controller.signal, (checkpoint) => subscriber.next(checkpoint));
    return () => controller.abort();
  });

  const checkpoint$ = longPoll$.pipe(
    // A timed-out poll, or a read after an error, can repeat the last checkpoint.
    distinctUntilChanged(),
    takeUntil(stop$),
    // One shared subscription, so every subscriber uses the same long poll. The subject keeps the
    // last checkpoint and hands it to whoever subscribes later. When the last subscriber leaves,
    // that subscription is dropped: the long poll stops, and the checkpoint is forgotten.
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
