/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { assertPositiveInteger } from './assert_positive_integer';

export interface InboundAdmissionConfig {
  enabled: boolean;
  maxInFlight: number;
  maxInFlightPerKey: number;
}

/** `scope` names the cap that denied: `process` for the global cap, `key` for the per-key cap. */
export type InboundAdmissionDecision =
  | { allowed: true; release: () => void }
  | { allowed: false; retryAfterSeconds: 1; scope: 'process' | 'key' };

/** In-flight slot counts, global and per key. One instance per Kibana process. */
export class InboundAdmission {
  private inFlight = 0;
  private readonly keyInFlight = new Map<string, number>();

  constructor(private readonly config: InboundAdmissionConfig) {
    assertPositiveInteger('maxInFlight', config.maxInFlight);
    assertPositiveInteger('maxInFlightPerKey', config.maxInFlightPerKey);
  }

  /**
   * Reserves a slot when both caps have room. `release` drops both counts once.
   * Synchronous. Does not allocate per denied key.
   */
  tryAdmit(key: string): InboundAdmissionDecision {
    if (!this.config.enabled) {
      return { allowed: true, release: () => undefined };
    }

    if (this.inFlight >= this.config.maxInFlight) {
      return { allowed: false, retryAfterSeconds: 1, scope: 'process' };
    }

    const keyCount = this.keyInFlight.get(key) ?? 0;
    if (keyCount >= this.config.maxInFlightPerKey) {
      return { allowed: false, retryAfterSeconds: 1, scope: 'key' };
    }

    this.inFlight += 1;
    this.keyInFlight.set(key, keyCount + 1);

    let released = false;
    const release = () => {
      if (released) {
        return;
      }
      released = true;
      this.inFlight = Math.max(0, this.inFlight - 1);
      const nextCount = (this.keyInFlight.get(key) ?? 1) - 1;
      if (nextCount <= 0) {
        this.keyInFlight.delete(key);
        return;
      }
      this.keyInFlight.set(key, nextCount);
    };

    return { allowed: true, release };
  }
}
