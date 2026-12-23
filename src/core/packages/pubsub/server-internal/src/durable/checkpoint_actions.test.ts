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
import { createCheckpointActions } from './checkpoint_actions';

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
    requests: () => client.fleet.globalCheckpoints.mock.calls.length,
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

const responseError = (statusCode: number, type?: string) =>
  new esErrors.ResponseError(
    elasticsearchClientMock.createApiResponse({
      statusCode,
      body: type ? { error: { type } } : {},
    })
  );

describe('createCheckpointActions', () => {
  describe('readCheckpoint', () => {
    it('reads the checkpoint again on every call', async () => {
      const fake = createFakeEventsIndex();
      const { readCheckpoint } = createCheckpointActions(fake.client);
      fake.setCheckpoint(4);
      await expect(readCheckpoint()).resolves.toEqual({ type: 'checkpoint', checkpoint: 4 });

      fake.setCheckpoint(6);

      await expect(readCheckpoint()).resolves.toEqual({ type: 'checkpoint', checkpoint: 6 });
      expect(fake.requests()).toBe(2);
      expect(fake.openLongPolls()).toBe(0);
    });

    it.each([
      [
        'an unassigned checkpoint',
        (fake: ReturnType<typeof createFakeEventsIndex>) => fake.setCheckpoint(-2),
      ],
      [
        'an empty body',
        (fake: ReturnType<typeof createFakeEventsIndex>) => fake.emptyNextResponse(),
      ],
      [
        'a connection error',
        (fake: ReturnType<typeof createFakeEventsIndex>) => fake.failNextRequest(connectionError()),
      ],
      [
        'a 503',
        (fake: ReturnType<typeof createFakeEventsIndex>) =>
          fake.failNextRequest(responseError(503)),
      ],
    ])('reports %s as retryable', async (_, arrange) => {
      const fake = createFakeEventsIndex();
      arrange(fake);

      await expect(createCheckpointActions(fake.client).readCheckpoint()).resolves.toEqual({
        type: 'retryable_error',
        error: expect.any(Error),
      });
    });

    it('reports a missing events index', async () => {
      const fake = createFakeEventsIndex();
      fake.failNextRequest(responseError(404, 'index_not_found_exception'));

      await expect(createCheckpointActions(fake.client).readCheckpoint()).resolves.toEqual({
        type: 'index_not_found',
      });
    });

    it('throws an error a machine is not expected to handle', async () => {
      const fake = createFakeEventsIndex();
      fake.failNextRequest(responseError(400));

      await expect(createCheckpointActions(fake.client).readCheckpoint()).rejects.toThrow(
        esErrors.ResponseError
      );
    });
  });

  describe('waitForChange', () => {
    it('reads without waiting when the node has seen no checkpoint yet', async () => {
      const fake = createFakeEventsIndex();
      fake.setCheckpoint(4);
      const { waitForChange } = createCheckpointActions(fake.client);

      await expect(waitForChange(4)()).resolves.toEqual({ type: 'unchanged' });
      await expect(waitForChange(2)()).resolves.toEqual({ type: 'changed', checkpoint: 4 });
      expect(fake.requests()).toBe(1);
      expect(fake.openLongPolls()).toBe(0);
    });

    it('answers a caller behind the last checkpoint seen without a request', async () => {
      const fake = createFakeEventsIndex();
      fake.setCheckpoint(4);
      const { readCheckpoint, waitForChange } = createCheckpointActions(fake.client);
      await readCheckpoint();

      await expect(waitForChange(-1)()).resolves.toEqual({ type: 'changed', checkpoint: 4 });
      await expect(waitForChange(3)()).resolves.toEqual({ type: 'changed', checkpoint: 4 });
      expect(fake.requests()).toBe(1);
    });

    it('shares one long poll between every caller at the checkpoint', async () => {
      const fake = createFakeEventsIndex();
      fake.setCheckpoint(4);
      const { readCheckpoint, waitForChange } = createCheckpointActions(fake.client);
      await readCheckpoint();

      const first = waitForChange(4)();
      const second = waitForChange(4)();
      await waitFor(() => fake.openLongPolls() === 1);
      fake.advance(6);

      await expect(Promise.all([first, second])).resolves.toEqual([
        { type: 'changed', checkpoint: 6 },
        { type: 'changed', checkpoint: 6 },
      ]);
      expect(fake.requests()).toBe(2);
    });

    it('reports a quiet timeout as unchanged, and polls again only when asked', async () => {
      const fake = createFakeEventsIndex();
      const { readCheckpoint, waitForChange } = createCheckpointActions(fake.client);
      await readCheckpoint();
      const pending = waitForChange(-1)();

      await waitFor(() => fake.openLongPolls() === 1);
      fake.timeOutLongPolls();

      await expect(pending).resolves.toEqual({ type: 'unchanged' });
      expect(fake.openLongPolls()).toBe(0);
      expect(fake.requests()).toBe(2);
    });

    it('uses the checkpoint a timed-out poll returns when it moved', async () => {
      const fake = createFakeEventsIndex();
      fake.setCheckpoint(2);
      const { readCheckpoint, waitForChange } = createCheckpointActions(fake.client);
      await readCheckpoint();
      const pending = waitForChange(2)();
      await waitFor(() => fake.openLongPolls() === 1);

      fake.setCheckpoint(4);
      fake.timeOutLongPolls();

      await expect(pending).resolves.toEqual({ type: 'changed', checkpoint: 4 });
    });

    it('reports a lower checkpoint as changed', async () => {
      const fake = createFakeEventsIndex();
      fake.setCheckpoint(5);
      const { readCheckpoint, waitForChange } = createCheckpointActions(fake.client);
      await readCheckpoint();
      const pending = waitForChange(5)();
      await waitFor(() => fake.openLongPolls() === 1);

      fake.setCheckpoint(3);
      fake.timeOutLongPolls();

      await expect(pending).resolves.toEqual({ type: 'changed', checkpoint: 3 });
    });

    it('catches up in one request when the caller is ahead of the last checkpoint seen', async () => {
      const fake = createFakeEventsIndex();
      fake.setCheckpoint(4);
      const { readCheckpoint, waitForChange } = createCheckpointActions(fake.client);
      await readCheckpoint();
      fake.setCheckpoint(10);

      await expect(waitForChange(10)()).resolves.toEqual({ type: 'unchanged' });
      expect(fake.requests()).toBe(2);
      expect(fake.openLongPolls()).toBe(0);
    });

    it('stops answering from a checkpoint that a later read found lower', async () => {
      const fake = createFakeEventsIndex();
      fake.setCheckpoint(9);
      const { readCheckpoint, waitForChange } = createCheckpointActions(fake.client);
      await readCheckpoint();
      fake.setCheckpoint(3);
      await readCheckpoint();

      const pending = waitForChange(3)();

      await waitFor(() => fake.openLongPolls() === 1);
      fake.advance(4);
      await expect(pending).resolves.toEqual({ type: 'changed', checkpoint: 4 });
    });

    it('gives every caller the failure of the shared poll, then reads without waiting', async () => {
      const fake = createFakeEventsIndex();
      const { readCheckpoint, waitForChange } = createCheckpointActions(fake.client);
      await readCheckpoint();
      const first = waitForChange(-1)();
      const second = waitForChange(-1)();
      await waitFor(() => fake.openLongPolls() === 1);

      fake.failLongPolls(connectionError());

      const failure = { type: 'retryable_error', error: expect.any(esErrors.ConnectionError) };
      await expect(Promise.all([first, second])).resolves.toEqual([failure, failure]);
      fake.setCheckpoint(2);
      await expect(waitForChange(-1)()).resolves.toEqual({ type: 'changed', checkpoint: 2 });
      expect(fake.client.fleet.globalCheckpoints).toHaveBeenLastCalledWith(
        expect.objectContaining({ wait_for_advance: false }),
        expect.anything()
      );
    });

    it('rejects a caller whose signal aborts, and keeps the poll open for the others', async () => {
      const fake = createFakeEventsIndex();
      const { readCheckpoint, waitForChange } = createCheckpointActions(fake.client);
      await readCheckpoint();
      const leaving = new AbortController();
      const left = waitForChange(-1)(leaving.signal);
      const staying = waitForChange(-1)(new AbortController().signal);
      await waitFor(() => fake.openLongPolls() === 1);

      leaving.abort(new Error('Machine stopped.'));

      await expect(left).rejects.toThrow('Machine stopped.');
      expect(fake.openLongPolls()).toBe(1);
      fake.advance(1);
      await expect(staying).resolves.toEqual({ type: 'changed', checkpoint: 1 });
    });

    it('cancels the long poll when the last caller aborts', async () => {
      const fake = createFakeEventsIndex();
      const { readCheckpoint, waitForChange } = createCheckpointActions(fake.client);
      await readCheckpoint();
      const controllers = [new AbortController(), new AbortController()];
      const pending = controllers.map((controller) => waitForChange(-1)(controller.signal));
      await waitFor(() => fake.openLongPolls() === 1);

      controllers.forEach((controller) => controller.abort());

      await Promise.allSettled(pending);
      expect(fake.openLongPolls()).toBe(0);
      const next = waitForChange(-1)();
      await waitFor(() => fake.openLongPolls() === 1);
      fake.advance(0);
      await expect(next).resolves.toEqual({ type: 'changed', checkpoint: 0 });
    });

    it('sends no request for a caller whose signal already aborted', async () => {
      const fake = createFakeEventsIndex();
      const controller = new AbortController();
      controller.abort();

      await expect(
        createCheckpointActions(fake.client).waitForChange(-1)(controller.signal)
      ).rejects.toThrow();
      expect(fake.requests()).toBe(0);
    });

    it.each([-2, 1.5, Number.NaN])('rejects the position %s', async (after) => {
      const fake = createFakeEventsIndex();

      await expect(createCheckpointActions(fake.client).waitForChange(after)()).rejects.toThrow(
        'Position must be an integer of at least -1'
      );
      expect(fake.requests()).toBe(0);
    });
  });
});
