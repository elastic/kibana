/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { realClock, type Clock } from '@kbn/core-base-server-internal';
import { loggerMock } from '@kbn/logging-mocks';
import type { ReadCheckpointResult } from './io';
import { readStartCheckpoint } from './start_checkpoint';

const answering = (...answers: Array<ReadCheckpointResult | Error>) => {
  const remaining = [...answers];
  return {
    readCheckpoint: async (): Promise<ReadCheckpointResult> => {
      const answer = remaining.shift();
      if (answer === undefined) {
        throw new Error('No answer left.');
      }
      if (answer instanceof Error) {
        throw answer;
      }
      return answer;
    },
  };
};

const recordingClock = () => {
  const waits: number[] = [];
  const clock: Clock = {
    now: () => 0,
    sleep: async (duration) => {
      waits.push(duration);
    },
  };
  return { waits, clock };
};

const FAILURE: ReadCheckpointResult = { type: 'retryable_failure', message: 'unavailable' };

describe('readStartCheckpoint', () => {
  it('resolves with the checkpoint of the first successful read', async () => {
    const { waits, clock } = recordingClock();

    await expect(
      readStartCheckpoint({
        io: answering({ type: 'checkpoint', checkpoint: 7 }),
        logger: loggerMock.create(),
        signal: new AbortController().signal,
        clock,
      })
    ).resolves.toBe(7);
    expect(waits).toEqual([]);
  });

  it('retries failed and thrown reads with growing delays, logging each', async () => {
    const { waits, clock } = recordingClock();
    const logger = loggerMock.create();

    await expect(
      readStartCheckpoint({
        io: answering(FAILURE, new TypeError('broke'), { type: 'checkpoint', checkpoint: 3 }),
        logger,
        signal: new AbortController().signal,
        clock,
      })
    ).resolves.toBe(3);

    expect(waits).toEqual([1_000, 2_000]);
    expect(logger.warn).toHaveBeenCalledWith(
      'Failed to read the global checkpoint to start delivery at: unavailable. Attempt 1, next in 1s.'
    );
    expect(logger.error).toHaveBeenCalledWith(
      'Failed to read the global checkpoint to start delivery at: broke. Attempt 2, next in 2s.'
    );
  });

  it('rejects instead of retrying once Kibana stops', async () => {
    const lifetime = new AbortController();
    const reading = readStartCheckpoint({
      io: answering(FAILURE),
      logger: loggerMock.create(),
      signal: lifetime.signal,
      clock: realClock,
    });
    await new Promise((resolve) => setImmediate(resolve));

    lifetime.abort();

    await expect(reading).rejects.toThrow();
  });
});
