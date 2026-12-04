/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Parser } from '@elastic/esql';
import type { EntityDefinitionWithoutId } from '@kbn/entity-store/common';
import {
  entityIdFixture,
  hostLikeFixture,
  k8sDeploymentFixture,
} from '../__fixtures__/definitions';
import { probeAllAs } from '../__fixtures__/source_probes';
import { buildColumns } from './columns';
import { buildDetailsQuery, generateDetailsQueries } from './details_query';
import { resolveIdentityPlan } from './identity';
import type { EntityIdentity } from './details_entity_identity_filter';
import { generateListQueries } from './list_query';
import { planSources } from './source_plans';
import type { TimeWindow } from './types';
import { hasComputableMetrics } from './utils';

const window: TimeWindow = { from: '2026-12-03T08:00:00.000Z', to: '2026-12-03T10:00:00.000Z' };
const BUCKETS = 100;

const planDefinition = (definition: EntityDefinitionWithoutId, hasTimeSeries: boolean) =>
  planSources(definition, probeAllAs(definition, hasTimeSeries));

const deploymentWithMetrics: EntityDefinitionWithoutId = {
  ...k8sDeploymentFixture,
  dynamic: {
    sources: [
      {
        indexPattern: 'metrics-k8sclusterreceiver.otel-*',
        attributes: [{ name: 'cluster', field: 'k8s.cluster.name' }],
        metrics: [
          { name: 'available', field: 'k8s.deployment.available', agg: 'last' },
          { name: 'network', field: 'k8s.deployment.network.io', agg: 'sum_rate', scale: 8 },
          {
            name: 'cpu_pct',
            field: 'k8s.deployment.cpu.utilization',
            agg: 'avg',
            scale: 100,
            offset: -1,
          },
          {
            name: 'restarts',
            field: 'k8s.container.restarts',
            agg: 'max',
            filter: 'k8s.container.name IS NOT NULL',
          },
        ],
      },
      {
        // No metrics: no details query for its plans.
        indexPattern: 'metrics-kubeletstatsreceiver.otel-default',
        attributes: [{ name: 'cluster', field: 'orchestrator.cluster.name' }],
      },
    ],
  },
};

const deploymentEntities: EntityIdentity[] = [
  { 'kubernetes.namespace': 'default', 'kubernetes.deployment.name': 'checkout' },
  { 'kubernetes.namespace': 'shop', 'kubernetes.deployment.name': 'cart' },
];

const hostWithMetrics: EntityDefinitionWithoutId = {
  ...hostLikeFixture,
  dynamic: {
    sources: [
      {
        indexPattern: 'metrics-system.*',
        attributes: [{ name: 'os', field: 'host.os.name' }],
        metrics: [{ name: 'cpu', field: 'system.cpu.total.norm.pct', agg: 'avg' }],
      },
    ],
  },
};

const hostEntities: EntityIdentity[] = [
  { 'host.id': 'abc-123', 'host.name': 'web-1' },
  { 'host.id': null, 'host.name': 'web-2' },
];

const lineStartingWith = (esql: string, prefix: string): string | undefined =>
  esql.split('\n').find((line) => line.startsWith(prefix));

