/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loadCatalog } from '../catalog/load_catalog';
import type { FieldEvidence } from '../field_facts/describe_field';
import { describeField } from '../field_facts/describe_field';
import { renderPreview } from '../definitions/render_preview';
import { buildBindings, definitionId } from './build_bindings';

const producedBy = { code_version: 'test', at: '2026-12-03T00:00:00Z' };
const SERVICE = 'resource.attributes.service.name';

const facts = (evidence: Array<Partial<FieldEvidence> & { field: string }>) =>
  evidence.map((item) =>
    describeField({
      dataStream: 'metrics-any.otel-default',
      mappingType: 'double',
      dimensions: [SERVICE],
      ...item,
    })
  );

describe('buildBindings', () => {
  it('binds a Prometheus spelling of a convention histogram whatever the dataset is called', () => {
    const { definitions } = buildBindings(
      loadCatalog(),
      facts([
        {
          field: 'metrics.rpc_server_duration_milliseconds',
          mappingType: 'histogram',
          timeSeriesMetric: 'histogram',
          dimensions: [SERVICE, 'attributes.rpc_method'],
        },
      ]),
      producedBy
    );
    const latency = definitions.find(({ signal }) => signal === 'rpc.server.latency_p95');
    expect(latency).toMatchObject({
      origin: 'catalog',
      entity: { type: 'service', name_field: SERVICE },
      series_key: ['attributes.rpc_method'],
      read: {
        query_mode: 'TS',
        recipe: 'percentile',
        percentile: 95,
        histogram_conversion: 'TO_EXPONENTIAL_HISTOGRAM',
      },
      combine_series: 'merge_distribution',
      unit: 'ms',
      scale: 1,
    });
    expect(definitions.map(({ signal }) => signal)).toEqual(
      expect.arrayContaining(['rpc.server.latency_p95', 'rpc.server.request_rate'])
    );
  });

  it('scales a seconds histogram to milliseconds', () => {
    const { definitions } = buildBindings(
      loadCatalog(),
      facts([
        {
          field: 'metrics.http_server_request_duration_seconds',
          mappingType: 'histogram',
          timeSeriesMetric: 'histogram',
        },
      ]),
      producedBy
    );
    expect(definitions.find(({ signal }) => signal === 'http.server.latency_p95')?.scale).toBe(
      1000
    );
  });

  it('pairs an error ratio with its request rate and filters keyword status codes by class', () => {
    const { definitions } = buildBindings(
      loadCatalog(),
      facts([
        {
          field: 'metrics.http_server_duration_milliseconds',
          mappingType: 'histogram',
          timeSeriesMetric: 'histogram',
          dimensions: [SERVICE, 'attributes.http_status_code'],
          dimensionTypes: { 'attributes.http_status_code': 'keyword' },
        },
      ]),
      producedBy
    );
    const errors = definitions.find(({ signal }) => signal === 'http.server.error_ratio');
    const requests = definitions.find(({ signal }) => signal === 'http.server.request_rate');
    expect(errors?.ratio_of).toBe(requests && definitionId(requests));
    expect(JSON.stringify(errors?.filters)).toContain('"startsWith":"5"');
    expect(errors?.zero_fill).toBe(true);
  });

  it('skips a binding whose required filter dimension is missing', () => {
    const { definitions, skipped } = buildBindings(
      loadCatalog(),
      facts([{ field: 'metrics.traces_span_metrics_calls_total', timeSeriesMetric: 'counter' }]),
      producedBy
    );
    expect(definitions.some(({ signal }) => signal === 'span.error_ratio')).toBe(false);
    expect(skipped).toContainEqual(
      expect.objectContaining({
        signal: 'span.error_ratio',
        reason: 'missing filter dimension status.code',
      })
    );
    expect(definitions.find(({ signal }) => signal === 'span.call_rate')?.read.recipe).toBe('rate');
  });

  it('binds an ECS field only in its dataset', () => {
    const inDataset = buildBindings(
      loadCatalog(),
      facts([
        {
          field: 'kubernetes.container.cpu.usage.limit.pct',
          dataStream: 'metrics-kubernetes.container-default',
          timeSeriesMetric: 'gauge',
          dimensions: [
            'kubernetes.deployment.name',
            'kubernetes.pod.uid',
            'kubernetes.container.name',
          ],
        },
      ]),
      producedBy
    );
    expect(inDataset.definitions[0]).toMatchObject({
      signal: 'k8s.container.cpu_vs_limit',
      entity: { type: 'service', name_field: 'kubernetes.deployment.name' },
      native_entity: { type: 'container', name_field: 'kubernetes.container.name' },
      series_split: ['kubernetes.pod.uid', 'kubernetes.container.name'],
      combine_series: 'max',
    });
    const elsewhere = buildBindings(
      loadCatalog(),
      facts([
        {
          field: 'kubernetes.container.cpu.usage.limit.pct',
          dataStream: 'metrics-other-default',
          timeSeriesMetric: 'gauge',
        },
      ]),
      producedBy
    );
    expect(elsewhere.definitions).toEqual([]);
  });

  it('turns a delta counter rate into a per-minute sum scaled to per second', () => {
    const { definitions } = buildBindings(
      loadCatalog(),
      facts([
        {
          field: 'metrics.traces_span_metrics_calls_total',
          timeSeriesMetric: 'counter',
          startTimestamp: { series: 4, fixed: 0, moving: 4 },
        },
      ]),
      producedBy
    );
    expect(definitions.find(({ signal }) => signal === 'span.call_rate')).toMatchObject({
      read: { query_mode: 'FROM', recipe: 'delta_sum' },
      scale: 1 / 60,
      combine_series: 'sum',
    });
  });
});

