/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HealthStatusRequest } from './health_status';
import { loadHealthStatus, MAX_HEALTH_DELAY_MS } from './health_status';

const PICK_WORKING = 0;
const PICK_ERROR = 0.5;

const createRequest = (overrides: Partial<HealthStatusRequest> = {}): HealthStatusRequest => ({
  name: 'logs',
  itemType: 'dataset',
  disabled: false,
  ...overrides,
});

describe('loadHealthStatus', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('resolves disabled immediately without scheduling a delay', async () => {
    const randomSpy = jest.spyOn(Math, 'random');

    await expect(
      loadHealthStatus(createRequest({ disabled: true }), new AbortController().signal)
    ).resolves.toBe('disabled');
    expect(jest.getTimerCount()).toBe(0);
    expect(randomSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['working', PICK_WORKING],
    ['error', PICK_ERROR],
  ])('resolves %s after the random delay when enabled', async (expected, pick) => {
    const delayFraction = 0.25;
    const delayMs = delayFraction * MAX_HEALTH_DELAY_MS;
    jest.spyOn(Math, 'random').mockReturnValueOnce(pick).mockReturnValueOnce(delayFraction);
    const onResolved = jest.fn();

    const promise = loadHealthStatus(createRequest(), new AbortController().signal).then(
      onResolved
    );

    await jest.advanceTimersByTimeAsync(delayMs - 1);
    expect(onResolved).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    await promise;
    expect(onResolved).toHaveBeenCalledWith(expected);
  });

  it('rejects and clears the timer when aborted', async () => {
    jest.spyOn(Math, 'random').mockReturnValueOnce(PICK_WORKING).mockReturnValueOnce(0.5);
    const abortController = new AbortController();

    const promise = loadHealthStatus(createRequest(), abortController.signal);
    abortController.abort();

    await expect(promise).rejects.toBeDefined();
    expect(jest.getTimerCount()).toBe(0);
  });
});
