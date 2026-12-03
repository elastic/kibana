/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MetricDefinition } from '@kbn/significant-events-schema';
import { compileRules, splitSourceQuery } from './compile_rules';

const SERVICE = 'resource.attributes.service.name';

const definition = (overrides: Partial<MetricDefinition>): MetricDefinition => ({
  schema_version: 1,
  origin: 'catalog',
  catalog_signal: 'rpc.server.latency_p95',
  catalog_version: '2026.12.0',
  signal: 'rpc.server.latency_p95',
  symptom_class: 'latency',
  direction: 'higher_is_worse',
  entity: { type: 'service', name_field: SERVICE },
  native_entity: null,
  details_fields: [],
  data_stream: null,
  field: 'metrics.rpc_server_duration_milliseconds',
  mapping_type: 'histogram',
  metric_type: 'histogram',
  counter_kind: null,
  counter_kind_basis: null,
  temporality: 'delta',
  unit: 'ms',
  unit_source: 'catalog',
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
  series_key: [],
  combine_series: 'merge_distribution',
  zero_fill: false,
  ratio_of: null,
  ratio_denominator_field: null,
  filters: null,
  agent: null,
  checks: {},
  preview_record: null,
  produced_by: { code_version: 'test', at: '2026-12-03T00:00:00Z' },
  ...overrides,
});

const calls = definition({
  signal: 'span.call_rate',
  catalog_signal: 'span.call_rate',
  symptom_class: 'traffic',
  field: 'metrics.traces_span_metrics_calls_total',
  metric_type: 'counter',
  mapping_type: 'double',
  counter_kind: 'cumulative',
  temporality: null,
  unit: 'count_per_s',
  unit_class: 'count',
  read: { query_mode: 'TS', recipe: 'rate' },
  combine_series: 'sum',
});
const errors = definition({
  ...calls,
  signal: 'span.error_ratio',
  catalog_signal: 'span.error_ratio',
  symptom_class: 'errors',
  filters: { field: 'attributes.status_code', eq: 'STATUS_CODE_ERROR' },
  zero_fill: true,
  ratio_of: 'calls',
});
const source = { title: 'ORCA', esql: 'FROM metrics-a,metrics-b' };

describe('compileRules', () => {
  it('puts every definition with the same entity, mode and series key in one rule', () => {
    const { rules, skipped } = compileRules({
      source,
      definitions: [
        { id: 'latency', definition: definition({ scale: 1000 }) },
        { id: 'calls', definition: calls },
        { id: 'errors', definition: errors },
      ],
      cpsEnabled: false,
    });
    expect(skipped).toEqual([]);
    expect(rules).toHaveLength(1);
    const [rule] = rules;
    expect(Object.values(rule.columns).sort()).toEqual(['calls', 'errors', 'latency']);
    expect(rule.data.schedule).toEqual({ every: '1m', lookback: '6m' });
    expect(rule.data.query.base).toBe(
      [
        'TS metrics-a,metrics-b',
        '| WHERE metrics.traces_span_metrics_calls_total IS NOT NULL OR metrics.rpc_server_duration_milliseconds IS NOT NULL',
        '| STATS c0 = SUM(RATE(metrics.traces_span_metrics_calls_total)), c1 = SUM(RATE(metrics.traces_span_metrics_calls_total)) WHERE COALESCE(`attributes.status_code` == "STATUS_CODE_ERROR", FALSE), c2 = PERCENTILE(TO_EXPONENTIAL_HISTOGRAM(metrics.rpc_server_duration_milliseconds), 95) BY minute = TBUCKET(1 minute), entity = resource.attributes.service.name',
        '| EVAL c2 = (c2) * 1000',
        '| KEEP minute, entity, c0, c1, c2',
        '| LIMIT 1000',
      ].join('\n')
    );
    expect(rule.data.query.base).not.toMatch(/NOW\(\)|TO_DATETIME/);
  });

  it('splits rules by entity field, query mode and series key', () => {
    const { rules } = compileRules({
      source,
      definitions: [
        { id: 'a', definition: definition({}) },
        { id: 'b', definition: definition({ series_key: ['attributes.rpc_method'] }) },
        {
          id: 'c',
          definition: definition({ entity: { type: 'source', name_field: 'host.name' } }),
        },
        { id: 'd', definition: { ...calls, read: { query_mode: 'FROM', recipe: 'delta_sum' } } },
      ],
      cpsEnabled: false,
    });
    expect(rules).toHaveLength(4);
    expect(rules.find(({ queryMode }) => queryMode === 'FROM')?.data.query.base).toContain(
      'BUCKET(@timestamp, 1 minute)'
    );
  });

  it('splits a group that would pass the column cap', () => {
    const many = Array.from({ length: 61 }, (_, i) => ({
      id: `m${String(i).padStart(2, '0')}`,
      definition: definition({ field: `metrics.f${i}_milliseconds` }),
    }));
    expect(compileRules({ source, definitions: many, cpsEnabled: false }).rules).toHaveLength(2);
  });

  it('adds the project routing prefix when cross-project search is on', () => {
    const { rules } = compileRules({
      source,
      definitions: [{ id: 'a', definition: definition({}) }],
      cpsEnabled: true,
    });
    expect(rules[0].data.query.base).not.toBe(
      compileRules({
        source,
        definitions: [{ id: 'a', definition: definition({}) }],
        cpsEnabled: false,
      }).rules[0].data.query.base
    );
  });

  it('skips every definition of a source whose query does more than filter', () => {
    const { rules, skipped } = compileRules({
      source: { title: 'x', esql: 'FROM metrics-a | STATS COUNT(*)' },
      definitions: [{ id: 'a', definition: definition({}) }],
      cpsEnabled: false,
    });
    expect(rules).toEqual([]);
    expect(skipped[0].id).toBe('a');
  });
});

describe('splitSourceQuery', () => {
  it('keeps the admin filters and drops METADATA', () => {
    expect(
      splitSourceQuery('FROM metrics-* METADATA _index | WHERE data_stream.namespace == "prod"')
    ).toEqual({
      targets: 'metrics-*',
      pipeline: '| WHERE data_stream.namespace == "prod"',
    });
  });
});