describe('renderPreview', () => {
  const range = { from: '2026-04-19T12:00:00Z', to: '2026-04-19T13:00:00Z' };
  const [latency] = buildBindings(
    loadCatalog(),
    facts([
      {
        field: 'metrics.rpc_server_duration_milliseconds',
        mappingType: 'histogram',
        timeSeriesMetric: 'histogram',
        dimensions: [SERVICE, 'attributes.rpc_method'],
      },
    ]),
    producedBy
  ).definitions;

  it('renders a TS percentile with absolute bounds and no NOW()', () => {
    const query = renderPreview(latency, 'metrics-x', range);
    expect(query).toBe(
      [
        'TS metrics-x',
        '| WHERE @timestamp >= TO_DATETIME("2026-04-19T12:00:00.000Z") AND @timestamp < TO_DATETIME("2026-04-19T13:00:00.000Z") AND metrics.rpc_server_duration_milliseconds IS NOT NULL',
        '| STATS v = PERCENTILE(TO_EXPONENTIAL_HISTOGRAM(metrics.rpc_server_duration_milliseconds), 95) BY minute = TBUCKET(1 minute), entity = resource.attributes.service.name, attributes.rpc_method',
        '| EVAL value = v',
        '| KEEP minute, entity, attributes.rpc_method, value',
        '| SORT minute',
        '| LIMIT 1000',
      ].join('\n')
    );
    expect(query).not.toMatch(/NOW\(\)/);
  });

  it('applies scale and a streamlang filter', () => {
    const query = renderPreview(
      { ...latency, scale: 1000, filters: { field: 'attributes.rpc_grpc_status_code', eq: '2' } },
      'metrics-x',
      range
    );
    expect(query).toContain('EVAL value = (v) * 1000');
    expect(query).toMatch(/attributes\.rpc_grpc_status_code.*"2"/);
  });

  it('refuses an invalid time', () => {
    expect(() => renderPreview(latency, 'metrics-x', { from: 'yesterday', to: range.to })).toThrow(
      /Invalid time/
    );
  });
});
