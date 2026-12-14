/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { InboundEventRateLimiter } from './inbound_event_rate_limiter';

describe('InboundEventRateLimiter', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('counts address failures and connector requests in separate budgets', () => {
    const limiter = new InboundEventRateLimiter({
      enabled: true,
      maxKeys: 10,
      remoteAddress: { limit: 1, windowMs: 60_000 },
      connector: { limit: 2, windowMs: 60_000 },
    });

    expect(limiter.peekRemoteAddress('k')).toEqual({ allowed: true });
    limiter.recordRemoteAddressFailure('k');
    expect(limiter.peekRemoteAddress('k')).toEqual({ allowed: false, retryAfterSeconds: 60 });

    expect(limiter.consume('connector', 'k')).toEqual({ allowed: true });
    expect(limiter.consume('connector', 'k')).toEqual({ allowed: true });
    expect(limiter.consume('connector', 'k')).toEqual({ allowed: false, retryAfterSeconds: 60 });
  });
});
