/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSeededRandom } from '../random';
import { TRAFFIC_SCENARIOS } from '../scenarios';
import { ECOMMERCE_SCENARIO } from '../scenarios/ecommerce';
import type { SimulatedRequest } from './request_simulator';
import { createRequestSimulator } from './request_simulator';

const START_MS = 1_800_000_000_000;

const simulate = (count: number, errorRate = 0, seed = 3): SimulatedRequest[] => {
  const simulateRequest = createRequestSimulator({
    scenario: ECOMMERCE_SCENARIO,
    errorRate,
    random: createSeededRandom(seed),
  });
  return Array.from({ length: count }, (_, index) => simulateRequest(START_MS + index * 10));
};

const findCheckout = (requests: SimulatedRequest[]): SimulatedRequest => {
  const checkout = requests.find(({ operation }) => operation.route === '/checkout');
  if (!checkout) {
    throw new Error('no checkout among the simulated requests');
  }
  return checkout;
};

describe('createRequestSimulator', () => {
  it('builds one connected trace per request, rooted in the entry service', () => {
    for (const { traceId, spans, startMs, durationMs } of simulate(50)) {
      const [root, ...children] = spans;
      const ids = new Set(spans.map(({ spanId }) => spanId));

      expect(traceId).toMatch(/^[0-9a-f]{32}$/);
      expect(ids.size).toBe(spans.length);
      expect(root).toMatchObject({ service: 'storefront', kind: 'server', startMs, durationMs });
      expect(root.parentSpanId).toBeUndefined();
      for (const child of children) {
        expect(child.spanId).toMatch(/^[0-9a-f]{16}$/);
        expect(ids.has(child.parentSpanId ?? '')).toBe(true);
        expect(child.startMs).toBeGreaterThanOrEqual(startMs);
      }
    }
  });

  it('follows the service graph: a checkout reaches payment over gRPC and fulfillment over Kafka', () => {
    const { spans } = findCheckout(simulate(200));
    const reported = spans.map(({ service, kind }) => `${service} ${kind}`);

    expect(reported).toEqual(
      expect.arrayContaining([
        'storefront server',
        'storefront client',
        'checkout server',
        'payment server',
        'checkout producer',
        'fulfillment consumer',
      ])
    );
    expect(spans.find(({ service, kind }) => service === 'payment' && kind === 'server')).toEqual(
      expect.objectContaining({
        attributes: expect.objectContaining({ 'rpc.system': 'grpc', 'rpc.grpc.status_code': 0 }),
      })
    );
  });

  it('keeps a request that needs no other service inside the entry service', () => {
    const browse = simulate(50).find(({ operation }) => operation.calls === undefined);

    expect(new Set(browse?.spans.map(({ service }) => service))).toEqual(new Set(['storefront']));
  });

  it('fails nothing at error rate 0', () => {
    expect(simulate(200).some(({ failed }) => failed)).toBe(false);
  });

  it('propagates a failure of the faulty service back to the user', () => {
    const { spans, failed } = findCheckout(simulate(200, 1));
    const faulty = spans.find(
      ({ service, kind }) => service === ECOMMERCE_SCENARIO.faultyService && kind === 'server'
    );

    expect(faulty?.failed).toBe(true);
    expect(failed).toBe(true);
    expect(spans[0].attributes).toMatchObject({
      'http.response.status_code': 500,
      'error.type': '500',
    });
  });

  it('fails every request at error rate 1, each in the last service it reaches', () => {
    const requests = simulate(200, 1);
    const originOf = ({ spans }: SimulatedRequest): string | undefined => {
      const failedServers = spans.filter(({ kind, failed }) => kind === 'server' && failed);
      return failedServers[failedServers.length - 1]?.service;
    };
    const originsByRoute = new Map(
      requests.map((request) => [request.operation.route, originOf(request)])
    );

    expect(requests.every(({ failed }) => failed)).toBe(true);
    expect(Object.fromEntries(originsByRoute)).toEqual({
      '/products/{id}': 'storefront',
      '/cart/items': 'cart',
      '/cart': 'cart',
      '/checkout': ECOMMERCE_SCENARIO.faultyService,
    });
  });

  it('fails about the share of requests the error rate asks for', () => {
    const failed = simulate(2000, 0.25).filter((request) => request.failed).length;

    expect(failed).toBeGreaterThan(400);
    expect(failed).toBeLessThan(600);
  });

  it('is repeatable for a seed', () => {
    expect(simulate(20, 0.2, 11)).toEqual(simulate(20, 0.2, 11));
  });

  it.each(TRAFFIC_SCENARIOS.map((scenario) => [scenario.id, scenario] as const))(
    'runs every entry operation of %s, and at least one writes a business event',
    (_id, scenario) => {
      const simulateRequest = createRequestSimulator({
        scenario,
        errorRate: 0,
        random: createSeededRandom(5),
      });
      const routes = new Set(
        Array.from({ length: 300 }, () => simulateRequest(START_MS).operation.route)
      );

      expect(routes).toEqual(new Set(scenario.entryOperations.map(({ route }) => route)));
      expect(routes.has(scenario.businessEvent.route)).toBe(true);
    }
  );
});
