/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Feature, FeatureUpsert, MetricDefinition } from '@kbn/significant-events-schema';
import { parseMetricDefinition } from '@kbn/significant-events-schema';
import { definitionId } from '../bindings/build_bindings';
import type { DefinitionKiClient } from './store';
import { MAX_DEFINITIONS_PER_SOURCE, storeDefinitions, toFeature } from './store';

const base: MetricDefinition = {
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
  checks: { preview: 'pass' },
  preview_record: null,
  produced_by: { code_version: 'test', at: '2026-12-03T00:00:00Z' },
};

const withField = (field: string, extra: Partial<MetricDefinition> = {}): MetricDefinition => ({
  ...base,
  field,
  ...extra,
});

/** An in-memory KI store holding features of one source. */
const fakeKiClient = (): DefinitionKiClient & {
  features: Map<string, Feature>;
  bulkCalls: number;
} => {
  const features = new Map<string, Feature>();
  const client = {
    features,
    bulkCalls: 0,
    getFeatures: async () => ({ hits: [...features.values()] }),
    bulk: async (
      sourceId: string,
      operations: Array<
        { index: { feature: FeatureUpsert } } | { delete: { type: 'feature'; id: string } }
      >
    ) => {
      client.bulkCalls += 1;
      for (const operation of operations) {
        if ('index' in operation) {
          features.set(operation.index.feature.id, {
            ...operation.index.feature,
            uuid: operation.index.feature.id,
            source_id: sourceId,
          });
        } else {
          features.delete(operation.delete.id);
        }
      }
      return { applied: operations.length, skipped: 0 };
    },
  };
  return client;
};

describe('storeDefinitions', () => {
  it('writes one feature per definition that parses back to the same definition', async () => {
    const kiClient = fakeKiClient();
    const result = await storeDefinitions({
      kiClient,
      sourceId: 's',
      origin: 'catalog',
      definitions: [base],
    });
    expect(result).toEqual({ written: 1, unchanged: 0, deleted: 0, overflow: 0 });
    const [stored] = [...kiClient.features.values()];
    expect(stored.id).toBe(definitionId(base));
    expect(stored.expires_at).toBeUndefined();
    expect(parseMetricDefinition(stored)).toMatchObject({ ok: true, definition: base });
  });

  it('gives the same ids for the same input and rewrites nothing on a rerun', async () => {
    const kiClient = fakeKiClient();
    await storeDefinitions({ kiClient, sourceId: 's', origin: 'catalog', definitions: [base] });
    const ids = [...kiClient.features.keys()];
    const rerun = await storeDefinitions({
      kiClient,
      sourceId: 's',
      origin: 'catalog',
      definitions: [{ ...base, produced_by: { code_version: 'test', at: '2026-12-04T00:00:00Z' } }],
    });
    expect(rerun).toEqual({ written: 0, unchanged: 1, deleted: 0, overflow: 0 });
    expect([...kiClient.features.keys()]).toEqual(ids);
  });

  it('rewrites a changed definition and deletes one that is gone', async () => {
    const kiClient = fakeKiClient();
    await storeDefinitions({
      kiClient,
      sourceId: 's',
      origin: 'catalog',
      definitions: [base, withField('metrics.other_duration_milliseconds')],
    });
    const result = await storeDefinitions({
      kiClient,
      sourceId: 's',
      origin: 'catalog',
      definitions: [{ ...base, combine_series: 'max' }],
    });
    expect(result).toEqual({ written: 1, unchanged: 0, deleted: 1, overflow: 0 });
    expect(kiClient.features.size).toBe(1);
  });

  it('leaves definitions of the other origin alone', async () => {
    const kiClient = fakeKiClient();
    const agentMade = withField('metrics.queue_depth', {
      origin: 'agent',
      catalog_signal: null,
      signal: 'queue.depth',
    });
    kiClient.features.set(definitionId(agentMade), {
      ...toFeature(agentMade),
      uuid: 'a',
      source_id: 's',
    });
    await storeDefinitions({ kiClient, sourceId: 's', origin: 'catalog', definitions: [] });
    expect(kiClient.features.has(definitionId(agentMade))).toBe(true);
  });

  it('keeps at most the cap, most confident first, and reports the overflow', async () => {
    const kiClient = fakeKiClient();
    const many = Array.from({ length: MAX_DEFINITIONS_PER_SOURCE + 5 }, (_, i) =>
      withField(`metrics.f${i}_milliseconds`, i < 5 ? { checks: { preview: 'fail' } } : {})
    );
    const result = await storeDefinitions({
      kiClient,
      sourceId: 's',
      origin: 'catalog',
      definitions: many,
    });
    expect(result.overflow).toBe(5);
    expect(kiClient.features.size).toBe(MAX_DEFINITIONS_PER_SOURCE);
    const fields = [...kiClient.features.values()].map((feature) => feature.properties.field);
    expect(fields).not.toContain('metrics.f0_milliseconds');
  });
});
