/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EntityDefinitionWithoutId } from '@kbn/entity-store/common';
import { hostLikeFixture, k8sDeploymentFixture, k8sNodeFixture } from '../__fixtures__/definitions';
import { probeAllAs } from '../__fixtures__/source_probes';
import { buildColumns, fieldOfColumn, planColumnNames } from './columns';
import { InventoryDefinitionError } from './errors';
import { resolveIdentityPlan } from './identity';
import { planSources } from './source_plans';

const plansOf = (definition: EntityDefinitionWithoutId) =>
  planSources(definition, probeAllAs(definition, false));

const columnsOf = (definition: EntityDefinitionWithoutId) =>
  buildColumns(definition, plansOf(definition), resolveIdentityPlan(definition));

describe('buildColumns', () => {
  it.each([
    [
      k8sDeploymentFixture.type,
      k8sDeploymentFixture,
      [
        ['entity.id', 'id'],
        ['kubernetes.namespace', 'identity'],
        ['kubernetes.deployment.name', 'identity'],
        ['cluster', 'attribute'],
        ['paused', 'attribute'],
        ['last_seen', 'last_seen'],
      ],
    ],
    [
      k8sNodeFixture.type,
      k8sNodeFixture,
      [
        ['entity.id', 'id'],
        ['kubernetes.node.name', 'identity'],
        ['cluster', 'attribute'],
        ['os', 'attribute'],
        ['os.type', 'attribute'],
        ['last_seen', 'last_seen'],
      ],
    ],
    [
      hostLikeFixture.type,
      hostLikeFixture,
      [
        ['entity.id', 'id'],
        ['host.id', 'identity'],
        ['host.name', 'identity'],
        ['os', 'attribute'],
        ['last_seen', 'last_seen'],
      ],
    ],
  ] as const)('orders the columns of %s', (_type, definition, expected) => {
    expect(columnsOf(definition).map(({ name, kind }) => [name, kind])).toEqual(expected);
  });

  it('lists an entity.id identity field once, as the id column', () => {
    const definition: EntityDefinitionWithoutId = {
      ...k8sNodeFixture,
      identityField: { singleField: 'entity.id' },
    };
    expect(columnsOf(definition).map(({ name, kind }) => [name, kind])).toEqual([
      ['entity.id', 'id'],
      ['cluster', 'attribute'],
      ['os', 'attribute'],
      ['os.type', 'attribute'],
      ['last_seen', 'last_seen'],
    ]);
  });

  it('merges an attribute declared by two sources into one column recording both fields', () => {
    const attributes = columnsOf(k8sDeploymentFixture).filter(({ kind }) => kind === 'attribute');
    expect(attributes).toEqual([
      {
        name: 'cluster',
        kind: 'attribute',
        fieldByPlan: { 0: 'orchestrator.cluster.name', 1: 'orchestrator.cluster.name' },
      },
      { name: 'paused', kind: 'attribute', fieldByPlan: { 1: 'kubernetes.deployment.paused' } },
    ]);
  });

  it.each(['last_seen', 'entity.id'])('throws when an attribute is named %s', (name) => {
    const definition: EntityDefinitionWithoutId = {
      ...k8sNodeFixture,
      dynamic: {
        sources: [{ indexPattern: 'metrics-*', attributes: [{ name, field: 'some.field' }] }],
      },
    };
    expect(() => columnsOf(definition)).toThrow(InventoryDefinitionError);
    expect(() => columnsOf(definition)).toThrow(
      `attribute name "${name}" is reserved by the inventory query generator for its own output column`
    );
  });

  it('throws when an attribute is named like an identity field', () => {
    const definition: EntityDefinitionWithoutId = {
      ...k8sNodeFixture,
      identityField: { singleField: 'hostname' },
      dynamic: {
        sources: [
          { indexPattern: 'metrics-*', attributes: [{ name: 'hostname', field: 'host.name' }] },
        ],
      },
    };
    expect(() => columnsOf(definition)).toThrow(InventoryDefinitionError);
    expect(() => columnsOf(definition)).toThrow(
      'attribute name "hostname" collides with an identity field of definition "k8s.node"'
    );
  });

  it('throws when an attribute is named like a helper column of the identity compiler', () => {
    const definition: EntityDefinitionWithoutId = {
      ...hostLikeFixture,
      dynamic: {
        sources: [
          {
            indexPattern: 'metrics-*',
            attributes: [{ name: 'host_id_present', field: 'host.os.name' }],
          },
        ],
      },
    };
    expect(() => columnsOf(definition)).toThrow(InventoryDefinitionError);
    expect(() => columnsOf(definition)).toThrow(
      'attribute name "host_id_present" is a column the identity compiler generates for definition "inventory_host"'
    );
  });

  it('throws when a dotted attribute name equals an identity field', () => {
    const definition: EntityDefinitionWithoutId = {
      ...k8sNodeFixture,
      identityField: { singleField: 'host.name' },
      dynamic: {
        sources: [
          {
            indexPattern: 'metrics-*',
            attributes: [{ name: 'host.name', field: 'host.hostname' }],
          },
        ],
      },
    };
    expect(() => columnsOf(definition)).toThrow(InventoryDefinitionError);
    expect(() => columnsOf(definition)).toThrow(
      'attribute name "host.name" collides with an identity field of definition "k8s.node"'
    );
  });

  it('lists the attribute and metric columns of a source that has no plan, with no field', () => {
    const definition: EntityDefinitionWithoutId = {
      ...k8sNodeFixture,
      dynamic: {
        sources: [
          { indexPattern: 'metrics-a-*', attributes: [{ name: 'os', field: 'host.os.name' }] },
          {
            indexPattern: 'metrics-b-*',
            attributes: [{ name: 'arch', field: 'host.architecture' }],
            metrics: [{ name: 'cpu', field: 'system.cpu.pct', agg: 'last', unit: 'percent' }],
          },
        ],
      },
    };
    const plans = planSources(definition, [
      { hasTimeSeries: false, hasNonTimeSeries: true },
      { hasTimeSeries: false, hasNonTimeSeries: false },
    ]);

    expect(
      buildColumns(definition, plans, resolveIdentityPlan(definition)).filter(
        ({ kind }) => kind === 'attribute' || kind === 'metric'
      )
    ).toEqual([
      { name: 'os', kind: 'attribute', fieldByPlan: { 0: 'host.os.name' } },
      { name: 'arch', kind: 'attribute', fieldByPlan: {} },
      { name: 'cpu', kind: 'metric', fieldByPlan: {}, agg: 'last', unit: 'percent' },
    ]);
  });

  it('throws on a reserved name in a source that has no plan', () => {
    const definition: EntityDefinitionWithoutId = {
      ...k8sNodeFixture,
      dynamic: {
        sources: [{ indexPattern: 'metrics-*', attributes: [{ name: 'last_seen', field: 'x' }] }],
      },
    };
    expect(() => buildColumns(definition, [], resolveIdentityPlan(definition))).toThrow(
      'attribute name "last_seen" is reserved by the inventory query generator for its own output column'
    );
  });

  it('records the field of an attribute per plan when the plans read different fields', () => {
    const definition: EntityDefinitionWithoutId = {
      ...k8sNodeFixture,
      dynamic: {
        sources: [
          { indexPattern: 'metrics-a-*', attributes: [{ name: 'os', field: 'host.os.name' }] },
          { indexPattern: 'metrics-b-*', attributes: [{ name: 'os', field: 'os.type' }] },
        ],
      },
    };
    expect(columnsOf(definition).filter(({ kind }) => kind === 'attribute')).toEqual([
      { name: 'os', kind: 'attribute', fieldByPlan: { 0: 'host.os.name', 1: 'os.type' } },
    ]);
  });
});

