/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { k8sReplicaSetDefinition } from '../../definitions/kubernetes/k8s_replicaset';
import { buildColumns } from './columns';
import { buildEntityEventsQuery } from './entity_events_query';
import { resolveIdentityPlan } from './identity';
import { planSources } from './source_plans';

const WINDOW = { from: '2026-11-01T09:00:00.000Z', to: '2026-11-01T11:00:00.000Z' };

const build = (definition = k8sReplicaSetDefinition) => {
  const identity = resolveIdentityPlan(definition);
  const plans = planSources(
    definition,
    definition.dynamic!.sources.map(() => ({ hasTimeSeries: false }))
  );
  const columns = buildColumns(definition, plans, identity);
  return buildEntityEventsQuery(definition, { identity, columns, window: WINDOW, limit: 10 });
};

describe('buildEntityEventsQuery', () => {
  it('reads the live entities of the type into the columns of the definition', () => {
    const query = build();

    expect(query?.params).toEqual([
      { from: WINDOW.from },
      { to: WINDOW.to },
      { type: 'k8s.replicaset' },
    ]);
    expect(query?.esql).toContain('| WHERE `event:name` != "entity.delete" AND ');
    expect(query?.esql).toContain(
      '`event:kubernetes.namespace` = COALESCE(FIELD_EXTRACT(entity.description, "k8s.namespace.name")'
    );
    // ReplicaSet events carry no k8s.replicaset.name, only the workload name.
    expect(query?.esql).toContain(
      'CASE(TO_LOWER(FIELD_EXTRACT(entity.description, "k8s.workload.kind")) == "replicaset"'
    );
  });

  it('reads nothing for a definition outside the Kubernetes category', () => {
    const { dynamic } = k8sReplicaSetDefinition;

    expect(
      build({
        ...k8sReplicaSetDefinition,
        dynamic: { ...dynamic!, category: 'hosts' },
      })
    ).toBeUndefined();
  });
});
