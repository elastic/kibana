/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FieldSpec } from '@kbn/data-views-plugin/common';
import { hasTimeSeriesMetricField } from './use_stream_has_metrics';

describe('hasTimeSeriesMetricField', () => {
  it('returns true when a field has TSDB metric metadata', () => {
    const fields = [
      {
        name: 'metrics.system.cpu.utilization',
        type: 'number',
        timeSeriesMetric: 'gauge',
      },
    ] as FieldSpec[];

    expect(hasTimeSeriesMetricField(fields)).toBe(true);
  });

  it('returns false for dimensions and ordinary numeric fields', () => {
    const fields = [
      { name: 'host.name', type: 'string', timeSeriesDimension: true },
      { name: 'trace.duration.us', type: 'number' },
    ] as FieldSpec[];

    expect(hasTimeSeriesMetricField(fields)).toBe(false);
  });
});
