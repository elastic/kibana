/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import { errors as EsErrors } from '@elastic/elasticsearch';

import { retryTransientEsErrors } from './retry';

/** Settles the retries, running their backoff timers. */
const run = async <T>(promise: Promise<T>): Promise<T> => {
  const [result] = await Promise.all([promise, jest.runAllTimersAsync()]);
  return result;
};

describe('retryTransientErrors', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("doesn't retry if operation is successful", async () => {
    const esCallMock = jest.fn().mockResolvedValue('success');
    expect(await run(retryTransientEsErrors(esCallMock))).toEqual('success');
    expect(esCallMock).toHaveBeenCalledTimes(1);
  });

  it('logs an warning message on retry', async () => {
    const logger = loggerMock.create();
    const esCallMock = jest
      .fn()
      .mockRejectedValueOnce(new EsErrors.ConnectionError('foo'))
      .mockResolvedValue('success');

    await run(retryTransientEsErrors(esCallMock, { logger }));
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0][0]).toMatch(
      'Elasticsearch operation failed with a transient Elasticsearch error, retry 1 of 5: foo'
    );
  });

  it('retries with an exponential backoff, waiting at least 2, 4, 8 and 16 seconds', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const esCallMock = jest.fn().mockResolvedValue('success');
    Array.from({ length: 4 }).forEach(() =>
      esCallMock.mockRejectedValueOnce(new EsErrors.ConnectionError('foo'))
    );

    const result = retryTransientEsErrors(esCallMock);
    const callsJustBeforeEachRetry: number[] = [];
    for (const delayMs of [2_000, 4_000, 8_000, 16_000]) {
      await jest.advanceTimersByTimeAsync(delayMs - 1);
      callsJustBeforeEachRetry.push(esCallMock.mock.calls.length);
      await jest.advanceTimersByTimeAsync(1);
    }

    expect(await result).toEqual('success');
    expect(callsJustBeforeEachRetry).toEqual([1, 2, 3, 4]);
    expect(esCallMock).toHaveBeenCalledTimes(5);
  });

  it('retries each supported error type', async () => {
    const errors = [
      new EsErrors.NoLivingConnectionsError('no living connection', {
        warnings: [],
        meta: {} as any,
      }),
      new EsErrors.ConnectionError('no connection'),
      new EsErrors.TimeoutError('timeout'),
      new EsErrors.ResponseError({ statusCode: 503, meta: {} as any, warnings: [] }),
      new EsErrors.ResponseError({ statusCode: 408, meta: {} as any, warnings: [] }),
      new EsErrors.ResponseError({ statusCode: 410, meta: {} as any, warnings: [] }),
    ];

    for (const error of errors) {
      const esCallMock = jest.fn().mockRejectedValueOnce(error).mockResolvedValue('success');
      expect(await run(retryTransientEsErrors(esCallMock))).toEqual('success');
      expect(esCallMock).toHaveBeenCalledTimes(2);
    }
  });

  it('does not retry unsupported errors', async () => {
    const error = new Error('foo!');
    const esCallMock = jest.fn().mockRejectedValueOnce(error).mockResolvedValue('success');
    await expect(run(retryTransientEsErrors(esCallMock))).rejects.toThrow(error);
    expect(esCallMock).toHaveBeenCalledTimes(1);
  });
});
