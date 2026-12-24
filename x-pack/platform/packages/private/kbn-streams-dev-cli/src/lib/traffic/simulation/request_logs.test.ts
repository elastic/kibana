/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MappedLog } from '../otlp/logs';
import { fromKeyValues } from '../otlp/values';
import { createSeededRandom } from '../random';
import { ECOMMERCE_SCENARIO } from '../scenarios/ecommerce';
import { createRequestLogger } from './request_logs';
import type { SimulatedRequest } from './request_simulator';
import { createRequestSimulator } from './request_simulator';
import { createRuntimeLogger } from './runtime_logs';
import { ServiceResources } from './service_resources';

const START = Date.UTC(2026, 0, 1);
const scenario = ECOMMERCE_SCENARIO;

const simulate = (errorRate: number, seed = 42) => {
  const random = createSeededRandom(seed);
  const resources = new ServiceResources({
    serviceGraph: scenario.serviceGraph,
    environment: 'production',
    random: createSeededRandom(seed),
  });
  const getResource = (service: string) => resources.get(service);
  const simulateRequest = createRequestSimulator({ scenario, errorRate, random });
  const logRequest = createRequestLogger({ scenario, getResource, random });
  const requests = Array.from({ length: 60 }, (_, index) => simulateRequest(START + index * 100));
  return { requests, resources, logs: requests.map((request) => logRequest(request)) };
};

const isError = ({ record }: MappedLog): boolean => record.severityNumber >= 17;
const attributesOf = ({ record }: MappedLog) => fromKeyValues(record.attributes);

describe('createRequestLogger', () => {
  it('produces the same logs for the same seed', () => {
    expect(simulate(0.2).logs).toEqual(simulate(0.2).logs);
  });

  it('logs every record in a span of its request', () => {
    const { requests, logs } = simulate(0.2);

    requests.forEach((request: SimulatedRequest, index) => {
      const spanIds = request.spans.map(({ spanId }) => spanId);
      expect(logs[index].length).toBeGreaterThan(0);
      for (const { record } of logs[index]) {
        expect(record.traceId).toBe(request.traceId);
        expect(spanIds).toContain(record.spanId);
      }
    });
  });

  it('reports each record from the pod of the service whose span it was logged in', () => {
    const { requests, resources, logs } = simulate(0);

    requests.forEach((request, index) => {
      for (const log of logs[index]) {
        const span = request.spans.find(({ spanId }) => spanId === log.record.spanId);
        expect(log.resourceKey).toBe(resources.get(span?.service ?? '').key);
        expect(log.scopeName).toBe(span?.service);
      }
    });
  });

  it('logs from every service of the scenario, in the order things happened', () => {
    const logs = simulate(0).logs;
    const services = new Set(logs.flat().map(({ scopeName }) => scopeName));

    expect([...services].sort()).toEqual(
      scenario.serviceGraph.services.map(({ name }) => name).sort()
    );
    for (const requestLogs of logs) {
      const times = requestLogs.map(({ record }) => BigInt(record.timeUnixNano));
      expect(times).toEqual([...times].sort((a, b) => (a < b ? -1 : 1)));
    }
  });

  const reachesFaultyService = ({ spans }: Pick<SimulatedRequest, 'spans'>): boolean =>
    spans.some(({ service }) => service === scenario.faultyService);

  it('logs no errors when nothing fails, and errors on the way back to the user when something does', () => {
    expect(simulate(0).logs.flat().filter(isError)).toEqual([]);

    const failing = simulate(1);
    const failedIndex = failing.requests.findIndex(reachesFaultyService);
    const errors = failing.logs[failedIndex].filter(isError);

    expect(errors.map(({ scopeName }) => scopeName)).toEqual(
      expect.arrayContaining([scenario.faultyService, scenario.entryService])
    );
  });

  it('shows the exception only where the failure happened', () => {
    const failing = simulate(1);
    const errors = failing.logs
      .filter((_logs, index) => reachesFaultyService(failing.requests[index]))
      .flat()
      .filter(isError);
    const withException = errors.filter((log) => 'exception.type' in attributesOf(log));

    expect(withException.length).toBeGreaterThan(0);
    expect(new Set(withException.map(({ scopeName }) => scopeName))).toEqual(
      new Set([scenario.faultyService])
    );
    expect(attributesOf(withException[0])).toMatchObject({
      'exception.type': 'RuntimeError',
      'exception.stacktrace': expect.stringContaining('Traceback (most recent call last):'),
    });
    expect(withException[0].record.body.stringValue).toContain('Traceback');
  });

  it('carries what the span knows about the request as attributes', () => {
    const [first] = simulate(0)
      .logs.flat()
      .filter(({ scopeName }) => scopeName === 'storefront');

    expect(attributesOf(first)).toMatchObject({
      'http.request.method': expect.any(String),
      'http.response.status_code': 200,
      duration_ms: expect.any(Number),
    });
  });
});

describe('createRuntimeLogger', () => {
  const run = (seed: number) => {
    const resources = new ServiceResources({
      serviceGraph: scenario.serviceGraph,
      environment: 'production',
      random: createSeededRandom(seed),
    });
    const logRuntime = createRuntimeLogger({
      scenario,
      getResource: (service) => resources.get(service),
      intervalMs: 5000,
      random: createSeededRandom(seed),
    });
    return Array.from({ length: 10 }, (_, tick) => logRuntime(START + tick * 5000)).flat();
  };

  it('writes lines that belong to no request, inside the interval', () => {
    const logs = run(3);

    expect(logs.length).toBeGreaterThan(0);
    for (const { record } of logs) {
      expect(record.traceId).toBeUndefined();
      expect(BigInt(record.timeUnixNano)).toBeGreaterThanOrEqual(BigInt(START) * 1000000n);
      expect(BigInt(record.timeUnixNano)).toBeLessThan(BigInt(START + 50000) * 1000000n);
    }
  });

  it('includes debug lines, which is what filters on severity are tried against', () => {
    expect(run(3).some(({ record }) => record.severityNumber < 9)).toBe(true);
  });
});
