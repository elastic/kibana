/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { estypes } from '@elastic/elasticsearch';
import { errors as esErrors } from '@elastic/elasticsearch';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { loggerMock } from '@kbn/logging-mocks';
import type { Subscription } from 'rxjs';
import { createCheckpointWatcher, type CheckpointWatcherOptions } from './global_checkpoint';

interface WaitingRequest {
  readonly after: number;
  readonly resolve: (response: estypes.FleetGlobalCheckpointsResponse) => void;
  readonly reject: (error: Error) => void;
}

/**
 * The global checkpoint API of a single-shard index, with long polls that can be controlled.
 * Like Elasticsearch, a long poll without checkpoints waits for the checkpoint to pass -1.
 */
const createFakeEventsIndex = () => {
  const client = elasticsearchClientMock.createElasticsearchClient();
  let checkpoint = -1;
  let waiting: WaitingRequest[] = [];
  const failures: Error[] = [];
  let holdingReads = false;
  let heldReads: Array<() => void> = [];

  const answer = (value: number, timedOut = false): estypes.FleetGlobalCheckpointsResponse => ({
    global_checkpoints: [value],
    timed_out: timedOut,
  });

  client.fleet.globalCheckpoints.mockImplementation(
    ({ wait_for_advance: waitForAdvance, checkpoints = [] }, options) => {
      const failure = failures.shift();
      if (failure) {
        return Promise.reject(failure);
      }
      const [after = -1] = checkpoints;
      if (!waitForAdvance && holdingReads) {
        const seen = answer(checkpoint);
        return new Promise((resolve) => heldReads.push(() => resolve(seen)));
      }
      if (!waitForAdvance || checkpoint > after) {
        return Promise.resolve(answer(checkpoint));
      }
      return new Promise((resolve, reject) => {
        const request: WaitingRequest = { after, resolve, reject };
        waiting.push(request);
        options?.signal?.addEventListener('abort', () => {
          waiting = waiting.filter((other) => other !== request);
          reject(new esErrors.RequestAbortedError('aborted'));
        });
      });
    }
  );

  const release = (
    predicate: (request: WaitingRequest) => boolean,
    response: () => estypes.FleetGlobalCheckpointsResponse
  ) => {
    const released = waiting.filter(predicate);
    waiting = waiting.filter((request) => !predicate(request));
    released.forEach((request) => request.resolve(response()));
  };

  return {
    client,
    /** Advances the checkpoint, and answers the long polls waiting below it unless `silently`. */
    advance: (to: number, { silently = false } = {}) => {
      checkpoint = to;
      if (!silently) {
        release(
          (request) => checkpoint > request.after,
          () => answer(checkpoint)
        );
      }
    },
    timeOutLongPolls: () =>
      release(
        () => true,
        () => answer(checkpoint, true)
      ),
    /** Fails the open long polls, as when the shard closes. */
    failLongPolls: (error: Error) => {
      const failed = waiting;
      waiting = [];
      failed.forEach((request) => request.reject(error));
    },
    /** Sets the checkpoint without answering anyone, e.g. to a lower value after a recreation. */
    setCheckpoint: (to: number) => {
      checkpoint = to;
    },
    failNextRequest: (error: Error) => failures.push(error),
    openLongPolls: () => waiting.length,
    /** Reads without waiting are answered on release, with the checkpoint seen when they arrived. */
    holdReads: () => {
      holdingReads = true;
    },
    heldReads: () => heldReads.length,
    releaseHeldReads: () => {
      holdingReads = false;
      const released = heldReads;
      heldReads = [];
      released.forEach((resolve) => resolve());
    },
  };
};