describe('planColumnNames', () => {
  it('lists the columns each plan of k8s.deployment produces', () => {
    const plans = plansOf(k8sDeploymentFixture);
    const columns = buildColumns(
      k8sDeploymentFixture,
      plans,
      resolveIdentityPlan(k8sDeploymentFixture)
    );
    expect(plans.map((plan) => planColumnNames(columns, plan))).toEqual([
      ['entity.id', 'kubernetes.namespace', 'kubernetes.deployment.name', 'cluster', 'last_seen'],
      [
        'entity.id',
        'kubernetes.namespace',
        'kubernetes.deployment.name',
        'cluster',
        'paused',
        'last_seen',
      ],
    ]);
  });

  it('omits rate metrics from KEEP under FROM while keeping them under TS', () => {
    const definition: EntityDefinitionWithoutId = {
      ...k8sNodeFixture,
      dynamic: {
        sources: [
          {
            indexPattern: 'metrics-host.network-*',
            metrics: [
              { name: 'cpu', field: 'system.cpu.pct', agg: 'last' },
              { name: 'network_bytes', field: 'host.network.bytes', agg: 'sum_rate' },
            ],
          },
        ],
      },
    };
    const plans = planSources(definition, probeAllAs(definition, true));
    const columns = buildColumns(definition, plans, resolveIdentityPlan(definition));
    const [tsPlan, fromPlan] = plans;

    expect(planColumnNames(columns, tsPlan)).toEqual([
      'entity.id',
      'kubernetes.node.name',
      'cpu',
      'network_bytes',
      'last_seen',
    ]);
    expect(planColumnNames(columns, fromPlan)).toEqual([
      'entity.id',
      'kubernetes.node.name',
      'cpu',
      'last_seen',
    ]);
  });
});

