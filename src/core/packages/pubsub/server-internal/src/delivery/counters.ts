/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { metrics, ValueType, type Counter } from '@opentelemetry/api';

export interface DeliveryCounters {
  readonly skippedEvents: Counter;
  readonly handlerTimeouts: Counter;
}

const meter = metrics.getMeter('kibana.pubsub');

export const DELIVERY_COUNTERS: DeliveryCounters = {
  skippedEvents: meter.createCounter('kibana.pubsub.consumer.events.skipped', {
    description:
      'Events a pubsub consumer moved past without handling them (refer to attribute "kibana.pubsub.skip.reason")',
    unit: '{event}',
    valueType: ValueType.INT,
  }),
  handlerTimeouts: meter.createCounter('kibana.pubsub.consumer.handler.timeouts', {
    description:
      'Handler calls of a pubsub consumer still running after the handler timeout; later events wait for them',
    unit: '{event}',
    valueType: ValueType.INT,
  }),
};
