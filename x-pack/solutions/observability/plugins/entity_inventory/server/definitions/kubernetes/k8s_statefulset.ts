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
 * A Kubernetes statefulset, identified by `<cluster>/<namespace>/<name>` read from the ECS names,
 * falling back to `<namespace>/<name>` for documents of the statefulset that carry no
 * `orchestrator.cluster.name` (the same namespace and name in two unnamed clusters then share one
 * id). The ECS<->OTel alias layer resolves those names on the OpenTelemetry stream, so one ranking
 * serves the Elastic Agent state_statefulset source and the k8sclusterreceiver source, whose filter
 * keeps the statefulset's own metric documents (`k8s.statefulset.desired_pods`) and skips the pod
 * and container documents k8sattributes tags with the owning statefulset's name.
 */
export const k8sStatefulSetDefinition: RegistrableEntityDefinition = {
  type: 'k8s.statefulset',
  name: 'K8s StatefulSet',
  description:
    'A Kubernetes statefulset, identified by cluster/namespace/name, or namespace/name where the cluster name is not reported. Read from the Elastic Agent Kubernetes integration (state_statefulset) and the OpenTelemetry k8sclusterreceiver.',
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
              { field: 'kubernetes.statefulset.name' },
            ],
            [
              { field: 'kubernetes.namespace' },
              { sep: '/' },
              { field: 'kubernetes.statefulset.name' },
            ],
          ],
        },
      ],
    },
    documentsFilter: getPresenceFilter([
      ['orchestrator.cluster.name', 'kubernetes.namespace', 'kubernetes.statefulset.name'],
      ['kubernetes.namespace', 'kubernetes.statefulset.name'],
    ]),
  },
  dynamic: {
    displayLabels: [
      { name: 'orchestrator.cluster.name', label: 'Cluster' },
      { name: 'kubernetes.namespace', label: 'Namespace' },
      { name: 'kubernetes.statefulset.name', label: 'StatefulSet' },
    ],
    sources: [
      {
        indexPattern: 'metrics-kubernetes.state_statefulset-*',
        metrics: [
          {
            name: 'k8s.statefulset.desired_pods',
            field: 'kubernetes.statefulset.replicas.desired',
            agg: 'last',
            unit: 'count',
          },
          {
            name: 'k8s.statefulset.ready_pods',
            field: 'kubernetes.statefulset.replicas.ready',
            agg: 'last',
            unit: 'count',
          },
        ],
      },
      {
        indexPattern: 'metrics-k8sclusterreceiver.otel-*',
        filter: 'k8s.statefulset.desired_pods IS NOT NULL',
        attributes: [{ name: 'k8s.statefulset.uid', field: 'k8s.statefulset.uid' }],
        metrics: [
          {
            name: 'k8s.statefulset.desired_pods',
            field: 'k8s.statefulset.desired_pods',
            agg: 'last',
            unit: 'count',
          },
          {
            name: 'k8s.statefulset.ready_pods',
            field: 'k8s.statefulset.ready_pods',
            agg: 'last',
            unit: 'count',
          },
        ],
      },
    ],
    suggestedFilters: ['orchestrator.cluster.name', 'kubernetes.namespace'],
    defaultColumns: [
      'kubernetes.statefulset.name',
      'kubernetes.namespace',
      'orchestrator.cluster.name',
      'k8s.statefulset.ready_pods',
      'k8s.statefulset.desired_pods',
      'last_seen',
    ],
    category: 'kubernetes',
  },
};
