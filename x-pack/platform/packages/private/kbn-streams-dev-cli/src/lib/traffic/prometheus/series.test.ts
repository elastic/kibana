/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceMeasurements } from '../simulation/service_measurements';
import { toKeyValue } from '../otlp/values';
import type { PrometheusSeries } from './remote_write';
import { createPrometheusScraper } from './series';

const measure = (durations: number[]): ServiceMeasurements => ({
  service: 'cart',
  operations: [
    {
      metric: { name: 'http.server.request.duration', unit: 's', description: '' },
      attributes: { 'http.route': '/cart' },
      durations,
    },
  ],
  cpuUtilization: 0.3,
  memoryBytes: 100,
});

const RESOURCE = {
  key: 'production/cart/pod',
  attributes: [
    toKeyValue('k8s.pod.name', 'cart-7d9f-abcde'),
    toKeyValue('k8s.namespace.name', 'shop'),
    toKeyValue('deployment.environment.name', 'production'),
  ],
};

const find = (series: PrometheusSeries[], name: string, le?: string): PrometheusSeries => {
  const found = series.find(
    ({ labels }) => labels.__name__ === name && (le === undefined || labels.le === le)
  );
  if (!found) {
    throw new Error(`no series ${name} ${le ?? ''}`);
  }
  return found;
};

describe('createPrometheusScraper', () => {
  it('names and labels series as Prometheus does for a scraped pod', () => {
    const scrape = createPrometheusScraper();

    const series = scrape([{ measurements: measure([0.02]), resource: RESOURCE }], 1000);

    expect(find(series, 'http_server_request_duration_seconds_count')).toEqual({
      labels: {
        __name__: 'http_server_request_duration_seconds_count',
        job: 'cart',
        instance: 'cart-7d9f-abcde',
        namespace: 'shop',
        deployment_environment: 'production',
        http_route: '/cart',
      },
      value: 1,
      timestampMs: 1000,
    });
    expect(find(series, 'up').value).toBe(1);
    expect(find(series, 'process_cpu_utilization_ratio').value).toBe(0.3);
    expect(find(series, 'process_resident_memory_bytes').value).toBe(100);
  });

  it('makes buckets cumulative across bounds, ending in +Inf', () => {
    const scrape = createPrometheusScraper();

    const series = scrape([{ measurements: measure([0.004, 0.02, 30]), resource: RESOURCE }], 1);

    const bucket = 'http_server_request_duration_seconds_bucket';
    expect(find(series, bucket, '0.005').value).toBe(1);
    expect(find(series, bucket, '0.025').value).toBe(2);
    expect(find(series, bucket, '10').value).toBe(2);
    expect(find(series, bucket, '+Inf').value).toBe(3);
  });

  it('keeps counters running from one scrape to the next, even through an idle interval', () => {
    const scrape = createPrometheusScraper();
    const count = 'http_server_request_duration_seconds_count';
    const sum = 'http_server_request_duration_seconds_sum';

    scrape([{ measurements: measure([0.5, 0.5]), resource: RESOURCE }], 1);
    const idle = scrape(
      [{ measurements: { ...measure([]), operations: [] }, resource: RESOURCE }],
      2
    );
    const busy = scrape([{ measurements: measure([1]), resource: RESOURCE }], 3);

    expect(find(idle, count)).toMatchObject({ value: 2, timestampMs: 2 });
    expect(find(busy, count).value).toBe(3);
    expect(find(busy, sum).value).toBe(2);
  });
});
