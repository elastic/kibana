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
 * A Kubernetes daemonset, identified by `<cluster>/<namespace>/<name>` read from the ECS names,
 * falling back to `<namespace>/<name>` for documents of the daemonset that carry no
 * `orchestrator.cluster.name` (the same namespace and name in two unnamed clusters then share one
 * id). The ECS<->OTel alias layer resolves those names on the OpenTelemetry stream, so one ranking
 * serves the Elastic Agent state_daemonset source and the k8sclusterreceiver source, whose filter
 * keeps the daemonset's own metric documents (`k8s.daemonset.desired_scheduled_nodes`) and skips
 * the pod and container documents k8sattributes tags with the owning daemonset's name.
 */
export const k8sDaemonSetDefinition: RegistrableEntityDefinition = {
  type: 'k8s.daemonset',
  name: 'K8s DaemonSet',
  description:
    'A Kubernetes daemonset, identified by cluster/namespace/name, or namespace/name where the cluster name is not reported. Read from the Elastic Agent Kubernetes integration (state_daemonset) and the OpenTelemetry k8sclusterreceiver.',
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
              { field: 'kubernetes.daemonset.name' },
            ],
            [
              { field: 'kubernetes.namespace' },
              { sep: '/' },
              { field: 'kubernetes.daemonset.name' },
            ],
          ],
        },
      ],
    },
    documentsFilter: getPresenceFilter([
      ['orchestrator.cluster.name', 'kubernetes.namespace', 'kubernetes.daemonset.name'],
      ['kubernetes.namespace', 'kubernetes.daemonset.name'],
    ]),
  },
  dynamic: {
    displayLabels: [
      { name: 'orchestrator.cluster.name', label: 'Cluster' },
      { name: 'kubernetes.namespace', label: 'Namespace' },
      { name: 'kubernetes.daemonset.name', label: 'DaemonSet' },
    ],
    sources: [
      {
        indexPattern: 'metrics-kubernetes.state_daemonset-*',
        metrics: [
          {
            name: 'k8s.daemonset.desired_scheduled_nodes',
            field: 'kubernetes.daemonset.replicas.desired',
            agg: 'last',
            unit: 'count',
          },
          {
            name: 'k8s.daemonset.ready_nodes',
            field: 'kubernetes.daemonset.replicas.ready',
            agg: 'last',
            unit: 'count',
          },
        ],
      },
      {
        indexPattern: 'metrics-k8sclusterreceiver.otel-*',
        filter: 'k8s.daemonset.desired_scheduled_nodes IS NOT NULL',
        attributes: [{ name: 'k8s.daemonset.uid', field: 'k8s.daemonset.uid' }],
        metrics: [
          {
            name: 'k8s.daemonset.desired_scheduled_nodes',
            field: 'k8s.daemonset.desired_scheduled_nodes',
            agg: 'last',
            unit: 'count',
          },
          {
            name: 'k8s.daemonset.ready_nodes',
            field: 'k8s.daemonset.ready_nodes',
            agg: 'last',
            unit: 'count',
          },
          {
            name: 'k8s.daemonset.misscheduled_nodes',
            field: 'k8s.daemonset.misscheduled_nodes',
            agg: 'last',
            unit: 'count',
          },
        ],
      },
    ],
    suggestedFilters: ['orchestrator.cluster.name', 'kubernetes.namespace'],
    defaultColumns: [
      'kubernetes.daemonset.name',
      'kubernetes.namespace',
      'orchestrator.cluster.name',
      'k8s.daemonset.ready_nodes',
      'k8s.daemonset.desired_scheduled_nodes',
      'last_seen',
    ],
    category: 'kubernetes',
  },
};
