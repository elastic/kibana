/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import * as Rx from 'rxjs';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { withRetries } from './with_retries';

describe('withRetries', () => {
  let logger: ReturnType<typeof loggingSystemMock.createLogger>;

  beforeEach(() => {
    jest.useFakeTimers();
    logger = loggingSystemMock.createLogger();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('resolves with the value of the first successful attempt', async () => {
    const fn = jest.fn().mockRejectedValueOnce(new Error('Oh no!')).mockResolvedValueOnce('ok');

    const result = Rx.lastValueFrom(withRetries(fn, { retryCount: 3, logger }));
    await jest.advanceTimersByTimeAsync(999);
    expect(fn).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);

    await expect(result).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('backs off exponentially and fails with the last error once the retries are exhausted', async () => {
    const error = new Error('Oh no!');
    const fn = jest.fn().mockRejectedValue(error);

    const result = Rx.lastValueFrom(withRetries(fn, { retryCount: 3, logger }));
    const assertion = expect(result).rejects.toBe(error);
    for (const [delay, expectedCalls] of [
      [1000, 2],
      [2000, 3],
      [4000, 4],
    ]) {
      await jest.advanceTimersByTimeAsync(delay);
      expect(fn).toHaveBeenCalledTimes(expectedCalls);
    }

    await assertion;
  });

  it('stops retrying as soon as stop$ emits, including the retries scheduled afterwards', async () => {
    const error = new Error('Oh no!');
    const stop$ = new Rx.ReplaySubject<void>(1);

    const waitingFn = jest.fn().mockRejectedValue(error);
    const waiting = Rx.lastValueFrom(withRetries(waitingFn, { retryCount: 3, logger, stop$ }));
    const waitingAssertion = expect(waiting).rejects.toBe(error);
    await jest.advanceTimersByTimeAsync(0);
    expect(waitingFn).toHaveBeenCalledTimes(1);

    stop$.next();
    await waitingAssertion;
    expect(waitingFn).toHaveBeenCalledTimes(1);

    const laterFn = jest.fn().mockRejectedValue(error);
    await expect(
      Rx.lastValueFrom(withRetries(laterFn, { retryCount: 3, logger, stop$ }))
    ).rejects.toBe(error);
    expect(laterFn).toHaveBeenCalledTimes(1);
  });
});
