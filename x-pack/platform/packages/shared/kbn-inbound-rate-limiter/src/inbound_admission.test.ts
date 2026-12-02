/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InboundAdmissionConfig } from './inbound_admission';
import { InboundAdmission } from './inbound_admission';

const config = (overrides: Partial<InboundAdmissionConfig> = {}): InboundAdmissionConfig => ({
  enabled: true,
  maxInFlight: 2,
  maxInFlightPerKey: 1,
  ...overrides,
});

describe('InboundAdmission', () => {
  it('holds the slot until release', () => {
    const admission = new InboundAdmission(config({ maxInFlight: 2, maxInFlightPerKey: 1 }));
    const first = admission.tryAdmit('a');
    expect(first.allowed).toBe(true);
    expect(admission.tryAdmit('a')).toEqual({
      allowed: false,
      retryAfterSeconds: 1,
      scope: 'key',
    });
    if (first.allowed) {
      first.release();
    }
    expect(admission.tryAdmit('a').allowed).toBe(true);
  });

  it('denies a new key when the process cap is full and does not keep that key', () => {
    const admission = new InboundAdmission(config({ maxInFlight: 1, maxInFlightPerKey: 1 }));
    const held = admission.tryAdmit('a');
    expect(admission.tryAdmit('b')).toEqual({
      allowed: false,
      retryAfterSeconds: 1,
      scope: 'process',
    });

    if (held.allowed) {
      held.release();
    }
    expect(admission.tryAdmit('b')).toEqual(expect.objectContaining({ allowed: true }));
  });

  it('denies one key at its cap and still admits a different key', () => {
    const admission = new InboundAdmission(config({ maxInFlight: 2, maxInFlightPerKey: 1 }));
    expect(admission.tryAdmit('a').allowed).toBe(true);
    expect(admission.tryAdmit('a')).toEqual({
      allowed: false,
      retryAfterSeconds: 1,
      scope: 'key',
    });
    expect(admission.tryAdmit('b').allowed).toBe(true);
  });

  it('frees both counts on release and ignores a second release', () => {
    const admission = new InboundAdmission(config({ maxInFlight: 1, maxInFlightPerKey: 1 }));
    const admitted = admission.tryAdmit('a');
    expect(admitted.allowed).toBe(true);
    if (!admitted.allowed) {
      return;
    }
    admitted.release();
    admitted.release();

    const again = admission.tryAdmit('a');
    expect(again.allowed).toBe(true);
    expect(admission.tryAdmit('b')).toEqual({
      allowed: false,
      retryAfterSeconds: 1,
      scope: 'process',
    });
  });

  it('never denies and stores nothing when disabled', () => {
    const admission = new InboundAdmission(
      config({ enabled: false, maxInFlight: 1, maxInFlightPerKey: 1 })
    );
    expect(admission.tryAdmit('a').allowed).toBe(true);
    expect(admission.tryAdmit('b').allowed).toBe(true);
  });

  it.each([0, 0.5, Number.NaN, Number.POSITIVE_INFINITY])('rejects %p as a cap', (value) => {
    const message = `must be a finite number of at least 1, got ${value}`;
    expect(() => new InboundAdmission(config({ maxInFlight: value }))).toThrow(
      `[maxInFlight] ${message}`
    );
    expect(() => new InboundAdmission(config({ maxInFlightPerKey: value }))).toThrow(
      `[maxInFlightPerKey] ${message}`
    );
  });

  it('accepts a fractional cap and rounds it up', () => {
    const admission = new InboundAdmission(config({ maxInFlight: 10, maxInFlightPerKey: 2.5 }));

    expect(admission.tryAdmit('a').allowed).toBe(true);
    expect(admission.tryAdmit('a').allowed).toBe(true);
    expect(admission.tryAdmit('a').allowed).toBe(true);
    expect(admission.tryAdmit('a')).toEqual({ allowed: false, retryAfterSeconds: 1, scope: 'key' });
  });
});
