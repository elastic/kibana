/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { InboundAdmission } from '@kbn/inbound-rate-limiter';
import type { InboundEventAdmissionConfig } from '../actions_config';

export type InboundEventAdmissionDecision =
  | { allowed: true; release: () => void }
  | { allowed: false; retryAfterSeconds: 1; scope: 'process' | 'connector' };

/** In-flight slot counts for the inbound hub. One instance per Kibana process. */
export class InboundEventAdmission {
  private readonly admission: InboundAdmission;

  constructor({ enabled, maxInFlight, maxInFlightPerConnector }: InboundEventAdmissionConfig) {
    this.admission = new InboundAdmission({
      enabled,
      maxInFlight,
      maxInFlightPerKey: maxInFlightPerConnector,
    });
  }

  /** Reserves a slot when both caps have room. `release` drops both counts once. */
  tryAdmit(connectorKey: string): InboundEventAdmissionDecision {
    const decision = this.admission.tryAdmit(connectorKey);
    if (decision.allowed) {
      return decision;
    }
    return { ...decision, scope: decision.scope === 'key' ? 'connector' : 'process' };
  }
}
