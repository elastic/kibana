/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FieldEvidence } from './describe_field';
import { describeField } from './describe_field';
import { canonicalName, conventionNameVariants } from './names';

const evidence = (overrides: Partial<FieldEvidence>): FieldEvidence => ({
  field: 'metrics.example',
  dataStream: 'metrics-example-default',
  mappingType: 'double',
  dimensions: ['resource.attributes.service.name'],
  ...overrides,
});

describe('describeField', () => {
  describe('metric type and counter kind', () => {
    it('reads a counter as cumulative from the mapping alone', () => {
      const facts = describeField(evidence({ timeSeriesMetric: 'counter' }));
      expect(facts).toMatchObject({
        metric_type: 'counter',
        metric_type_basis: 'mapping',
        counter_kind: 'cumulative',
        counter_kind_basis: 'mapping',
        read_recipe: 'rate',
        combine: 'sum',
      });
    });

    it('reads a counter as delta when start_timestamp moves with each point', () => {
      const facts = describeField(
        evidence({
          timeSeriesMetric: 'counter',
          startTimestamp: { series: 10, fixed: 1, moving: 9 },
        })
      );
      expect(facts).toMatchObject({
        counter_kind: 'delta',
        counter_kind_basis: 'source_docs',
        read_recipe: 'delta_sum',
      });
    });

    it('keeps cumulative when start_timestamp is fixed per series', () => {
      const facts = describeField(
        evidence({
          timeSeriesMetric: 'counter',
          startTimestamp: { series: 4, fixed: 4, moving: 0 },
        })
      );
      expect(facts.counter_kind).toBe('cumulative');
      expect(facts.counter_kind_basis).toBe('source_docs');
    });

    it('never uses values to decide the counter kind', () => {
      const facts = describeField(
        evidence({ timeSeriesMetric: 'counter', valueRange: { min: 0, max: 3 } })
      );
      expect(facts.counter_kind).toBe('cumulative');
    });

    it('reads a histogram as delta by convention and percentiles as the recipe', () => {
      const facts = describeField(
        evidence({
          field: 'metrics.rpc_server_duration_milliseconds',
          mappingType: 'histogram',
          timeSeriesMetric: 'histogram',
        })
      );
      expect(facts).toMatchObject({
        metric_type: 'histogram',
        temporality: 'delta',
        temporality_basis: 'convention',
        read_recipe: 'histogram_percentile',
        combine: 'merge_distribution',
        unit: 'ms',
        unit_class: 'latency',
      });
    });

    it('flags a cumulative histogram', () => {
      const facts = describeField(
        evidence({ mappingType: 'histogram', startTimestamp: { series: 3, fixed: 3, moving: 0 } })
      );
      expect(facts.temporality).toBe('cumulative');
      expect(facts.flags).toContain('cumulative_histogram');
    });

    it('falls back to name rules without time_series_metric', () => {
      expect(
        describeField(evidence({ field: 'indices.search.query_total', mappingType: 'long' }))
      ).toMatchObject({
        metric_type: 'counter',
        metric_type_basis: 'name',
        counter_kind_basis: 'name',
      });
      expect(
        describeField(evidence({ field: 'jvm.mem.heap_used_percent', mappingType: 'long' }))
      ).toMatchObject({
        metric_type: 'gauge',
        metric_type_basis: 'default',
      });
    });

    it('treats non numeric fields as other and not readable', () => {
      expect(describeField(evidence({ mappingType: 'keyword' }))).toMatchObject({
        metric_type: 'other',
        read_recipe: 'not_readable',
      });
    });
  });

  describe('unit', () => {
    it.each([
      ['metrics.http_server_duration_milliseconds', 'ms'],
      ['metrics.process_cpu_time_seconds_total', 's'],
      ['metrics.gc_pause_nanoseconds', 'ns'],
      ['metrics.container_memory_usage_bytes', 'bytes'],
      ['metrics.system_cpu_utilization_ratio', 'ratio'],
      ['kubernetes.container.cpu.usage.limit.pct', 'ratio'],
      ['metrics.disk_used_percent', 'percent'],
      ['metrics.span_calls_total', 'count'],
    ])('infers %s as %s from the name', (field, unit) => {
      expect(describeField(evidence({ field, timeSeriesMetric: 'gauge' }))).toMatchObject({
        unit,
        unit_source: 'inferred',
      });
    });

    it.each([
      ['metrics.k8s.pod.cpu.time', 's'],
      ['metrics.container.cpu.time', 's'],
      ['metrics.k8s.pod.memory.usage', 'bytes'],
      ['metrics.k8s.node.filesystem.available', 'bytes'],
      ['metrics.k8s.pod.network.io', 'bytes'],
      ['metrics.k8s.container.restarts', 'count'],
      ['metrics.system.network.errors', 'count'],
    ])('infers %s as %s from the semantic convention name', (field, unit) => {
      expect(describeField(evidence({ field, timeSeriesMetric: 'counter' }))).toMatchObject({
        unit,
        unit_basis: 'convention',
      });
    });

    it('prefers the mapping unit', () => {
      expect(
        describeField(evidence({ field: 'metrics.latency_seconds', mappingUnit: 'ms' }))
      ).toMatchObject({ unit: 'ms', unit_source: 'mapping' });
    });

    it('prefers the catalog unit over the name', () => {
      expect(
        describeField(evidence({ field: 'metrics.rpc.server.duration' }), { unit: 'ms' })
      ).toMatchObject({
        unit: 'ms',
        unit_source: 'catalog',
      });
    });

    it('turns a ratio above one into a percent', () => {
      const facts = describeField(
        evidence({ field: 'metrics.cpu_utilization_ratio', valueRange: { min: 0, max: 87 } })
      );
      expect(facts).toMatchObject({ unit: 'percent', unit_basis: 'values', bounded: true });
      expect(facts.flags).toContain('ratio_above_one');
    });

    it('turns a ratio far above 100 into other', () => {
      expect(
        describeField(evidence({ field: 'metrics.queue_ratio', valueRange: { min: 0, max: 4000 } }))
          .unit
      ).toBe('other');
    });

    it('keeps other for an unknown gauge name', () => {
      expect(describeField(evidence({ field: 'metrics.mystery' }))).toMatchObject({
        unit: 'other',
        unit_class: 'other',
        unit_source: 'none',
      });
    });

    it('reads UCUM annotations as counts', () => {
      expect(describeField(evidence({ mappingUnit: '{request}' })).unit).toBe('count');
    });
  });

  describe('entity and series', () => {
    it('reads collector self telemetry as the source', () => {
      expect(
        describeField(evidence({ field: 'metrics.otelcol_exporter_sent_spans_total' })).entity
      ).toEqual({ type: 'source', name_field: 'resource.attributes.service.name' });
    });

    it('reads system metrics as the host even with a service name', () => {
      const facts = describeField(
        evidence({
          field: 'metrics.system_memory_usage_bytes',
          dimensions: ['resource.attributes.service.name', 'resource.attributes.host.name'],
        })
      );
      expect(facts.entity).toEqual({ type: 'source', name_field: 'resource.attributes.host.name' });
      expect(facts.native_entity?.type).toBe('host');
    });

    it('reads datastore receiver metrics without a service as a dependency, never named by host', () => {
      expect(
        describeField(
          evidence({
            field: 'metrics.redis_clients_connected',
            dimensions: ['resource.attributes.host.name'],
          })
        ).entity
      ).toEqual({ type: 'dependency', name_field: null });
      expect(
        describeField(
          evidence({
            field: 'metrics.postgresql_backends',
            dimensions: [
              'resource.attributes.host.name',
              'resource.attributes.service.instance.id',
            ],
          })
        ).entity
      ).toEqual({ type: 'dependency', name_field: 'resource.attributes.service.instance.id' });
    });

    it('keeps a named service for queue client metrics', () => {
      expect(
        describeField(evidence({ field: 'metrics.kafka_consumer_records_lag' })).entity.type
      ).toBe('service');
    });

    it('names the workload when there is no service', () => {
      expect(describeField(evidence({ dimensions: ['attributes.container_name'] })).entity).toEqual(
        {
          type: 'service',
          name_field: 'attributes.container_name',
        }
      );
    });

    it('splits only on series identities when cardinality is unknown', () => {
      const facts = describeField(
        evidence({
          dimensions: [
            'resource.attributes.k8s.pod.name',
            'resource.attributes.k8s.pod.uid',
            'resource.attributes.host.ip',
            'resource.attributes.os.description',
          ],
        })
      );
      // The pod already is the entity, so its uid splits nothing further.
      expect(facts.entity.name_field).toBe('resource.attributes.k8s.pod.name');
      expect(facts.series_split).toEqual([]);
    });

    it('splits on one identity per kind among varying resource attributes', () => {
      const facts = describeField(
        evidence({
          dimensions: [
            'resource.attributes.service.name',
            'resource.attributes.k8s.pod.name',
            'resource.attributes.k8s.pod.uid',
            'resource.attributes.host.ip',
            'resource.attributes.os.description',
            'attributes.state',
          ],
          varyingDimensions: [
            'resource.attributes.k8s.pod.name',
            'resource.attributes.k8s.pod.uid',
            'resource.attributes.host.ip',
            'resource.attributes.os.description',
            'attributes.state',
          ],
        })
      );
      expect(facts.series_split).toEqual(['resource.attributes.k8s.pod.name', 'attributes.state']);
    });

    it('always splits on the service instance', () => {
      const facts = describeField(
        evidence({
          dimensions: [
            'resource.attributes.service.name',
            'resource.attributes.service.instance.id',
          ],
          varyingDimensions: [],
        })
      );
      expect(facts.series_split).toEqual(['resource.attributes.service.instance.id']);
    });

    it('combines gauges by the worst series, counts and bytes by sum', () => {
      expect(describeField(evidence({ field: 'metrics.queue_depth' })).combine).toBe('max');
      expect(describeField(evidence({ field: 'metrics.heap_used_bytes' })).combine).toBe('sum');
      expect(describeField(evidence({ field: 'metrics.cpu_utilization_ratio' })).combine).toBe(
        'max'
      );
    });

    it('names the service first and keeps the container as native entity', () => {
      const facts = describeField(
        evidence({ dimensions: ['attributes.container_name', 'resource.attributes.service.name'] })
      );
      expect(facts.entity).toEqual({
        type: 'service',
        name_field: 'resource.attributes.service.name',
      });
      expect(facts.native_entity).toEqual({
        type: 'container',
        name_field: 'attributes.container_name',
      });
    });

    it('falls back to the native entity as a source entity', () => {
      const facts = describeField(evidence({ dimensions: ['host.name', 'system.cpu.state'] }));
      expect(facts.entity).toEqual({ type: 'source', name_field: 'host.name' });
    });

    it('splits only on dimensions that vary inside an entity and keeps operations as series keys', () => {
      const facts = describeField(
        evidence({
          dimensions: [
            'resource.attributes.service.name',
            'resource.attributes.service.version',
            'attributes.http.route',
            'resource.attributes.host.name',
            '_metric_names_hash',
          ],
          varyingDimensions: ['attributes.http.route', 'resource.attributes.host.name'],
        })
      );
      expect(facts.series_key).toEqual(['attributes.http.route']);
      expect(facts.series_split).toEqual(['resource.attributes.host.name']);
    });
  });
});

describe('names', () => {
  it('makes storage prefixes, dots and underscores equal', () => {
    expect(canonicalName('resource.attributes.service.name')).toBe('service_name');
    expect(canonicalName('attributes.service_name')).toBe('service_name');
    expect(canonicalName('metrics.rpc_server_duration_milliseconds')).toBe(
      'rpc_server_duration_milliseconds'
    );
  });

  it('builds the Prometheus spellings of a convention name', () => {
    expect(conventionNameVariants('rpc.server.duration', 'ms', 'histogram')).toContain(
      'rpc_server_duration_milliseconds'
    );
    expect(conventionNameVariants('http.server.request.duration', 's', 'histogram')).toContain(
      'http_server_request_duration_seconds'
    );
    expect(conventionNameVariants('traces.span.metrics.calls', '1', 'counter')).toContain(
      'traces_span_metrics_calls_total'
    );
    expect(conventionNameVariants('system.cpu.utilization', '1', 'gauge')).toContain(
      'system_cpu_utilization_ratio'
    );
    expect(conventionNameVariants('k8s.container.restarts', '{restart}', 'counter')).toContain(
      'k8s_container_restarts_total'
    );
  });
});