const waitFor = async (condition: () => boolean, timeoutMs = 2_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for the condition.');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

describe('createCheckpointWatcher', () => {
  const subscriptions: Subscription[] = [];
  const stops: Array<() => void> = [];

  const watch = (
    fake: ReturnType<typeof createFakeEventsIndex>,
    options: Partial<CheckpointWatcherOptions> = {}
  ) => {
    const watcher = createCheckpointWatcher({
      client: fake.client,
      logger: loggerMock.create(),
      backupIntervalMs: 60_000,
      retryDelayMs: () => 0,
      ...options,
    });
    stops.push(watcher.stop);
    return watcher;
  };

  const collect = (watcher: ReturnType<typeof createCheckpointWatcher>): number[] => {
    const seen: number[] = [];
    subscriptions.push(watcher.checkpoint$.subscribe((checkpoint) => seen.push(checkpoint)));
    return seen;
  };

  afterEach(() => {
    subscriptions.splice(0).forEach((subscription) => subscription.unsubscribe());
    stops.splice(0).forEach((stop) => stop());
  });

  it('emits the current checkpoint, then every advance', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(4);
    const seen = collect(watch(fake));

    await waitFor(() => fake.openLongPolls() === 1);
    fake.advance(5);
    await waitFor(() => seen.length === 2);
    fake.advance(9);
    await waitFor(() => seen.length === 3);

    expect(seen).toEqual([4, 5, 9]);
  });

  it('polls again when a long poll times out, without emitting', async () => {
    const fake = createFakeEventsIndex();
    const seen = collect(watch(fake));

    await waitFor(() => fake.openLongPolls() === 1);
    fake.timeOutLongPolls();
    await waitFor(() => fake.openLongPolls() === 1);
    fake.advance(0);
    await waitFor(() => seen.length === 2);

    expect(seen).toEqual([-1, 0]);
  });

  it('polls again after an error, and still sees the next advance', async () => {
    const fake = createFakeEventsIndex();
    const logger = loggerMock.create();
    fake.failNextRequest(new esErrors.ConnectionError('connect ECONNREFUSED'));
    const seen = collect(watch(fake, { logger }));

    await waitFor(() => fake.openLongPolls() === 1);
    fake.advance(3);
    await waitFor(() => seen.length === 2);

    expect(seen).toEqual([-1, 3]);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('connect ECONNREFUSED'));
  });

  it('starts again from the current checkpoint after a long poll fails, even if it is lower', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(5);
    const seen = collect(watch(fake));
    await waitFor(() => fake.openLongPolls() === 1);

    fake.setCheckpoint(-1);
    fake.failLongPolls(new Error('index_not_found_exception'));
    await waitFor(() => seen.length === 2);
    await waitFor(() => fake.openLongPolls() === 1);
    fake.advance(0);
    await waitFor(() => seen.length === 3);

    expect(seen).toEqual([5, -1, 0]);
  });

  it('ignores a backup answer that arrives after a newer one', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(5);
    const seen = collect(watch(fake, { backupIntervalMs: 10 }));
    await waitFor(() => fake.openLongPolls() === 1);

    fake.holdReads();
    await waitFor(() => fake.heldReads() === 1);
    fake.advance(6);
    await waitFor(() => seen.length === 2);
    fake.releaseHeldReads();
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(seen).toEqual([5, 6]);
  });

  it('backs off longer after each consecutive error, and starts over after a success', async () => {
    const fake = createFakeEventsIndex();
    const retryDelayMs = jest.fn(() => 0);
    [1, 2].forEach(() =>
      fake.failNextRequest(new esErrors.ConnectionError('connect ECONNREFUSED'))
    );
    collect(watch(fake, { retryDelayMs }));
    await waitFor(() => fake.openLongPolls() === 1);

    fake.failLongPolls(new esErrors.ConnectionError('connect ECONNREFUSED'));
    await waitFor(() => retryDelayMs.mock.calls.length === 3);

    expect(retryDelayMs.mock.calls).toEqual([[1], [2], [1]]);
  });

  it('logs every error once the interval has passed', async () => {
    const fake = createFakeEventsIndex();
    const logger = loggerMock.create();
    [1, 2, 3].forEach(() =>
      fake.failNextRequest(new esErrors.ConnectionError('connect ECONNREFUSED'))
    );
    collect(watch(fake, { logger, errorLogIntervalMs: 0 }));

    await waitFor(() => fake.openLongPolls() === 1);

    expect(logger.warn).toHaveBeenCalledTimes(3);
  });

  it('logs repeated errors at most once per interval', async () => {
    const fake = createFakeEventsIndex();
    const logger = loggerMock.create();
    [1, 2, 3].forEach(() =>
      fake.failNextRequest(new esErrors.ConnectionError('connect ECONNREFUSED'))
    );
    collect(watch(fake, { logger, errorLogIntervalMs: 60_000 }));

    await waitFor(() => fake.openLongPolls() === 1);

    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('opens no long poll while nobody subscribes', async () => {
    const fake = createFakeEventsIndex();
    watch(fake);

    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(fake.client.fleet.globalCheckpoints).not.toHaveBeenCalled();
  });

  it('shares one long poll, and gives a late subscriber the current checkpoint', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(7);
    const watcher = watch(fake);
    const first = collect(watcher);
    await waitFor(() => fake.openLongPolls() === 1);

    const late = collect(watcher);

    expect(late).toEqual([7]);
    expect(first).toEqual([7]);
    expect(fake.openLongPolls()).toBe(1);
  });

  it('closes the long poll when the last subscriber leaves', async () => {
    const fake = createFakeEventsIndex();
    const watcher = watch(fake);
    const subscription = watcher.checkpoint$.subscribe();
    await waitFor(() => fake.openLongPolls() === 1);

    subscription.unsubscribe();

    expect(fake.openLongPolls()).toBe(0);
  });

  it('completes and closes the long poll on stop, and stays stopped', async () => {
    const fake = createFakeEventsIndex();
    const watcher = watch(fake);
    let completed = false;
    subscriptions.push(watcher.checkpoint$.subscribe({ complete: () => (completed = true) }));
    await waitFor(() => fake.openLongPolls() === 1);

    watcher.stop();
    let completedAfterStop = false;
    subscriptions.push(
      watcher.checkpoint$.subscribe({ complete: () => (completedAfterStop = true) })
    );

    const callsAtStop = fake.client.fleet.globalCheckpoints.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(completed).toBe(true);
    expect(completedAfterStop).toBe(true);
    expect(fake.openLongPolls()).toBe(0);
    expect(fake.client.fleet.globalCheckpoints).toHaveBeenCalledTimes(callsAtStop);
  });

  it('catches an advance the long poll missed on the next backup read', async () => {
    const fake = createFakeEventsIndex();
    const seen = collect(watch(fake, { backupIntervalMs: 10 }));
    await waitFor(() => fake.openLongPolls() === 1);

    fake.advance(2, { silently: true });
    await waitFor(() => seen.length === 2);

    expect(seen).toEqual([-1, 2]);
  });
});
