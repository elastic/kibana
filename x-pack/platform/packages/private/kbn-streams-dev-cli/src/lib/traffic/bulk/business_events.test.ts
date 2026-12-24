/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSeededRandom } from '../random';
import { ECOMMERCE_SCENARIO } from '../scenarios/ecommerce';
import type { SimulatedRequest } from '../simulation/request_simulator';
import { createBusinessEventWriter } from './business_events';

const createRequest = (overrides: Partial<SimulatedRequest>): SimulatedRequest => ({
  traceId: 'abcdef0123456789abcdef0123456789',
  operation: { method: 'POST', route: '/checkout', calls: 'checkout' },
  startMs: Date.parse('2026-12-15T10:00:00.000Z'),
  durationMs: 250,
  failed: false,
  spans: [],
  ...overrides,
});

const write = (requests: SimulatedRequest[]) =>
  createBusinessEventWriter(ECOMMERCE_SCENARIO, 'production', createSeededRandom(2))(requests);

describe('createBusinessEventWriter', () => {
  it('writes a document only for the operation that produces the business event', () => {
    const documents = write([
      createRequest({ operation: { method: 'GET', route: '/cart', calls: 'cart' } }),
      createRequest({}),
    ]);

    expect(documents).toHaveLength(1);
  });

  it('describes a finished order with flat dotted fields, the way routes read them', () => {
    const [document] = write([createRequest({})]);

    expect(document).toMatchObject({
      '@timestamp': '2026-12-15T10:00:00.250Z',
      'event.outcome': 'success',
      'event.duration': 250_000_000,
      'order.id': 'ord-abcdef0123',
      'service.name': 'storefront',
      'service.environment': 'production',
      'trace.id': 'abcdef0123456789abcdef0123456789',
    });
    expect(ECOMMERCE_SCENARIO.businessEvent.successStatuses).toContain(document['order.status']);
    expect(Object.values(document).every((value) => typeof value !== 'object')).toBe(true);
  });

  it('records a failed request as a failure', () => {
    const [document] = write([createRequest({ failed: true })]);

    expect(document).toMatchObject({
      'event.outcome': 'failure',
      'order.status': ECOMMERCE_SCENARIO.businessEvent.failureStatus,
    });
  });
});
