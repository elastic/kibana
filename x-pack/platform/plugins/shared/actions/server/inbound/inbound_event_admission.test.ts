/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { InboundEventAdmission } from './inbound_event_admission';

describe('InboundEventAdmission', () => {
  it('reports the per-key cap as the connector scope', () => {
    const admission = new InboundEventAdmission({
      enabled: true,
      maxInFlight: 2,
      maxInFlightPerConnector: 1,
    });

    expect(admission.tryAdmit('a').allowed).toBe(true);
    expect(admission.tryAdmit('a')).toEqual({
      allowed: false,
      retryAfterSeconds: 1,
      scope: 'connector',
    });
    expect(admission.tryAdmit('b').allowed).toBe(true);
    expect(admission.tryAdmit('c')).toEqual({
      allowed: false,
      retryAfterSeconds: 1,
      scope: 'process',
    });
  });
});
