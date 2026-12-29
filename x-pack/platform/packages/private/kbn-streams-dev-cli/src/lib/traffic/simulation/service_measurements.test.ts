/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSeededRandom } from '../random';
import { ECOMMERCE_SCENARIO } from '../scenarios/ecommerce';
import { createRequestSimulator } from './request_simulator';
import { createServiceMeasurer } from './service_measurements';

const SERVICES = ECOMMERCE_SCENARIO.serviceGraph.services.map(({ name }) => name);

const measureInterval = () => {
  const random = createSeededRandom(4);
  const simulateRequest = createRequestSimulator({
    scenario: ECOMMERCE_SCENARIO,
    errorRate: 0,
    random,
  });
  const requests = Array.from({ length: 100 }, (_, index) => simulateRequest(index));
  return { requests, measurements: createServiceMeasurer(SERVICES, random)(requests) };
};

describe('createServiceMeasurer', () => {
  it('reports every service, busy or idle, with its process gauges', () => {
    const { measurements } = measureInterval();

    expect(measurements.map(({ service }) => service)).toEqual(SERVICES);
    for (const { cpuUtilization, memoryBytes } of measurements) {
      expect(cpuUtilization).toBeGreaterThan(0);
      expect(cpuUtilization).toBeLessThan(1);
      expect(memoryBytes).toBeGreaterThan(0);
    }
  });

  it('measures as many server requests as the entry service handled, in seconds', () => {
    const { requests, measurements } = measureInterval();
    const storefront = measurements.find(({ service }) => service === 'storefront');
    const served = storefront?.operations.filter(
      ({ metric }) => metric.name === 'http.server.request.duration'
    );

    expect(served?.[0].metric.unit).toBe('s');
    expect(served?.reduce((count, { durations }) => count + durations.length, 0)).toBe(
      requests.length
    );
    // One series per route and status, not one per request.
    expect(served?.length).toBeLessThanOrEqual(ECOMMERCE_SCENARIO.entryOperations.length * 2);
  });
});
