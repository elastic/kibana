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
import { createIO } from './io';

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
    /** Answers the open long polls with a checkpoint they saw earlier, as a slow response would. */
    answerLongPollsLate: (seen: number) => release(() => answer(seen)),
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
    requests: () => client.fleet.globalCheckpoints.mock.calls.length,
  };
};

type FakeEventsIndex = ReturnType<typeof createFakeEventsIndex>;

const createHarness = () => {
  const fake = createFakeEventsIndex();
  const lifetime = new AbortController();
  const io = createIO({ client: fake.client, signal: lifetime.signal });
  return { fake, io, stop: () => lifetime.abort() };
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

const responseError = (statusCode: number, type?: string) =>
  new esErrors.ResponseError(
    elasticsearchClientMock.createApiResponse({
      statusCode,
      body: type ? { error: { type } } : {},
    })
  );

const retryableFailure = { type: 'retryable_failure', message: expect.any(String) };

describe('createIO', () => {
  describe('readCheckpoint', () => {
    it('reads the checkpoint again on every call', async () => {
      const { fake, io } = createHarness();
      fake.setCheckpoint(4);
      await expect(io.readCheckpoint()).resolves.toEqual({ type: 'checkpoint', checkpoint: 4 });

      fake.setCheckpoint(6);

      await expect(io.readCheckpoint()).resolves.toEqual({ type: 'checkpoint', checkpoint: 6 });
      expect(fake.requests()).toBe(2);
      expect(fake.openLongPolls()).toBe(0);
    });

    it.each([
      ['an unassigned checkpoint', (fake: FakeEventsIndex) => fake.setCheckpoint(-2)],
      ['an empty body', (fake: FakeEventsIndex) => fake.emptyNextResponse()],
      ['a connection error', (fake: FakeEventsIndex) => fake.failNextRequest(connectionError())],
      ['a 503', (fake: FakeEventsIndex) => fake.failNextRequest(responseError(503))],
      [
        'a missing events index',
        (fake: FakeEventsIndex) =>
          fake.failNextRequest(responseError(404, 'index_not_found_exception')),
      ],
      ['a 400', (fake: FakeEventsIndex) => fake.failNextRequest(responseError(400))],
    ])('reports %s as retryable', async (_, arrange) => {
      const { fake, io } = createHarness();
      arrange(fake);

      await expect(io.readCheckpoint()).resolves.toEqual(retryableFailure);
    });

    it('throws an error that does not come from Elasticsearch', async () => {
      const { fake, io } = createHarness();
      fake.failNextRequest(new TypeError('Cannot read properties of undefined'));

      await expect(io.readCheckpoint()).rejects.toThrow(TypeError);
    });
  });

  describe('readStartCheckpoint', () => {
    it('gives every consumer of the node the same start, even after the checkpoint moved', async () => {
      const { fake, io } = createHarness();
      fake.setCheckpoint(4);
      await expect(io.readStartCheckpoint()).resolves.toEqual({
        type: 'checkpoint',
        checkpoint: 4,
      });

      fake.setCheckpoint(9);

      await expect(io.readStartCheckpoint()).resolves.toEqual({
        type: 'checkpoint',
        checkpoint: 4,
      });
      expect(fake.requests()).toBe(1);
    });

    it('reads again after a failed start read', async () => {
      const { fake, io } = createHarness();
      fake.failNextRequest(connectionError());
      await expect(io.readStartCheckpoint()).resolves.toEqual(retryableFailure);

      fake.setCheckpoint(2);

      await expect(io.readStartCheckpoint()).resolves.toEqual({
        type: 'checkpoint',
        checkpoint: 2,
      });
    });
  });

  describe('waitForCheckpointChange', () => {
    it('reads without waiting when the node has seen no checkpoint yet', async () => {
      const { fake, io } = createHarness();
      fake.setCheckpoint(4);

      await expect(io.waitForCheckpointChange(4)).resolves.toEqual({ type: 'unchanged' });
      await expect(io.waitForCheckpointChange(2)).resolves.toEqual({
        type: 'changed',
        checkpoint: 4,
      });
      expect(fake.requests()).toBe(1);
      expect(fake.openLongPolls()).toBe(0);
    });

    it('answers a caller behind the last checkpoint seen without a request', async () => {
      const { fake, io } = createHarness();
      fake.setCheckpoint(4);
      await io.readCheckpoint();

      await expect(io.waitForCheckpointChange(-1)).resolves.toEqual({
        type: 'changed',
        checkpoint: 4,
      });
      await expect(io.waitForCheckpointChange(3)).resolves.toEqual({
        type: 'changed',
        checkpoint: 4,
      });
      expect(fake.requests()).toBe(1);
    });

    it('shares one long poll between every caller at the checkpoint', async () => {
      const { fake, io } = createHarness();
      fake.setCheckpoint(4);
      await io.readCheckpoint();

      const first = io.waitForCheckpointChange(4);
      const second = io.waitForCheckpointChange(4);
      await waitFor(() => fake.openLongPolls() === 1);
      fake.advance(6);

      await expect(Promise.all([first, second])).resolves.toEqual([
        { type: 'changed', checkpoint: 6 },
        { type: 'changed', checkpoint: 6 },
      ]);
      expect(fake.requests()).toBe(2);
    });

    it('reports a quiet timeout as unchanged, and polls again only when asked', async () => {
      const { fake, io } = createHarness();
      await io.readCheckpoint();
      const pending = io.waitForCheckpointChange(-1);

      await waitFor(() => fake.openLongPolls() === 1);
      fake.timeOutLongPolls();

      await expect(pending).resolves.toEqual({ type: 'unchanged' });
      expect(fake.openLongPolls()).toBe(0);
      expect(fake.requests()).toBe(2);
    });

    it('reports a lower checkpoint as changed', async () => {
      const { fake, io } = createHarness();
      fake.setCheckpoint(5);
      await io.readCheckpoint();
      const pending = io.waitForCheckpointChange(5);
      await waitFor(() => fake.openLongPolls() === 1);

      fake.setCheckpoint(3);
      fake.timeOutLongPolls();

      await expect(pending).resolves.toEqual({ type: 'changed', checkpoint: 3 });
    });

    it('stops answering from a checkpoint that a later read found lower', async () => {
      const { fake, io } = createHarness();
      fake.setCheckpoint(9);
      await io.readCheckpoint();
      fake.setCheckpoint(3);
      await io.readCheckpoint();

      const pending = io.waitForCheckpointChange(3);

      await waitFor(() => fake.openLongPolls() === 1);
      fake.advance(4);
      await expect(pending).resolves.toEqual({ type: 'changed', checkpoint: 4 });
    });

    it('does not mistake a late long poll answer for a lower checkpoint', async () => {
      const { fake, io } = createHarness();
      fake.setCheckpoint(5);
      await io.readCheckpoint();
      const behind = io.waitForCheckpointChange(5);
      await waitFor(() => fake.openLongPolls() === 1);

      fake.setCheckpoint(9);
      await io.readCheckpoint();
      const atNewer = io.waitForCheckpointChange(9);
      fake.answerLongPollsLate(7);

      await expect(behind).resolves.toEqual({ type: 'changed', checkpoint: 9 });
      await expect(atNewer).resolves.toEqual({ type: 'unchanged' });
    });

    it('still follows a checkpoint that a newer read found lower', async () => {
      const { fake, io } = createHarness();
      fake.setCheckpoint(9);
      await io.readCheckpoint();
      const pending = io.waitForCheckpointChange(9);
      await waitFor(() => fake.openLongPolls() === 1);

      fake.setCheckpoint(3);
      await expect(io.readCheckpoint()).resolves.toEqual({ type: 'checkpoint', checkpoint: 3 });
      fake.answerLongPollsLate(9);

      await expect(pending).resolves.toEqual({ type: 'changed', checkpoint: 3 });
    });

    it('gives every caller the failure of the shared poll, then reads without waiting', async () => {
      const { fake, io } = createHarness();
      await io.readCheckpoint();
      const first = io.waitForCheckpointChange(-1);
      const second = io.waitForCheckpointChange(-1);
      await waitFor(() => fake.openLongPolls() === 1);

      fake.failLongPolls(connectionError());

      await expect(Promise.all([first, second])).resolves.toEqual([
        retryableFailure,
        retryableFailure,
      ]);
      fake.setCheckpoint(2);
      await expect(io.waitForCheckpointChange(-1)).resolves.toEqual({
        type: 'changed',
        checkpoint: 2,
      });
      expect(fake.client.fleet.globalCheckpoints).toHaveBeenLastCalledWith(
        expect.objectContaining({ wait_for_advance: false }),
        expect.anything()
      );
    });

    it('cancels the long poll and rejects its callers when Kibana stops', async () => {
      const { fake, io, stop } = createHarness();
      await io.readCheckpoint();
      const pending = [io.waitForCheckpointChange(-1), io.waitForCheckpointChange(-1)];
      await waitFor(() => fake.openLongPolls() === 1);

      stop();

      const settled = await Promise.allSettled(pending);
      expect(settled.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
      expect(fake.openLongPolls()).toBe(0);
    });
  });

  describe('readEvents', () => {
    it('reports an Elasticsearch failure as retryable', async () => {
      const { fake, io } = createHarness();
      fake.client.fleet.search.mockRejectedValue(
        responseError(400, 'search_phase_execution_exception')
      );

      await expect(io.readEvents({ topic: 'orders', after: -1, upTo: 3 })).resolves.toEqual(
        retryableFailure
      );
    });
  });
});
