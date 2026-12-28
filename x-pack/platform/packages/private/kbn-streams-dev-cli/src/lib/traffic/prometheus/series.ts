/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { countPerBucket, getDurationBounds } from '../otlp/metrics';
import type { ServiceMeasurements } from '../simulation/service_measurements';
import type { ServiceResource } from '../simulation/service_resources';
import { readResourceAttribute } from '../simulation/service_resources';
import type { PrometheusSeries } from './remote_write';

/** One service's measurements with the resource they describe. */
export interface ScrapedService {
  measurements: ServiceMeasurements;
  resource: ServiceResource;
}

/** `http.server.request.duration` in seconds is `http_server_request_duration_seconds`. */
const toPrometheusName = (name: string, unit?: 's' | 'ms'): string =>
  `${name.replace(/[^a-zA-Z0-9_]/g, '_')}${
    unit === 's' ? '_seconds' : unit === 'ms' ? '_milliseconds' : ''
  }`;

const toLabels = (
  attributes: Readonly<Record<string, string | number | boolean>>
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(attributes).map(([key, value]) => [toPrometheusName(key), String(value)])
  );

/** The labels Prometheus attaches to everything it scrapes from one target. */
const getTargetLabels = (
  { measurements, resource }: ScrapedService,
  resourceLabels: readonly string[]
): Record<string, string> => ({
  // Resource attributes an operator chose to keep as labels, as relabelling rules do.
  ...Object.fromEntries(
    resourceLabels.flatMap((name) => {
      const value = readResourceAttribute(resource, name);
      return value === undefined ? [] : [[toPrometheusName(name), value]];
    })
  ),
  job: measurements.service,
  instance:
    readResourceAttribute(resource, 'k8s.pod.name') ??
    readResourceAttribute(resource, 'host.name') ??
    measurements.service,
  namespace: readResourceAttribute(resource, 'k8s.namespace.name') ?? 'default',
  deployment_environment:
    readResourceAttribute(resource, 'deployment.environment.name') ?? 'production',
});

const seriesKey = (labels: Readonly<Record<string, string>>): string =>
  JSON.stringify(Object.entries(labels).sort());

/**
 * Creates the function that turns each interval's measurements into what Prometheus would
 * forward after scraping the services' `/metrics` pages. Unlike OTLP's deltas, Prometheus
 * counters and histograms are cumulative, so the totals are kept here from one interval to
 * the next, and a series keeps being reported once it exists.
 */
export const createPrometheusScraper = (resourceLabels: readonly string[] = []) => {
  /** Running total per series, in first-seen order. */
  const counters = new Map<string, { labels: Record<string, string>; total: number }>();

  const add = (labels: Record<string, string>, amount: number): void => {
    const key = seriesKey(labels);
    const counter = counters.get(key) ?? { labels, total: 0 };
    counter.total += amount;
    counters.set(key, counter);
  };

  return (services: readonly ScrapedService[], timestampMs: number): PrometheusSeries[] => {
    const gauges: PrometheusSeries[] = [];

    for (const service of services) {
      const target = getTargetLabels(service, resourceLabels);
      const { operations, cpuUtilization, memoryBytes } = service.measurements;

      for (const { metric, attributes, durations } of operations) {
        const name = toPrometheusName(metric.name, metric.unit);
        const labels = { ...target, ...toLabels(attributes) };
        const bounds = getDurationBounds(metric.unit);
        // A Prometheus bucket counts everything up to its bound, so the counts accumulate.
        let cumulative = 0;
        countPerBucket(durations, bounds).forEach((count, bucket) => {
          cumulative += count;
          const le = bucket < bounds.length ? String(bounds[bucket]) : '+Inf';
          add({ ...labels, __name__: `${name}_bucket`, le }, cumulative);
        });
        add({ ...labels, __name__: `${name}_count` }, durations.length);
        add(
          { ...labels, __name__: `${name}_sum` },
          durations.reduce((total, value) => total + value, 0)
        );
      }

      gauges.push(
        { labels: { ...target, __name__: 'up' }, value: 1, timestampMs },
        {
          labels: { ...target, __name__: 'process_cpu_utilization_ratio' },
          value: cpuUtilization,
          timestampMs,
        },
        {
          labels: { ...target, __name__: 'process_resident_memory_bytes' },
          value: memoryBytes,
          timestampMs,
        }
      );
    }

    return [
      ...gauges,
      ...[...counters.values()].map(({ labels, total }) => ({
        labels,
        value: Number(total.toFixed(6)),
        timestampMs,
      })),
    ];
  };
};
