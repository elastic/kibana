/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { metricDefinitionSchema } from '@kbn/significant-events-schema';
import { loadCatalog } from '../catalog/load_catalog';
import { buildBindings, definitionId } from '../bindings/build_bindings';
import { describeField } from '../field_facts/describe_field';
import type { AgentProposal } from './agent_definitions';
import { buildAgentDefinitions } from './agent_definitions';

const SERVICE = 'resource.attributes.service.name';
const producedBy = { code_version: 'test', at: '2026-12-03T00:00:00Z' };

const facts = [
  describeField({
    field: 'metrics.kafka_consumer_records_lag',
    dataStream: 'metrics-x',
    mappingType: 'double',
    timeSeriesMetric: 'gauge',
    dimensions: [SERVICE, 'attributes.topic', 'attributes.partition'],
  }),
  describeField({
    field: 'metrics.app_jobs_total',
    dataStream: 'metrics-x',
    mappingType: 'double',
    timeSeriesMetric: 'counter',
    dimensions: [SERVICE, 'attributes.outcome'],
  }),
  describeField({
    field: 'metrics.rpc_server_duration_milliseconds',
    dataStream: 'metrics-x',
    mappingType: 'histogram',
    timeSeriesMetric: 'histogram',
    dimensions: [SERVICE, 'attributes.rpc_method'],
  }),
  describeField({
    field: 'metrics.label_only',
    dataStream: 'metrics-x',
    mappingType: 'keyword',
    dimensions: [SERVICE],
  }),
];
const catalogDefinitions = buildBindings(loadCatalog(), facts, producedBy).definitions;

const proposal = (overrides: Partial<AgentProposal>): AgentProposal => ({
  signal: 'kafka.consumer.lag',
  field: 'metrics.kafka_consumer_records_lag',
  symptom_class: 'saturation',
  direction: 'higher_is_worse',
  why: 'Consumers fall behind and messages wait.',
  ...overrides,
});

const run = (proposals: AgentProposal[]) =>
  buildAgentDefinitions({
    proposals,
    facts,
    catalogDefinitions,
    runId: 'run-1',
    model: 'model-x',
    producedBy,
  });

describe('buildAgentDefinitions', () => {
  it('fills every fact from part B and keeps the agent choices in one block', () => {
    const { accepted, rejected } = run([proposal({})]);
    expect(rejected).toEqual([]);
    expect(accepted[0]).toMatchObject({
      origin: 'agent',
      catalog_signal: null,
      signal: 'kafka.consumer.lag',
      entity: { type: 'service', name_field: SERVICE },
      read: { query_mode: 'TS', recipe: 'gauge', gauge_agg: 'max' },
      agent: { why: 'Consumers fall behind and messages wait.', run_id: 'run-1', model: 'model-x' },
    });
    expect(metricDefinitionSchema.safeParse(accepted[0]).success).toBe(true);
  });

  it('pairs a filtered errors counter with the unfiltered reading of the same field', () => {
    const { accepted } = run([
      proposal({
        signal: 'app.jobs.rate',
        field: 'metrics.app_jobs_total',
        symptom_class: 'traffic',
        direction: 'both',
      }),
      proposal({
        signal: 'app.jobs.failed',
        field: 'metrics.app_jobs_total',
        symptom_class: 'errors',
        filters: { field: 'attributes.outcome', eq: 'failure' },
      }),
    ]);
    const [requests, failures] = accepted;
    expect(failures).toMatchObject({
      read: { recipe: 'rate' },
      unit: 'count_per_s',
      zero_fill: true,
      ratio_of: definitionId(requests),
    });
  });

  it.each([
    [{ field: 'metrics.nope' }, /unknown field/],
    [{ entity_field: 'attributes.nope' }, /not a dimension/],
    [{ filters: { field: 'attributes.nope', eq: 'x' } }, /filter reads attributes.nope/],
    [{ field: 'metrics.label_only' }, /cannot be read/],
    [
      { field: 'metrics.kafka_consumer_records_lag', symptom_class: 'latency' as const },
      /latency signal needs/,
    ],
    [
      { field: 'metrics.rpc_server_duration_milliseconds', symptom_class: 'latency' as const },
      /already covered by catalog signal rpc.server.latency_p95/,
    ],
  ])('rejects %j with a reason the agent can act on', (overrides, reason) => {
    const { accepted, rejected } = run([proposal(overrides as Partial<AgentProposal>)]);
    expect(accepted).toEqual([]);
    expect(rejected[0].reason).toMatch(reason);
  });

  it('resolves the passthrough name the catalogue shows', () => {
    const { accepted } = run([
      proposal({ field: 'kafka_consumer_records_lag', entity_field: 'service.name' }),
    ]);
    expect(accepted[0]).toMatchObject({
      field: 'metrics.kafka_consumer_records_lag',
      entity: { name_field: SERVICE },
    });
  });

  it('rejects a duplicate of an accepted proposal', () => {
    const { accepted, rejected } = run([proposal({}), proposal({ signal: 'kafka.lag.again' })]);
    expect(accepted).toHaveLength(1);
    expect(rejected[0].reason).toMatch(/duplicate/);
  });
});
