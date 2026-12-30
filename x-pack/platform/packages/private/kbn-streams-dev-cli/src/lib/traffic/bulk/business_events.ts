/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AttributeValue } from '../otlp/values';
import type { Random } from '../random';
import type { TrafficScenario } from '../scenarios';
import type { SimulatedRequest } from '../simulation/request_simulator';

/** A document as an application would write it: flat, dotted field names. */
export type BusinessDocument = Record<string, AttributeValue>;

const CURRENCIES = ['EUR', 'USD', 'GBP'];

const pick = <T>(items: readonly T[], random: Random): T =>
  items[Math.floor(random() * items.length)];

/**
 * Creates the function that writes the application's record of each finished request that
 * matters to the business (an order placed, a claim filed): the kind of document a service
 * indexes with the bulk API, apart from its telemetry. Field names are flat and dotted so
 * that a route condition can address them directly: `body["event.outcome"] == "success"`.
 */
export const createBusinessEventWriter = (
  { businessEvent, entryService }: TrafficScenario,
  environment: string,
  random: Random
) => {
  const { entity, route, successStatuses, failureStatus } = businessEvent;
  let sequence = 0;

  return (requests: readonly SimulatedRequest[]): BusinessDocument[] =>
    requests
      .filter(({ operation }) => operation.route === route)
      .map(({ traceId, startMs, durationMs, failed }) => {
        sequence += 1;
        const id = `${entity.slice(0, 3)}-${traceId.slice(0, 10)}`;
        const status = failed ? failureStatus : pick(successStatuses, random);
        return {
          '@timestamp': new Date(startMs + durationMs).toISOString(),
          message: `${entity} ${id} ${status.replace(/_/g, ' ')}`,
          'event.kind': 'event',
          'event.category': entity,
          'event.outcome': failed ? 'failure' : 'success',
          'event.duration': Math.round(durationMs * 1_000_000),
          'event.sequence': sequence,
          [`${entity}.id`]: id,
          [`${entity}.status`]: status,
          [`${entity}.amount`]: Number((5 + random() * 495).toFixed(2)),
          [`${entity}.currency`]: pick(CURRENCIES, random),
          'customer.id': `cus-${Math.floor(random() * 5000)
            .toString()
            .padStart(4, '0')}`,
          'service.name': entryService,
          'service.environment': environment,
          'trace.id': traceId,
        };
      });
};
