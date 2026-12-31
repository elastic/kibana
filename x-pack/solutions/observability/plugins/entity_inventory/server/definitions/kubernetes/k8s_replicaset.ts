/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPresenceFilter } from '@kbn/entity-store/common';
import type { RegistrableEntityDefinition } from '@kbn/entity-store/server';
import { MANAGED_BY } from '../constants';

/**
 * A Kubernetes replicaset, identified by `<cluster>/<namespace>/<name>` read from the ECS names,
 * falling back to `<namespace>/<name>` for documents that carry no cluster name. The ECS<->OTel
 * alias layer resolves those names on the OpenTelemetry stream, so one ranking serves both
 * sources. The fallback keeps replicasets from unnamed clusters listed rather than dropped; the
 * same namespace and name in two such clusters land on one id. Old revisions scaled to zero are
 * listed too, told apart by their desired and available replica counts.
 */
export const k8sReplicaSetDefinition: RegistrableEntityDefinition = {
  type: 'k8s.replicaset',
  name: 'K8s ReplicaSet',
  description:
    'A Kubernetes replicaset, identified by cluster/namespace/name, or namespace/name where the cluster name is not reported. Read from the Elastic Agent Kubernetes integration (state_replicaset) and the OpenTelemetry k8sclusterreceiver. Includes old revisions scaled to zero replicas.',
  managedBy: MANAGED_BY,
  identityField: {
    euidRanking: {
      branches: [
        {
          ranking: [
            [
              { field: 'orchestrator.cluster.name' },
              { sep: '/' },
              { field: 'kubernetes.namespace' },
              { sep: '/' },
              { field: 'kubernetes.replicaset.name' },
            ],
            [
              { field: 'kubernetes.namespace' },
              { sep: '/' },
              { field: 'kubernetes.replicaset.name' },
            ],
          ],
        },
      ],
    },
    documentsFilter: getPresenceFilter([
      ['orchestrator.cluster.name', 'kubernetes.namespace', 'kubernetes.replicaset.name'],
      ['kubernetes.namespace', 'kubernetes.replicaset.name'],
    ]),
  },
  dynamic: {
    displayLabels: [
      { name: 'orchestrator.cluster.name', label: 'Cluster' },
      { name: 'kubernetes.namespace', label: 'Namespace' },
      { name: 'kubernetes.replicaset.name', label: 'ReplicaSet' },
      { name: 'k8s.deployment.name', label: 'Deployment' },
    ],
    sources: [
      {
        indexPattern: 'metrics-kubernetes.state_replicaset-*',
        attributes: [{ name: 'k8s.deployment.name', field: 'kubernetes.deployment.name' }],
        metrics: [
          {
            name: 'k8s.replicaset.desired',
            field: 'kubernetes.replicaset.replicas.desired',
            agg: 'last',
            unit: 'count',
          },
          {
            name: 'k8s.replicaset.available',
            field: 'kubernetes.replicaset.replicas.available',
            agg: 'last',
            unit: 'count',
          },
        ],
      },
      {
        // Pod documents on this stream can also carry the replicaset name, when k8sattributes
        // matches pods by uid or IP; the replicaset metric narrows the source to the receiver's
        // replicaset documents. The deployment name is read from the ECS source only, replicaset
        // documents on this stream never carry it.
        indexPattern: 'metrics-k8sclusterreceiver.otel-*',
        filter: 'k8s.replicaset.desired IS NOT NULL',
        attributes: [{ name: 'k8s.replicaset.uid', field: 'k8s.replicaset.uid' }],
        metrics: [
          {
            name: 'k8s.replicaset.desired',
            field: 'k8s.replicaset.desired',
            agg: 'last',
            unit: 'count',
          },
          {
            name: 'k8s.replicaset.available',
            field: 'k8s.replicaset.available',
            agg: 'last',
            unit: 'count',
          },
        ],
      },
    ],
    suggestedFilters: ['orchestrator.cluster.name', 'kubernetes.namespace'],
    defaultColumns: [
      'kubernetes.replicaset.name',
      'kubernetes.namespace',
      'orchestrator.cluster.name',
      'k8s.replicaset.available',
      'k8s.replicaset.desired',
      'last_seen',
    ],
    category: 'kubernetes',
  },
};
