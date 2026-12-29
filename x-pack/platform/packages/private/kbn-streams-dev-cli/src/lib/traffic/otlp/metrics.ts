/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { OperationMeasurement, ServiceMeasurements } from '../simulation/service_measurements';
import type { ServiceResource } from '../simulation/service_resources';
import type { OtlpKeyValue, OtlpResource } from './values';
import { toKeyValues, toUnixNano } from './values';

/** The OTLP/HTTP JSON encoding of a metrics export request (only the parts this CLI sets). */
export interface OtlpMetricsRequest {
  resourceMetrics: Array<{
    resource: OtlpResource;
    scopeMetrics: Array<{ scope: { name: string }; metrics: OtlpMetric[] }>;
  }>;
}

export type OtlpMetric = { name: string; unit: string; description: string } & (
  | { gauge: { dataPoints: OtlpNumberDataPoint[] } }
  | { histogram: { aggregationTemporality: number; dataPoints: OtlpHistogramDataPoint[] } }
);

interface OtlpNumberDataPoint {
  timeUnixNano: string;
  asDouble?: number;
  asInt?: string;
  attributes?: OtlpKeyValue[];
}

interface OtlpHistogramDataPoint {
  startTimeUnixNano: string;
  timeUnixNano: string;
  count: string;
  sum: number;
  bucketCounts: string[];
  explicitBounds: number[];
  attributes: OtlpKeyValue[];
}

/** One service's measurements with the resource that reports them. */
export interface ReportedMeasurements {
  measurements: ServiceMeasurements;
  resource: ServiceResource;
}

export interface MetricsWindow {
  startMs: number;
  endMs: number;
}

/**
 * Delta: each export covers only its own interval, which is what Elasticsearch stores for
 * OTLP histograms. (Cumulative histograms are rejected by the Elasticsearch exporter.)
 */
const DELTA_TEMPORALITY = 1;

/** The semantic conventions' advised bucket boundaries for durations in seconds. */
export const DURATION_BOUNDS_SECONDS = [
  0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10,
];

/** Bucket boundaries in a metric's own unit. */
export const getDurationBounds = (unit: 's' | 'ms'): number[] =>
  unit === 's' ? DURATION_BOUNDS_SECONDS : DURATION_BOUNDS_SECONDS.map((bound) => bound * 1000);

/** Counts per bucket: one per boundary (values up to and including it) plus the overflow. */
export const countPerBucket = (values: readonly number[], bounds: readonly number[]): number[] => {
  const counts = new Array<number>(bounds.length + 1).fill(0);
  for (const value of values) {
    const bucket = bounds.findIndex((bound) => value <= bound);
    counts[bucket === -1 ? bounds.length : bucket] += 1;
  }
  return counts;
};

const toHistogramMetric = (
  operations: OperationMeasurement[],
  { startMs, endMs }: MetricsWindow
): OtlpMetric => {
  const [{ metric }] = operations;
  const bounds = getDurationBounds(metric.unit);
  return {
    ...metric,
    histogram: {
      aggregationTemporality: DELTA_TEMPORALITY,
      dataPoints: operations.map(({ attributes, durations }) => ({
        startTimeUnixNano: toUnixNano(startMs),
        timeUnixNano: toUnixNano(endMs),
        count: String(durations.length),
        sum: Number(durations.reduce((total, value) => total + value, 0).toFixed(6)),
        bucketCounts: countPerBucket(durations, bounds).map(String),
        explicitBounds: bounds,
        attributes: toKeyValues(attributes),
      })),
    },
  };
};

const toServiceMetrics = (
  { operations, cpuUtilization, memoryBytes }: ServiceMeasurements,
  window: MetricsWindow
): OtlpMetric[] => {
  const byMetric = new Map<string, OperationMeasurement[]>();
  for (const operation of operations) {
    byMetric.set(operation.metric.name, [
      ...(byMetric.get(operation.metric.name) ?? []),
      operation,
    ]);
  }
  const timeUnixNano = toUnixNano(window.endMs);
  return [
    ...[...byMetric.values()].map((series) => toHistogramMetric(series, window)),
    {
      name: 'process.cpu.utilization',
      unit: '1',
      description: 'Share of a CPU the process used over the interval.',
      gauge: { dataPoints: [{ timeUnixNano, asDouble: cpuUtilization }] },
    },
    {
      name: 'process.memory.usage',
      unit: 'By',
      description: 'Physical memory in use by the process.',
      gauge: { dataPoints: [{ timeUnixNano, asInt: String(memoryBytes) }] },
    },
  ];
};

/** Builds the export an SDK's periodic metric reader sends for one interval. */
export const buildOtlpMetricsRequest = (
  reported: readonly ReportedMeasurements[],
  window: MetricsWindow
): OtlpMetricsRequest => ({
  resourceMetrics: reported.map(({ measurements, resource }) => ({
    resource: { attributes: resource.attributes },
    scopeMetrics: [
      { scope: { name: measurements.service }, metrics: toServiceMetrics(measurements, window) },
    ],
  })),
});

/** Data points in a request: what the collector counts as accepted or refused. */
export const countOtlpDataPoints = ({ resourceMetrics }: OtlpMetricsRequest): number =>
  resourceMetrics
    .flatMap(({ scopeMetrics }) => scopeMetrics.flatMap(({ metrics }) => metrics))
    .reduce(
      (total, metric) =>
        total +
        ('gauge' in metric ? metric.gauge.dataPoints.length : metric.histogram.dataPoints.length),
      0
    );
