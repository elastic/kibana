/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ElasticsearchClient } from '@kbn/core-elasticsearch-server';
import { toExpectedFailure, type Action, type ExpectedFailure } from './action';
import { EVENTS_INDEX } from './events_index';

/** The server answers a quiet poll after 20 seconds. The client waits 15 seconds longer, because a
 * client timeout marks the Elasticsearch node dead and moves all Kibana traffic off it. */
const LONG_POLL_TIMEOUT = '20s';
const LONG_POLL_REQUEST_TIMEOUT_MS = 35_000;

export type ReadCheckpointResult =
  | { readonly type: 'checkpoint'; readonly checkpoint: number }
  | ExpectedFailure;

export type WaitForChangeResult =
  /** Differs from the caller's position: higher, or lower after a failover or a recreated index. */
  | { readonly type: 'changed'; readonly checkpoint: number }
  /** Still the caller's position when the long poll timed out. */
  | { readonly type: 'unchanged' }
  | ExpectedFailure;

export interface CheckpointActions {
  /** Reads the global checkpoint of the events index without waiting. */
  readonly readCheckpoint: Action<ReadCheckpointResult>;
  /**
   * Waits for the global checkpoint to differ from `after`, for about 20 seconds. Every caller on
   * the node shares one request, and a caller behind the last checkpoint seen gets it at once.
   */
  readonly waitForChange: (after: number) => Action<WaitForChangeResult>;
}

interface SharedPoll {
  readonly result: Promise<ReadCheckpointResult>;
  readonly controller: AbortController;
  waiters: number;
}

/** Create once per node, and share with every machine, so the node keeps a single long poll. */
export const createCheckpointActions = (client: ElasticsearchClient): CheckpointActions => {
  /** The last checkpoint a request on this node returned; cleared by a failure. */
  let latest: number | undefined;
  let shared: SharedPoll | undefined;

  const remember = (result: ReadCheckpointResult): ReadCheckpointResult => {
    latest = result.type === 'checkpoint' ? result.checkpoint : undefined;
    return result;
  };

  const readCheckpoint: Action<ReadCheckpointResult> = (signal) =>
    settle(fetchCheckpoint(client, signal)).then(remember);

  /** Polls on the last checkpoint seen, or reads at once when there is none. */
  const startPoll = (): SharedPoll => {
    const controller = new AbortController();
    const request =
      latest === undefined
        ? fetchCheckpoint(client, controller.signal)
        : pollCheckpoint(client, latest, controller.signal);
    const result = settle(request).then(remember);
    const poll: SharedPoll = { result, controller, waiters: 0 };
    // Also handles the rejection when every waiter left before the request settled.
    result.then(
      () => forget(poll),
      () => forget(poll)
    );
    return poll;
  };

  const forget = (poll: SharedPoll): void => {
    if (shared === poll) {
      shared = undefined;
    }
  };

  /** The last waiter to leave cancels the request, so a node with no waiter has no long poll. */
  const leave = (poll: SharedPoll): void => {
    poll.waiters -= 1;
    if (poll.waiters === 0) {
      forget(poll);
      poll.controller.abort();
    }
  };

  const waitForChange =
    (after: number): Action<WaitForChangeResult> =>
    async (signal) => {
      if (!Number.isSafeInteger(after) || after < -1) {
        throw new Error(`Position must be an integer of at least -1, got ${after}.`);
      }
      signal?.throwIfAborted();
      if (latest !== undefined && latest > after) {
        return { type: 'changed', checkpoint: latest };
      }
      shared ??= startPoll();
      const poll = shared;
      poll.waiters += 1;
      try {
        const result = await raceAbort(poll.result, signal);
        if (result.type !== 'checkpoint') {
          return result;
        }
        return result.checkpoint === after
          ? { type: 'unchanged' }
          : { type: 'changed', checkpoint: result.checkpoint };
      } finally {
        leave(poll);
      }
    };

  return { readCheckpoint, waitForChange };
};

const fetchCheckpoint = async (
  client: ElasticsearchClient,
  signal?: AbortSignal
): Promise<ReadCheckpointResult> => {
  const { global_checkpoints: checkpoints } = await client.fleet.globalCheckpoints(
    { index: EVENTS_INDEX, wait_for_advance: false },
    { signal }
  );
  return checkpointFrom(checkpoints);
};

/** A timeout answers with the current checkpoint, which may equal `seen`. */
const pollCheckpoint = async (
  client: ElasticsearchClient,
  seen: number,
  signal: AbortSignal
): Promise<ReadCheckpointResult> => {
  const { global_checkpoints: checkpoints } = await client.fleet.globalCheckpoints(
    {
      index: EVENTS_INDEX,
      wait_for_advance: true,
      checkpoints: [seen],
      timeout: LONG_POLL_TIMEOUT,
    },
    { signal, requestTimeout: LONG_POLL_REQUEST_TIMEOUT_MS, maxRetries: 0 }
  );
  return checkpointFrom(checkpoints);
};

const settle = (request: Promise<ReadCheckpointResult>): Promise<ReadCheckpointResult> =>
  request.catch(toExpectedFailure);

/** Below -1 means unassigned (-2), which no caller can use as a position. */
const checkpointFrom = (checkpoints: readonly number[] | undefined): ReadCheckpointResult => {
  const checkpoint = checkpoints?.[0];
  if (checkpoint == null || checkpoint < -1) {
    return {
      type: 'retryable_error',
      error: new Error(`Global checkpoint of ${EVENTS_INDEX} is missing or unassigned.`),
    };
  }
  return { type: 'checkpoint', checkpoint };
};

/** Rejects when `signal` aborts; the listener is removed once `promise` settles. */
const raceAbort = <T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> => {
  if (signal === undefined) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
};
