/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { dynamicTemplatesOf, resolveMetricTemplates } from './dynamic_templates';
import type { MetricsDocument } from './rebase_recorded_metrics';

const mappings = {
  '.ds-metrics-streams.otel-default-2026.12': {
    mappings: {
      properties: {
        metrics: {
          properties: {
            'streams.destination.duration': {
              type: 'exponential_histogram',
              time_series_metric: 'histogram',
            },
            'streams.destination.bytes': { type: 'long', time_series_metric: 'counter' },
            'streams.unit.uptime': { type: 'long', time_series_metric: 'gauge' },
            'streams.ratio': { type: 'double', time_series_metric: 'gauge' },
            'streams.legacy.duration': { type: 'histogram' },
            'streams.untyped': { type: 'long' },
          },
        },
      },
    },
  },
  '.ds-metrics-streams.otel-default-2026.11': { mappings: {} },
};

describe('resolveMetricTemplates', () => {
  it('names the template of each metric field from its type and time series metric', () => {
    expect(resolveMetricTemplates(mappings)).toStrictEqual({
      'streams.destination.duration': 'exponential_histogram',
      'streams.destination.bytes': 'counter_long',
      'streams.unit.uptime': 'gauge_long',
      'streams.ratio': 'gauge_double',
      'streams.legacy.duration': 'histogram',
    });
  });

  it('returns nothing for a capture without metric mappings', () => {
    expect(resolveMetricTemplates({ index: { mappings: {} } })).toStrictEqual({});
  });
});

describe('dynamicTemplatesOf', () => {
  const templates = resolveMetricTemplates(mappings);
  const document = (metrics: Record<string, unknown> | undefined): MetricsDocument => ({
    '@timestamp': '2026-12-18T15:20:28.649Z',
    resource: { attributes: {} },
    ...(metrics ? { metrics } : {}),
  });

  it('keys each template by the full path of the field', () => {
    expect(
      dynamicTemplatesOf(
        document({ 'streams.destination.bytes': 1098, 'streams.destination.duration': {} }),
        templates
      )
    ).toStrictEqual({
      'metrics.streams.destination.bytes': 'counter_long',
      'metrics.streams.destination.duration': 'exponential_histogram',
    });
  });

  it('skips a field with no template and a document with no metrics', () => {
    expect(dynamicTemplatesOf(document({ 'streams.untyped': 1 }), templates)).toStrictEqual({});
    expect(dynamicTemplatesOf(document(undefined), templates)).toStrictEqual({});
  });
});
