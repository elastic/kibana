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
 * A Kubernetes namespace, identified by `<cluster>/<name>` read from the ECS names, falling back to
 * `<name>` where no document carries the cluster name. The ECS<->OTel alias layer resolves those
 * names on the OpenTelemetry stream, so the compositions serve both sources. Nearly every
 * Kubernetes document carries a namespace, so the OpenTelemetry source is filtered to the
 * namespace resource's own phase metric.
 */
export const k8sNamespaceDefinition: RegistrableEntityDefinition = {
  type: 'k8s.namespace',
  name: 'K8s Namespace',
  description:
    'A Kubernetes namespace, identified by cluster/name, or by name where the cluster name is not reported. Read from the Elastic Agent Kubernetes integration (state_namespace) and the OpenTelemetry k8sclusterreceiver.',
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
            ],
            [{ field: 'kubernetes.namespace' }],
          ],
        },
      ],
    },
    documentsFilter: getPresenceFilter([
      ['orchestrator.cluster.name', 'kubernetes.namespace'],
      ['kubernetes.namespace'],
    ]),
  },
  dynamic: {
    displayLabels: [
      { name: 'kubernetes.namespace', label: 'Namespace' },
      { name: 'orchestrator.cluster.name', label: 'Cluster' },
      { name: 'k8s.namespace.phase', label: 'Phase' },
    ],
    sources: [
      {
        indexPattern: 'metrics-kubernetes.state_namespace-*',
        attributes: [
          {
            name: 'k8s.namespace.phase',
            field: 'kubernetes.state_namespace.status.active',
            valueLabels: { true: 'active', false: 'terminating' },
          },
        ],
      },
      {
        indexPattern: 'metrics-k8sclusterreceiver.otel-*',
        filter: 'k8s.namespace.phase IS NOT NULL',
        attributes: [
          {
            name: 'k8s.namespace.phase',
            field: 'k8s.namespace.phase',
            valueLabels: { '1': 'active', '0': 'terminating' },
          },
          { name: 'k8s.namespace.uid', field: 'k8s.namespace.uid' },
        ],
      },
    ],
    // The namespace name is the entity itself, so it is a column and not a filter. Both sources
    // read the phase.
    suggestedFilters: ['orchestrator.cluster.name'],
    defaultColumns: [
      'kubernetes.namespace',
      'orchestrator.cluster.name',
      'k8s.namespace.phase',
      'last_seen',
    ],
    category: 'kubernetes',
  },
};
