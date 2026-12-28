/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InboundRateLimitDecision } from '@kbn/inbound-rate-limiter';
import { InboundRateLimiter } from '@kbn/inbound-rate-limiter';
import type { InboundEventRateLimitConfig } from '../actions_config';

export type InboundEventRateLimitBudgetName = 'remoteAddress' | 'connector';

/** Sliding-window counters for the inbound address and connector budgets. */
export class InboundEventRateLimiter {
  private readonly limiter: InboundRateLimiter<InboundEventRateLimitBudgetName>;

  constructor({ enabled, maxKeys, remoteAddress, connector }: InboundEventRateLimitConfig) {
    this.limiter = new InboundRateLimiter({
      enabled,
      maxKeys,
      budgets: { remoteAddress, connector },
    });
  }

  /** Returns denied when this socket and connector are already over the failed-auth budget. Does not increment. */
  peekRemoteAddress(key: string): InboundRateLimitDecision {
    return this.limiter.peek('remoteAddress', key);
  }

  /** Call only after the connector has loaded and the token was rejected. */
  recordRemoteAddressFailure(key: string): void {
    this.limiter.record('remoteAddress', key);
  }

  consume(budget: 'connector', key: string): InboundRateLimitDecision {
    return this.limiter.consume(budget, key);
  }
}
