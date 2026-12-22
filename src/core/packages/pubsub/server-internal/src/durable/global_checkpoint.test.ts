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
import { GlobalCheckpointService } from './global_checkpoint';

interface WaitingRequest {
  readonly resolve: (response: estypes.FleetGlobalCheckpointsResponse) => void;
  readonly reject: (error: Error) => void;
}

/** A single-shard global checkpoint API whose long polls can be released from the test. */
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
      if (options?.signal?.aborted) {
        return Promise.reject(new esErrors.RequestAbortedError('aborted'));
      }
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
        const request: WaitingRequest = { resolve, reject };
        waiting.push(request);
        options?.signal?.addEventListener('abort', () => {
          waiting = waiting.filter((other) => other !== request);
          reject(new esErrors.RequestAbortedError('aborted'));
        });
      });
    }
  );

  const release = (response: () => estypes.FleetGlobalCheckpointsResponse) => {
    const released = waiting;
    waiting = [];
    released.forEach((request) => request.resolve(response()));
  };

  return {
    client,
    advance: (to: number) => {
      checkpoint = to;
      release(() => answer(checkpoint));
    },
    timeOutLongPolls: () => release(() => answer(checkpoint, true)),
    failLongPolls: (error: Error) => {
      const failed = waiting;
      waiting = [];
      failed.forEach((request) => request.reject(error));
    },
    setCheckpoint: (to: number) => {
      checkpoint = to;
    },
    failNextRequest: (error: Error) => failures.push(error),
    emptyNextResponse: () => {
      emptyResponses += 1;
    },
    openLongPolls: () => waiting.length,
  };
};

