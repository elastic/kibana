/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  CIRCUIT_FAILURE_THRESHOLD,
  CIRCUIT_OPEN_MS,
  createCircuitBreaker,
} from './circuit_breaker';

describe('createCircuitBreaker', () => {
  const fail = (
    breaker: ReturnType<typeof createCircuitBreaker>,
    spaceId: string,
    times: number
  ) => {
    for (let count = 0; count < times; count++) {
      breaker.recordFailure({ spaceId, now: 1_000 });
    }
  };

  it('stays closed below the failure threshold', () => {
    const breaker = createCircuitBreaker();
    fail(breaker, 'default', CIRCUIT_FAILURE_THRESHOLD - 1);

    expect(breaker.isOpen({ spaceId: 'default', now: 1_000 })).toBe(false);
  });

  it('opens at the threshold and closes after the open time', () => {
    const breaker = createCircuitBreaker();
    fail(breaker, 'default', CIRCUIT_FAILURE_THRESHOLD);

    expect(breaker.isOpen({ spaceId: 'default', now: 1_000 + CIRCUIT_OPEN_MS - 1 })).toBe(true);
    expect(breaker.isOpen({ spaceId: 'default', now: 1_000 + CIRCUIT_OPEN_MS })).toBe(false);
  });

  it('opens again on the first failure after the open time', () => {
    const breaker = createCircuitBreaker();
    fail(breaker, 'default', CIRCUIT_FAILURE_THRESHOLD);
    const later = 1_000 + CIRCUIT_OPEN_MS;
    expect(breaker.isOpen({ spaceId: 'default', now: later })).toBe(false);

    breaker.recordFailure({ spaceId: 'default', now: later });

    expect(breaker.isOpen({ spaceId: 'default', now: later })).toBe(true);
  });

  it('forgets the failures after a success', () => {
    const breaker = createCircuitBreaker();
    fail(breaker, 'default', CIRCUIT_FAILURE_THRESHOLD - 1);
    breaker.recordSuccess('default');
    fail(breaker, 'default', CIRCUIT_FAILURE_THRESHOLD - 1);

    expect(breaker.isOpen({ spaceId: 'default', now: 1_000 })).toBe(false);
  });

  it('keeps a circuit per space', () => {
    const breaker = createCircuitBreaker();
    fail(breaker, 'default', CIRCUIT_FAILURE_THRESHOLD);

    expect(breaker.isOpen({ spaceId: 'other', now: 1_000 })).toBe(false);
  });
});
