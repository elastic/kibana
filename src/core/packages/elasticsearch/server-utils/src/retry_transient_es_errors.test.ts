/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { errors as esErrors } from '@elastic/elasticsearch';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { getRetryDelayMs, retryTransientEsErrors } from './retry_transient_es_errors';

const responseError = (statusCode: number) =>
  new esErrors.ResponseError(elasticsearchClientMock.createApiResponse({ statusCode, body: {} }));

const connectionError = () =>
  new esErrors.ConnectionError('connect ECONNREFUSED', elasticsearchClientMock.createApiResponse());

/** Fails with the given errors, one per call, then resolves with `'done'`. */
const failingWith = (...failures: Error[]) => {
  const remaining = [...failures];
  const call = jest.fn(async () => {
    const failure = remaining.shift();
    if (failure) {
      throw failure;
    }
    return 'done';
  });
  return call;
};

describe('retryTransientEsErrors', () => {
  const logger = loggingSystemMock.createLogger();
  const options = { logger, operation: 'create index .test', initialDelayMs: 1, maxDelayMs: 4 };

  beforeEach(() => jest.clearAllMocks());

  it('resolves with the result of a call that succeeds after transient errors', async () => {
    const call = failingWith(connectionError(), responseError(503), responseError(429));

    await expect(retryTransientEsErrors(call, options)).resolves.toBe('done');
    expect(call).toHaveBeenCalledTimes(4);
  });

  it('warns before each retry, naming the operation', async () => {
    await retryTransientEsErrors(failingWith(connectionError()), options);

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0][0]).toMatch(/^create index \.test failed .* retry 1 of 3/);
  });

  it('rethrows a non-transient error without retrying', async () => {
    const conflict = responseError(409);
    const call = failingWith(conflict);

    await expect(retryTransientEsErrors(call, options)).rejects.toBe(conflict);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('rethrows an error that does not come from the Elasticsearch client without retrying', async () => {
    const call = failingWith(new Error('Index has 2 primary shards'));

    await expect(retryTransientEsErrors(call, options)).rejects.toThrow('2 primary shards');
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('rethrows the last transient error once the retries are exhausted', async () => {
    const last = responseError(503);
    const call = failingWith(connectionError(), connectionError(), last);

    await expect(retryTransientEsErrors(call, { ...options, maxRetries: 2 })).rejects.toBe(last);
    expect(call).toHaveBeenCalledTimes(3);
  });

  it('does not retry at all with `maxRetries: 0`', async () => {
    const call = failingWith(connectionError());

    await expect(retryTransientEsErrors(call, { ...options, maxRetries: 0 })).rejects.toThrow(
      'ECONNREFUSED'
    );
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('names the call "Elasticsearch operation" when no operation is given', async () => {
    await retryTransientEsErrors(failingWith(connectionError()), {
      ...options,
      operation: undefined,
    });

    expect(logger.warn.mock.calls[0][0]).toMatch(/^Elasticsearch operation failed .* retry 1 of 3/);
  });

  it('retries without a limit with `maxRetries: Infinity`', async () => {
    const call = failingWith(...Array.from({ length: 12 }, () => responseError(429)));

    await expect(retryTransientEsErrors(call, { ...options, maxRetries: Infinity })).resolves.toBe(
      'done'
    );
    expect(call).toHaveBeenCalledTimes(13);
    expect(logger.warn.mock.calls[11][0]).toMatch(/retry 12: /);
  });

  it('retries the errors a custom `isRetryable` accepts, given the retry number', async () => {
    const isRetryable = jest.fn((error: Error, retry: number) => retry < 3);
    const call = failingWith(new Error('a'), new Error('b'), new Error('c'));

    await expect(retryTransientEsErrors(call, { ...options, isRetryable })).rejects.toThrow('c');
    expect(call).toHaveBeenCalledTimes(3);
    expect(isRetryable.mock.calls.map(([, retry]) => retry)).toEqual([1, 2, 3]);
  });
});

describe('getRetryDelayMs', () => {
  const withRandom = (value: number, run: () => number): number => {
    const random = jest.spyOn(Math, 'random').mockReturnValue(value);
    try {
      return run();
    } finally {
      random.mockRestore();
    }
  };

  it('doubles from the initial delay, between one and two times the base', () => {
    expect(withRandom(0, () => getRetryDelayMs(1, 1_000, 30_000))).toBe(1_000);
    expect(withRandom(0.999, () => getRetryDelayMs(1, 1_000, 30_000))).toBeCloseTo(1_999);
    expect(withRandom(0, () => getRetryDelayMs(3, 1_000, 30_000))).toBe(4_000);
  });

  it('keeps spreading delays at the cap, and never exceeds it', () => {
    const lowest = withRandom(0, () => getRetryDelayMs(40, 1_000, 30_000));
    const highest = withRandom(0.999, () => getRetryDelayMs(40, 1_000, 30_000));

    expect(lowest).toBe(15_000);
    expect(highest).toBeGreaterThan(29_000);
    expect(highest).toBeLessThan(30_000);
  });
});
