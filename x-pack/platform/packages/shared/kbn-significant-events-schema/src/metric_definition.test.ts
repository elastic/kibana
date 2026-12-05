/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Feature } from './feature';
import { normalizeFeatureSlugForMatching } from './feature';
import type { MetricDefinition } from './metric_definition';
import { METRIC_DEFINITION_ID_SUFFIX, parseMetricDefinition } from './metric_definition';

const definition: MetricDefinition = {
  schema_version: 1,
  origin: 'catalog',
  catalog_signal: 'rpc.server.latency_p95',
  catalog_version: '2026.12.0',
  signal: 'rpc.server.latency_p95',
  symptom_class: 'latency',
  direction: 'higher_is_worse',
  entity: { type: 'service', name_field: 'resource.attributes.service.name' },
  native_entity: null,
  details_fields: [],
  data_stream: 'metrics-example-default',
  field: 'metrics.rpc_server_duration_milliseconds',
  mapping_type: 'histogram',
  metric_type: 'histogram',
  counter_kind: null,
  counter_kind_basis: null,
  temporality: 'delta',
  unit: 'ms',
  unit_source: 'inferred',
  unit_class: 'latency',
  scale: 1,
  bounded: false,
  read: {
    query_mode: 'TS',
    recipe: 'percentile',
    percentile: 95,
    histogram_conversion: 'TO_EXPONENTIAL_HISTOGRAM',
  },
  series_split: [],
  series_key: ['attributes.rpc_method'],
  combine_series: 'merge_distribution',
  zero_fill: false,
  ratio_of: null,
  ratio_denominator_field: null,
  filters: null,
  agent: null,
  checks: { preview: 'pass' },
  preview_record: null,
  produced_by: { code_version: 'test', at: '2026-12-03T00:00:00Z' },
};

const feature = (properties: Record<string, unknown>, type = 'metric_definition'): Feature => ({
  id: `md_0123456789abcdef${METRIC_DEFINITION_ID_SUFFIX}`,
  uuid: 'u',
  source_id: 'source-1',
  type,
  description: 'p95 RPC server latency per service',
  confidence: 90,
  properties,
});

describe('parseMetricDefinition', () => {
  it('parses a valid definition', () => {
    const parsed = parseMetricDefinition(feature({ ...definition }));
    expect(parsed).toMatchObject({
      ok: true,
      sourceId: 'source-1',
      definition: { signal: 'rpc.server.latency_p95' },
    });
  });

  it('parses unit other and a streamlang filter', () => {
    const parsed = parseMetricDefinition(
      feature({
        ...definition,
        unit: 'other',
        unit_class: 'other',
        filters: { field: 'attributes.status_code', eq: 'ERROR' },
      })
    );
    expect(parsed.ok).toBe(true);
  });

  it('returns a reason for another feature type', () => {
    expect(parseMetricDefinition(feature({ ...definition }, 'entity'))).toMatchObject({
      ok: false,
      reason: 'feature type is entity',
    });
  });

  it('returns a reason for an unknown schema version', () => {
    expect(parseMetricDefinition(feature({ ...definition, schema_version: 2 }))).toMatchObject({
      ok: false,
      reason: 'unsupported schema_version 2',
    });
  });

  it('returns a reason for a missing entity', () => {
    const { entity, ...rest } = definition;
    const parsed = parseMetricDefinition(feature(rest));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason).toMatch(/entity/);
  });

  it('rejects an over-long string and ES|QL text as a filter', () => {
    expect(parseMetricDefinition(feature({ ...definition, field: 'x'.repeat(600) })).ok).toBe(
      false
    );
    expect(parseMetricDefinition(feature({ ...definition, filters: 'status == "ERROR"' })).ok).toBe(
      false
    );
  });

  it('keeps definition ids stable under feature slug matching', () => {
    const id = `md_0123456789abcdef${METRIC_DEFINITION_ID_SUFFIX}`;
    expect(normalizeFeatureSlugForMatching(id)).toBe(id);
    expect(normalizeFeatureSlugForMatching('md_0123456789abcdef')).not.toBe('md_0123456789abcdef');
  });
});