const waitFor = async (condition: () => boolean): Promise<void> => {
  const deadline = Date.now() + 2_000;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for the condition.');
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const connectionError = () =>
  new esErrors.ConnectionError('connect ECONNREFUSED', elasticsearchClientMock.createApiResponse());

const responseError = (statusCode: number) =>
  new esErrors.ResponseError(elasticsearchClientMock.createApiResponse({ statusCode, body: {} }));

describe('GlobalCheckpointService', () => {
  const stops: Array<() => void> = [];

  const create = (fake: ReturnType<typeof createFakeEventsIndex>, retryDelayMs = 0) => {
    const service = new GlobalCheckpointService({
      client: fake.client,
      logger: loggerMock.create(),
      initialDelayMs: retryDelayMs,
      maxDelayMs: retryDelayMs,
    });
    stops.push(() => service.stop());
    return service;
  };

  afterEach(() => {
    stops.splice(0).forEach((stop) => stop());
  });

  it('reads the checkpoint once, then returns the stored number', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(4);
    const service = create(fake);

    await expect(service.readCheckpoint()).resolves.toBe(4);
    await expect(service.readCheckpoint()).resolves.toBe(4);
    expect(fake.client.fleet.globalCheckpoints).toHaveBeenCalledTimes(1);
    expect(fake.openLongPolls()).toBe(0);
  });

  it('retries an unassigned checkpoint instead of returning it', async () => {
    const fake = createFakeEventsIndex();
    const service = create(fake);
    fake.setCheckpoint(-2);
    const reading = service.readCheckpoint();
    await waitFor(() => fake.client.fleet.globalCheckpoints.mock.calls.length >= 2);

    fake.setCheckpoint(3);

    await expect(reading).resolves.toBe(3);
  });

  it('shares one read when two callers ask before it answers', async () => {
    const fake = createFakeEventsIndex();
    const service = create(fake);
    fake.failNextRequest(connectionError());

    const [first, second] = await Promise.all([service.readCheckpoint(), service.readCheckpoint()]);

    expect(first).toBe(-1);
    expect(second).toBe(-1);
    expect(fake.client.fleet.globalCheckpoints).toHaveBeenCalledTimes(2);
  });

  it('returns the stored checkpoint without a request when the caller is behind', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(4);
    const service = create(fake);
    await service.readCheckpoint();

    await expect(service.waitForCheckpoint(-1)).resolves.toBe(4);
    await expect(service.waitForCheckpoint(3)).resolves.toBe(4);
    expect(fake.client.fleet.globalCheckpoints).toHaveBeenCalledTimes(1);
  });

  it('catches up in one request when the caller is ahead of a stale stored checkpoint', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(4);
    const service = create(fake);
    await service.readCheckpoint();
    fake.setCheckpoint(10);

    await expect(service.waitForCheckpoint(10)).resolves.toBe(10);
    expect(fake.client.fleet.globalCheckpoints).toHaveBeenCalledTimes(2);
    expect(fake.openLongPolls()).toBe(0);
  });

  it('makes a caller ahead of the index wait for a poll instead of returning at once', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(4);
    const service = create(fake);
    await service.readCheckpoint();
    let resolved = false;
    const pending = service.waitForCheckpoint(10).then((value) => {
      resolved = true;
      return value;
    });

    await waitFor(() => fake.openLongPolls() === 1);
    expect(resolved).toBe(false);
    fake.timeOutLongPolls();

    await expect(pending).resolves.toBe(4);
  });

  it('recovers after a poll reports a lower checkpoint', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(5);
    const service = create(fake);
    const pending = service.waitForCheckpoint(await service.readCheckpoint());
    await waitFor(() => fake.openLongPolls() === 1);

    fake.setCheckpoint(3);
    fake.timeOutLongPolls();
    await expect(pending).resolves.toBe(3);

    const again = service.waitForCheckpoint(5);
    await waitFor(() => fake.openLongPolls() === 1);
    fake.advance(8);
    await expect(again).resolves.toBe(8);
  });

  it('shares one long poll, and a caller that is behind does not join it', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(4);
    const service = create(fake);
    const seen = await service.readCheckpoint();
    const first = service.waitForCheckpoint(seen);
    const second = service.waitForCheckpoint(seen);

    await waitFor(() => fake.openLongPolls() === 1);
    await expect(service.waitForCheckpoint(-1)).resolves.toBe(4);
    expect(fake.openLongPolls()).toBe(1);

    fake.advance(6);
    await expect(Promise.all([first, second])).resolves.toEqual([6, 6]);
    await expect(service.readCheckpoint()).resolves.toBe(6);
    expect(fake.client.fleet.globalCheckpoints).toHaveBeenCalledTimes(2);
  });

  it('returns the same checkpoint after a quiet timeout, and polls again only when asked', async () => {
    const fake = createFakeEventsIndex();
    const service = create(fake);
    const seen = await service.readCheckpoint();
    const pending = service.waitForCheckpoint(seen);

    await waitFor(() => fake.openLongPolls() === 1);
    fake.timeOutLongPolls();
    await expect(pending).resolves.toBe(seen);
    expect(fake.openLongPolls()).toBe(0);

    fake.advance(0);
    await expect(service.waitForCheckpoint(seen)).resolves.toBe(0);
  });

  it('uses the checkpoint a timed-out poll returns when it moved', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(2);
    const service = create(fake);
    const pending = service.waitForCheckpoint(await service.readCheckpoint());
    await waitFor(() => fake.openLongPolls() === 1);
    const calls = fake.client.fleet.globalCheckpoints.mock.calls.length;

    fake.setCheckpoint(4);
    fake.timeOutLongPolls();

    await expect(pending).resolves.toBe(4);
    expect(fake.client.fleet.globalCheckpoints).toHaveBeenCalledTimes(calls);
  });

  it('retries any failed long poll, transient or not, without rejecting the caller', async () => {
    const fake = createFakeEventsIndex();
    const service = create(fake);
    const pending = service.waitForCheckpoint(await service.readCheckpoint());
    await waitFor(() => fake.openLongPolls() === 1);

    fake.failLongPolls(connectionError());
    await waitFor(() => fake.openLongPolls() === 1);
    fake.failLongPolls(responseError(400));
    await waitFor(() => fake.openLongPolls() === 1);
    fake.advance(1);

    await expect(pending).resolves.toBe(1);
  });

  it('retries a failed first read, transient or not', async () => {
    const fake = createFakeEventsIndex();
    fake.advance(2);
    const service = create(fake);
    fake.failNextRequest(responseError(404));
    fake.emptyNextResponse();

    await expect(service.readCheckpoint()).resolves.toBe(2);
    expect(fake.client.fleet.globalCheckpoints).toHaveBeenCalledTimes(3);
  });

  it('retries an empty checkpoint body instead of returning it', async () => {
    const fake = createFakeEventsIndex();
    const service = create(fake);
    const seen = await service.readCheckpoint();
    fake.emptyNextResponse();
    const pending = service.waitForCheckpoint(seen);

    await waitFor(() => fake.openLongPolls() === 1);
    expect(fake.client.fleet.globalCheckpoints).toHaveBeenCalledTimes(3);
    fake.advance(2);

    await expect(pending).resolves.toBe(2);
  });

  it('rejects pending calls on stop, and stays stopped', async () => {
    const fake = createFakeEventsIndex();
    const service = create(fake);
    const pending = service.waitForCheckpoint(await service.readCheckpoint());
    await waitFor(() => fake.openLongPolls() === 1);

    service.stop();
    service.stop();

    await expect(pending).rejects.toThrow('Checkpoint service stopped.');
    await expect(service.readCheckpoint()).rejects.toThrow('Checkpoint service stopped.');
    expect(fake.openLongPolls()).toBe(0);
  });

  it('rejects at once on stop during a retry delay, and sends no further request', async () => {
    const fake = createFakeEventsIndex();
    const service = create(fake, 60_000);
    const pending = service.waitForCheckpoint(await service.readCheckpoint());
    await waitFor(() => fake.openLongPolls() === 1);
    fake.failLongPolls(connectionError());
    const calls = fake.client.fleet.globalCheckpoints.mock.calls.length;

    service.stop();

    await expect(pending).rejects.toThrow('Checkpoint service stopped.');
    expect(fake.client.fleet.globalCheckpoints).toHaveBeenCalledTimes(calls);
  });

  it('rejects a first read that is still retrying when stop runs', async () => {
    const fake = createFakeEventsIndex();
    const service = create(fake, 60_000);
    fake.failNextRequest(connectionError());
    const reading = service.readCheckpoint();
    const waiting = service.waitForCheckpoint(-1);
    await waitFor(() => fake.client.fleet.globalCheckpoints.mock.calls.length === 1);

    service.stop();

    await expect(reading).rejects.toThrow('Checkpoint service stopped.');
    await expect(waiting).rejects.toThrow('Checkpoint service stopped.');
  });

  it('stops cleanly with nothing in flight', async () => {
    const fake = createFakeEventsIndex();
    const service = create(fake);

    service.stop();

    await expect(service.waitForCheckpoint(-1)).rejects.toThrow('Checkpoint service stopped.');
    expect(fake.client.fleet.globalCheckpoints).not.toHaveBeenCalled();
  });
});
