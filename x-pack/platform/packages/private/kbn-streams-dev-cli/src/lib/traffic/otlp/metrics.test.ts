/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ServiceMeasurements } from '../simulation/service_measurements';
import {
  buildOtlpMetricsRequest,
  countOtlpDataPoints,
  countPerBucket,
  getDurationBounds,
} from './metrics';
import { toKeyValue } from './values';

const WINDOW = { startMs: 1_800_000_000_000, endMs: 1_800_000_005_000 };

const MEASUREMENTS: ServiceMeasurements = {
  service: 'storefront',
  operations: [
    {
      metric: {
        name: 'http.server.request.duration',
        unit: 's',
        description: 'Duration of HTTP server requests.',
      },
      attributes: { 'http.route': '/cart', 'http.response.status_code': 200 },
      durations: [0.004, 0.03, 0.03, 20],
    },
  ],
  cpuUtilization: 0.25,
  memoryBytes: 200_000_000,
};

const REPORTED = [
  {
    measurements: MEASUREMENTS,
    resource: {
      key: 'production/storefront',
      attributes: [toKeyValue('service.name', 'storefront')],
    },
  },
];

describe('countPerBucket', () => {
  it('counts a value in the first bucket whose bound it does not exceed, or the overflow', () => {
    expect(countPerBucket([1, 5, 5.1, 100], [5, 10])).toEqual([2, 1, 1]);
  });
});

describe('getDurationBounds', () => {
  it('scales the advised boundaries to milliseconds', () => {
    expect(getDurationBounds('ms')[0]).toBe(5);
    expect(getDurationBounds('s')[0]).toBe(0.005);
  });
});

describe('buildOtlpMetricsRequest', () => {
  const request = buildOtlpMetricsRequest(REPORTED, WINDOW);
  const { metrics } = request.resourceMetrics[0].scopeMetrics[0];

  it('reports durations as a delta histogram over the interval', () => {
    const [histogram] = metrics;

    expect(histogram).toMatchObject({
      name: 'http.server.request.duration',
      unit: 's',
      histogram: {
        aggregationTemporality: 1,
        dataPoints: [
          {
            startTimeUnixNano: '1800000000000000000',
            timeUnixNano: '1800000005000000000',
            count: '4',
            sum: 20.064,
          },
        ],
      },
    });
    const [point] = 'histogram' in histogram ? histogram.histogram.dataPoints : [];
    expect(point.bucketCounts).toHaveLength(point.explicitBounds.length + 1);
    expect(point.bucketCounts.map(Number).reduce((total, count) => total + count, 0)).toBe(4);
    expect(point.bucketCounts.at(-1)).toBe('1');
  });

  it('reports the process gauges at the end of the interval', () => {
    expect(metrics.slice(1)).toEqual([
      expect.objectContaining({
        name: 'process.cpu.utilization',
        gauge: { dataPoints: [{ timeUnixNano: '1800000005000000000', asDouble: 0.25 }] },
      }),
      expect.objectContaining({
        name: 'process.memory.usage',
        gauge: { dataPoints: [{ timeUnixNano: '1800000005000000000', asInt: '200000000' }] },
      }),
    ]);
  });

  it('counts data points as the collector does', () => {
    expect(countOtlpDataPoints(request)).toBe(3);
  });
});