describe('generateDetailsQueries', () => {
  describe('composed identity, time-series and other indices', () => {
    const plans = planDefinition(deploymentWithMetrics, true);
    const queries = generateDetailsQueries(
      deploymentWithMetrics,
      plans,
      window,
      deploymentEntities,
      BUCKETS
    );

    it('builds one query per plan with a computable metric, in plan order', () => {
      expect(plans.map(({ engine, metrics }) => [engine, metrics.map(({ name }) => name)])).toEqual(
        [
          ['TS', ['available', 'network', 'cpu_pct']],
          ['FROM', ['available', 'network', 'cpu_pct']],
          ['TS', ['restarts']],
          ['FROM', ['restarts']],
          ['TS', []],
          ['FROM', []],
        ]
      );
      expect(plans.map(hasComputableMetrics)).toEqual([true, true, true, true, false, false]);
      expect(queries).toHaveLength(4);
      expect(queries.map(({ esql }) => esql.split('\n')[1])).toEqual([
        'TS metrics-k8sclusterreceiver.otel-*',
        'FROM metrics-k8sclusterreceiver.otel-* METADATA _index_mode',
        'TS metrics-k8sclusterreceiver.otel-*',
        'FROM metrics-k8sclusterreceiver.otel-* METADATA _index_mode',
      ]);
    });

    it.each([
      [0, 'TS'],
      [1, 'FROM, rate dropped'],
      [2, 'TS, metric filter'],
      [3, 'FROM, metric filter'],
    ] as const)('builds query %i (%s)', (queryIndex, _description) => {
      const query = queries[queryIndex];

      expect(query).toMatchSnapshot();
      expect(Parser.parse(query.esql).errors).toEqual([]);
    });

    it('sends the window then the identity values as named parameters', () => {
      queries.forEach(({ params }) => {
        expect(params).toEqual([
          { from: window.from },
          { to: window.to },
          { id_0_0: 'default' },
          { id_0_1: 'checkout' },
          { id_1_0: 'shop' },
          { id_1_1: 'cart' },
        ]);
      });
    });

    it('drops the rate from STATS, EVAL and KEEP under FROM', () => {
      const [ts, from] = queries.map(({ esql }) => esql);

      expect(ts).toContain('`network` = SUM(RATE(`k8s.deployment.network.io`))');
      expect(lineStartingWith(ts, '| KEEP ')).toContain('`network`');
      expect(lineStartingWith(ts, '| EVAL ')).toContain('`network` = `network` * 8');
      expect(from).not.toContain('RATE(');
      expect(lineStartingWith(from, '| KEEP ')).not.toContain('`network`');
      expect(lineStartingWith(from, '| EVAL ')).not.toContain('`network`');
    });

    it('carries no attribute and no last_seen', () => {
      queries.forEach(({ esql }) => {
        expect(esql).not.toContain('`cluster`');
        expect(esql).not.toContain('last_seen');
      });
    });
  });

  it('matches the list query up to the details changes for the same plan', () => {
    const plans = planDefinition(deploymentWithMetrics, true);
    const [details] = generateDetailsQueries(
      deploymentWithMetrics,
      plans,
      window,
      deploymentEntities,
      BUCKETS
    );
    const [list] = generateListQueries(deploymentWithMetrics, plans, window, 10000);
    const whereBlock = (esql: string): string =>
      esql.slice(esql.indexOf('| WHERE '), esql.indexOf('\n| STATS '));

    expect(whereBlock(details.esql).startsWith(`${whereBlock(list.esql)}\n    AND ((`)).toBe(true);
  });

  it('builds the ranked identity with a null field as IS NULL, with no parameter for it', () => {
    const queries = generateDetailsQueries(
      hostWithMetrics,
      planDefinition(hostWithMetrics, true),
      window,
      hostEntities,
      BUCKETS
    );

    expect(queries).toHaveLength(2);
    queries.forEach((query) => {
      expect(query).toMatchSnapshot();
      expect(query.params).toEqual([
        { from: window.from },
        { to: window.to },
        { id_0_0: 'abc-123' },
        { id_0_1: 'web-1' },
        { id_1_1: 'web-2' },
      ]);
      expect(Parser.parse(query.esql).errors).toEqual([]);
    });
  });

  it('keeps the raw column of an identity on entity.id', () => {
    const definition: EntityDefinitionWithoutId = {
      ...entityIdFixture,
      dynamic: {
        sources: [
          {
            indexPattern: 'metrics-kubeletstatsreceiver.otel-default',
            metrics: [{ name: 'cpu', field: 'k8s.node.cpu.usage', agg: 'avg' }],
          },
        ],
      },
    };
    const [query] = generateDetailsQueries(
      definition,
      planDefinition(definition, false),
      window,
      [{ 'entity.id': 'node-1' }],
      BUCKETS
    );

    expect(query).toMatchSnapshot();
    expect(Parser.parse(query.esql).errors).toEqual([]);
  });

  it('returns no query when no plan has a computable metric', () => {
    const rateOnly: EntityDefinitionWithoutId = {
      ...hostLikeFixture,
      dynamic: {
        sources: [
          {
            indexPattern: 'metrics-system.*',
            metrics: [{ name: 'net', field: 'system.network.in.bytes', agg: 'sum_rate' }],
          },
        ],
      },
    };

    expect(
      generateDetailsQueries(
        rateOnly,
        planDefinition(rateOnly, false),
        window,
        hostEntities,
        BUCKETS
      )
    ).toEqual([]);
    expect(
      generateDetailsQueries(
        k8sDeploymentFixture,
        planDefinition(k8sDeploymentFixture, true),
        window,
        deploymentEntities,
        BUCKETS
      )
    ).toEqual([]);
  });

  it.each([0, -1, 1.5, Number.NaN])('rejects a bucket count of %p', (bucketCount) => {
    expect(() =>
      generateDetailsQueries(
        hostWithMetrics,
        planDefinition(hostWithMetrics, false),
        window,
        hostEntities,
        bucketCount
      )
    ).toThrow('details query bucket count must be a positive integer');
  });
});

describe('buildDetailsQuery', () => {
  it('throws for a plan with no metric its engine can compute', () => {
    const plans = planDefinition(k8sDeploymentFixture, false);
    const identity = resolveIdentityPlan(k8sDeploymentFixture);

    expect(() =>
      buildDetailsQuery({
        plan: plans[0],
        identity,
        columns: buildColumns(k8sDeploymentFixture, plans, identity),
        window,
        entities: deploymentEntities,
        bucketCount: BUCKETS,
      })
    ).toThrow('plan 0 has no metric its FROM engine can compute');
  });
});