describe('buildColumns with metrics', () => {
  it('records metric columns with kind, agg, and unit', () => {
    const definition: EntityDefinitionWithoutId = {
      ...k8sNodeFixture,
      dynamic: {
        sources: [
          {
            indexPattern: 'metrics-*',
            metrics: [{ name: 'cpu', field: 'system.cpu.pct', agg: 'last', unit: 'percent' }],
          },
        ],
      },
    };
    expect(columnsOf(definition).filter(({ kind }) => kind === 'metric')).toEqual([
      {
        name: 'cpu',
        kind: 'metric',
        fieldByPlan: { 0: 'system.cpu.pct' },
        agg: 'last',
        unit: 'percent',
      },
    ]);
  });

  it('throws when a metric name collides with an attribute', () => {
    const definition: EntityDefinitionWithoutId = {
      ...k8sNodeFixture,
      dynamic: {
        sources: [
          {
            indexPattern: 'metrics-a-*',
            attributes: [{ name: 'cpu', field: 'host.os.name' }],
            metrics: [{ name: 'cpu', field: 'system.cpu.pct', agg: 'last' }],
          },
        ],
      },
    };
    expect(() => columnsOf(definition)).toThrow(InventoryDefinitionError);
    expect(() => columnsOf(definition)).toThrow(
      'metric name "cpu" collides with an attribute of definition "k8s.node"'
    );
  });

  it('throws when the same metric name has different aggs across plans', () => {
    const definition: EntityDefinitionWithoutId = {
      ...k8sNodeFixture,
      dynamic: {
        sources: [
          {
            indexPattern: 'metrics-a-*',
            metrics: [{ name: 'cpu', field: 'system.cpu.pct', agg: 'last', unit: 'percent' }],
          },
          {
            indexPattern: 'metrics-b-*',
            metrics: [{ name: 'cpu', field: 'host.cpu.pct', agg: 'avg', unit: 'percent' }],
          },
        ],
      },
    };
    expect(() => columnsOf(definition)).toThrow(InventoryDefinitionError);
    expect(() => columnsOf(definition)).toThrow(
      'metric "cpu" must keep the same agg and unit across plans of definition "k8s.node"'
    );
  });

  it('merges the same metric name with the same agg and unit across plans into one column', () => {
    const definition: EntityDefinitionWithoutId = {
      ...k8sNodeFixture,
      dynamic: {
        sources: [
          {
            indexPattern: 'metrics-a-*',
            metrics: [
              {
                name: 'available',
                field: 'kubernetes.deployment.replicas.available',
                agg: 'last',
                unit: 'count',
              },
            ],
          },
          {
            indexPattern: 'metrics-b-*',
            metrics: [
              {
                name: 'available',
                field: 'k8s.deployment.available',
                agg: 'last',
                unit: 'count',
              },
            ],
          },
        ],
      },
    };
    const columns = columnsOf(definition);
    expect(columns.filter((column) => column.name === 'available')).toEqual([
      {
        name: 'available',
        kind: 'metric',
        agg: 'last',
        unit: 'count',
        fieldByPlan: {
          0: 'kubernetes.deployment.replicas.available',
          1: 'k8s.deployment.available',
        },
      },
    ]);
  });
});

describe('fieldOfColumn', () => {
  // Plan 0 reads the first source, which declares `cluster`; plan 1 the second, which declares
  // `cluster` and `paused`.
  const plans = plansOf(k8sDeploymentFixture);
  const columns = columnsOf(k8sDeploymentFixture);

  it("reads an attribute from the field of the plan's source", () => {
    expect(fieldOfColumn(columns, 'cluster', plans[0])).toBe('orchestrator.cluster.name');
    expect(fieldOfColumn(columns, 'paused', plans[1])).toBe('kubernetes.deployment.paused');
  });

  it('has no field for an attribute the plan source does not declare', () => {
    expect(fieldOfColumn(columns, 'paused', plans[0])).toBeUndefined();
  });

  it('reads an identity column from its own field in every plan', () => {
    expect(fieldOfColumn(columns, 'kubernetes.namespace', plans[0])).toBe('kubernetes.namespace');
    expect(fieldOfColumn(columns, 'kubernetes.namespace', plans[1])).toBe('kubernetes.namespace');
  });

  it.each(['entity.id', 'last_seen', 'unknown'])('has no field for the column %s', (name) => {
    expect(fieldOfColumn(columns, name, plans[0])).toBeUndefined();
  });
});
