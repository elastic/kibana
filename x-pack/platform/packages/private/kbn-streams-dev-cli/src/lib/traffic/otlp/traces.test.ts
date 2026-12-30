/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SimulatedSpan } from '../simulation/request_simulator';
import { buildOtlpTracesRequest } from './traces';
import { toKeyValue } from './values';

const TRACE_ID = 'a'.repeat(32);

const createSpan = (overrides: Partial<SimulatedSpan>): SimulatedSpan => ({
  spanId: '1'.repeat(16),
  service: 'storefront',
  name: 'POST /checkout',
  kind: 'server',
  startMs: 1_800_000_000_000,
  durationMs: 12.5,
  failed: false,
  attributes: { 'http.route': '/checkout' },
  ...overrides,
});

const resourceOf = (service: string) => ({
  key: `production/${service}`,
  attributes: [toKeyValue('service.name', service)],
});

describe('buildOtlpTracesRequest', () => {
  it('groups spans under the resource that reports them', () => {
    const { resourceSpans } = buildOtlpTracesRequest([
      { traceId: TRACE_ID, span: createSpan({}), resource: resourceOf('storefront') },
      {
        traceId: TRACE_ID,
        span: createSpan({ spanId: '2'.repeat(16), service: 'cart', kind: 'client' }),
        resource: resourceOf('cart'),
      },
      {
        traceId: TRACE_ID,
        span: createSpan({ spanId: '3'.repeat(16), parentSpanId: '1'.repeat(16) }),
        resource: resourceOf('storefront'),
      },
    ]);

    expect(resourceSpans.map(({ scopeSpans }) => scopeSpans[0].spans.length)).toEqual([2, 1]);
    expect(resourceSpans[0].resource.attributes).toEqual([
      { key: 'service.name', value: { stringValue: 'storefront' } },
    ]);
  });

  it('writes a span as OTLP JSON: hex ids, nanosecond times, numeric kind', () => {
    const { resourceSpans } = buildOtlpTracesRequest([
      { traceId: TRACE_ID, span: createSpan({}), resource: resourceOf('storefront') },
    ]);

    expect(resourceSpans[0].scopeSpans[0].spans[0]).toEqual({
      traceId: TRACE_ID,
      spanId: '1'.repeat(16),
      name: 'POST /checkout',
      kind: 2,
      startTimeUnixNano: '1800000000000000000',
      endTimeUnixNano: '1800000000012500000',
      attributes: [{ key: 'http.route', value: { stringValue: '/checkout' } }],
      status: { code: 0 },
    });
  });

  it('marks only failed spans with an error status', () => {
    const { resourceSpans } = buildOtlpTracesRequest([
      { traceId: TRACE_ID, span: createSpan({ failed: true }), resource: resourceOf('storefront') },
    ]);

    expect(resourceSpans[0].scopeSpans[0].spans[0].status.code).toBe(2);
  });
});
