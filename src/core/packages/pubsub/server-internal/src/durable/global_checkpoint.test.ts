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
import { createCheckpointSource, type CheckpointSourceOptions } from './global_checkpoint';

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
  let emptyResponses = 0;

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
      if (emptyResponses > 0) {
        emptyResponses -= 1;
        return Promise.resolve({ global_checkpoints: [], timed_out: false });
      }
      const [after = -1] = checkpoints;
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
    /** Advances the checkpoint, and answers the long polls waiting below it. */
    advance: (to: number) => {
      checkpoint = to;
      release(
        (request) => checkpoint > request.after,
        () => answer(checkpoint)
      );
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
    /** The next response has no checkpoint, as a malformed body would. */
    emptyNextResponse: () => {
      emptyResponses += 1;
    },
    openLongPolls: () => waiting.length,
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

describe('createCheckpointSource', () => {
  const stops: Array<() => void> = [];

  const create = (
    fake: ReturnType<typeof createFakeEventsIndex>,
    options: Partial<CheckpointSourceOptions> = {}
  ) => {
    const source = createCheckpointSource({
      client: fake.client,
      logger: loggerMock.create(),
      retryDelayMs: () => 0,
      ...options,
    });
    stops.push(source.stop);
    return source;
  };

  afterEach(() => {
    stops.splice(0).forEach((stop) => stop());
  });

  it('returns the current checkpoint without a long poll, then the next one', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(4);
    const source = create(fake);

    await expect(source.getCheckpoint()).resolves.toBe(4);
    expect(fake.openLongPolls()).toBe(0);

    const next = source.waitForChange(4);
    await waitFor(() => fake.openLongPolls() === 1);
    fake.advance(5);
    await expect(next).resolves.toBe(5);
    expect(fake.openLongPolls()).toBe(0);

    const after = source.waitForChange(5);
    await waitFor(() => fake.openLongPolls() === 1);
    fake.advance(9);
    await expect(after).resolves.toBe(9);
  });

  it('keeps a quiet long poll pending and polls again', async () => {
    const fake = createFakeEventsIndex();
    const source = create(fake);
    const seen = await source.getCheckpoint();
    let resolved = false;
    const pending = source.waitForChange(seen).then((value) => {
      resolved = true;
      return value;
    });

    await waitFor(() => fake.openLongPolls() === 1);
    fake.timeOutLongPolls();
    await waitFor(() => fake.openLongPolls() === 1);
    expect(resolved).toBe(false);

    fake.advance(0);
    await expect(pending).resolves.toBe(0);
  });

  it('uses the checkpoint a timed-out poll returns when it moved', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(2);
    const source = create(fake);
    const pending = source.waitForChange(await source.getCheckpoint());
    await waitFor(() => fake.openLongPolls() === 1);
    const calls = fake.client.fleet.globalCheckpoints.mock.calls.length;

    fake.setCheckpoint(4);
    fake.timeOutLongPolls();

    await expect(pending).resolves.toBe(4);
    expect(fake.client.fleet.globalCheckpoints).toHaveBeenCalledTimes(calls);
    expect(fake.openLongPolls()).toBe(0);
  });

  it('reports a lower checkpoint from a timed-out poll', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(5);
    const source = create(fake);
    const pending = source.waitForChange(await source.getCheckpoint());
    await waitFor(() => fake.openLongPolls() === 1);

    fake.setCheckpoint(-1);
    fake.timeOutLongPolls();

    await expect(pending).resolves.toBe(-1);
  });

  it('polls again after an error, and still sees the next advance', async () => {
    const fake = createFakeEventsIndex();
    const logger = loggerMock.create();
    fake.failNextRequest(new esErrors.ConnectionError('connect ECONNREFUSED'));
    const source = create(fake, { logger });

    await expect(source.getCheckpoint()).resolves.toBe(-1);
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('connect ECONNREFUSED'));

    const next = source.waitForChange(-1);
    await waitFor(() => fake.openLongPolls() === 1);
    fake.advance(3);
    await expect(next).resolves.toBe(3);
  });

  it('resolves with the checkpoint read after a long poll fails, even when it is lower', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(5);
    const source = create(fake);
    const pending = source.waitForChange(await source.getCheckpoint());
    await waitFor(() => fake.openLongPolls() === 1);

    fake.setCheckpoint(-1);
    fake.failLongPolls(new Error('index_not_found_exception'));

    await expect(pending).resolves.toBe(-1);
  });

  it('does not resolve when the read after an error repeats the checkpoint', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(5);
    const source = create(fake);
    let resolved = false;
    const pending = source.waitForChange(await source.getCheckpoint()).then((value) => {
      resolved = true;
      return value;
    });
    await waitFor(() => fake.openLongPolls() === 1);

    fake.failLongPolls(new esErrors.ConnectionError('socket hang up'));
    await waitFor(() => fake.openLongPolls() === 1);
    expect(resolved).toBe(false);

    fake.advance(6);
    await expect(pending).resolves.toBe(6);
  });

  it('backs off longer while the long poll keeps failing, and starts over only after one succeeds', async () => {
    const fake = createFakeEventsIndex();
    const retryDelayMs = jest.fn(() => 0);
    const source = create(fake, { retryDelayMs });
    const first = source.waitForChange(await source.getCheckpoint());
    await waitFor(() => fake.openLongPolls() === 1);

    fake.failLongPolls(new esErrors.ConnectionError('connect ECONNREFUSED'));
    await waitFor(() => fake.openLongPolls() === 1);
    fake.failLongPolls(new esErrors.ConnectionError('connect ECONNREFUSED'));
    await waitFor(() => fake.openLongPolls() === 1);

    fake.advance(1);
    await expect(first).resolves.toBe(1);

    const again = source.waitForChange(1);
    await waitFor(() => fake.openLongPolls() === 1);
    fake.failLongPolls(new esErrors.ConnectionError('connect ECONNREFUSED'));
    await waitFor(() => retryDelayMs.mock.calls.length === 3);
    again.catch(() => undefined);

    expect(retryDelayMs.mock.calls).toEqual([[1], [2], [1]]);
  });

  it('logs every error once the interval has passed', async () => {
    const fake = createFakeEventsIndex();
    const logger = loggerMock.create();
    [1, 2, 3].forEach(() =>
      fake.failNextRequest(new esErrors.ConnectionError('connect ECONNREFUSED'))
    );
    const source = create(fake, { logger, errorLogIntervalMs: 0 });

    await expect(source.getCheckpoint()).resolves.toBe(-1);

    expect(logger.warn).toHaveBeenCalledTimes(3);
  });

  it('logs repeated errors at most once per interval', async () => {
    const fake = createFakeEventsIndex();
    const logger = loggerMock.create();
    [1, 2, 3].forEach(() =>
      fake.failNextRequest(new esErrors.ConnectionError('connect ECONNREFUSED'))
    );
    const source = create(fake, { logger, errorLogIntervalMs: 60_000 });

    await expect(source.getCheckpoint()).resolves.toBe(-1);

    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('does not retry an empty checkpoint body as a value', async () => {
    const fake = createFakeEventsIndex();
    fake.emptyNextResponse();
    const source = create(fake);

    await expect(source.getCheckpoint()).resolves.toBe(-1);
    expect(fake.client.fleet.globalCheckpoints).toHaveBeenCalledTimes(2);
  });

  it('reads once when two callers ask for the baseline together', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(3);
    const source = create(fake);

    await expect(Promise.all([source.getCheckpoint(), source.getCheckpoint()])).resolves.toEqual([
      3, 3,
    ]);

    expect(fake.client.fleet.globalCheckpoints).toHaveBeenCalledTimes(1);
  });

  it('opens no request until someone asks, and no long poll until someone waits at the tip', async () => {
    const fake = createFakeEventsIndex();
    const source = create(fake);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fake.client.fleet.globalCheckpoints).not.toHaveBeenCalled();

    await source.getCheckpoint();
    expect(fake.openLongPolls()).toBe(0);
    expect(fake.client.fleet.globalCheckpoints).toHaveBeenCalledTimes(1);
  });

  it('shares one long poll, and a late caller gets the stored checkpoint', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(7);
    const source = create(fake);
    const current = await source.getCheckpoint();
    const first = source.waitForChange(current);
    const second = source.waitForChange(current);
    await waitFor(() => fake.openLongPolls() === 1);

    await expect(source.waitForChange(0)).resolves.toBe(7);
    await expect(source.getCheckpoint()).resolves.toBe(7);
    expect(fake.openLongPolls()).toBe(1);

    fake.advance(8);
    await expect(first).resolves.toBe(8);
    await expect(second).resolves.toBe(8);
  });

  it('returns a stored checkpoint that is behind the caller without polling', async () => {
    const fake = createFakeEventsIndex();
    const source = create(fake);

    await expect(source.waitForChange(4)).resolves.toBe(-1);
    expect(fake.openLongPolls()).toBe(0);
  });

  it('rejects an invalid checkpoint', async () => {
    const fake = createFakeEventsIndex();
    const source = create(fake);

    await expect(source.waitForChange(1.5)).rejects.toThrow('Checkpoint must be an integer');
    expect(fake.client.fleet.globalCheckpoints).not.toHaveBeenCalled();
  });

  it('rejects pending calls on stop, and stays stopped', async () => {
    const fake = createFakeEventsIndex();
    const source = create(fake);
    const pending = source.waitForChange(await source.getCheckpoint());
    await waitFor(() => fake.openLongPolls() === 1);
    const calls = fake.client.fleet.globalCheckpoints.mock.calls.length;

    source.stop();
    source.stop();

    await expect(pending).rejects.toThrow('Checkpoint source stopped');
    await expect(source.getCheckpoint()).rejects.toThrow('Checkpoint source stopped');
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(fake.openLongPolls()).toBe(0);
    expect(fake.client.fleet.globalCheckpoints).toHaveBeenCalledTimes(calls);
  });
});
