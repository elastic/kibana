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
 * A Kubernetes Service object, identified by `<cluster>/<namespace>/<name>` read from the ECS
 * names, falling back to `<namespace>/<name>` for documents that carry no cluster name. Only the
 * Elastic Agent Kubernetes integration (state_service) is read for Services: the OpenTelemetry
 * k8sclusterreceiver reports none at its default settings (its Service metrics are opt-in) and
 * the kubeletstatsreceiver has none. Not the
 * entity store's built-in `service` type, which is an APM service.
 */
export const k8sServiceDefinition: RegistrableEntityDefinition = {
  type: 'k8s.service',
  name: 'K8s Service',
  description:
    'A Kubernetes Service object (not an APM service), identified by cluster/namespace/name, or by namespace/name where the cluster name is not reported. Read from the Elastic Agent Kubernetes integration (state_service); the OpenTelemetry collector does not report Services.',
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
              { field: 'kubernetes.service.name' },
            ],
            [{ field: 'kubernetes.namespace' }, { sep: '/' }, { field: 'kubernetes.service.name' }],
          ],
        },
      ],
    },
    documentsFilter: getPresenceFilter([
      ['orchestrator.cluster.name', 'kubernetes.namespace', 'kubernetes.service.name'],
      ['kubernetes.namespace', 'kubernetes.service.name'],
    ]),
  },
  dynamic: {
    displayLabels: [
      { name: 'orchestrator.cluster.name', label: 'Cluster' },
      { name: 'kubernetes.namespace', label: 'Namespace' },
      { name: 'kubernetes.service.name', label: 'Service' },
      { name: 'k8s.service.type', label: 'Type' },
      { name: 'k8s.service.cluster_ip', label: 'Cluster IP' },
    ],
    sources: [
      {
        indexPattern: 'metrics-kubernetes.state_service-*',
        attributes: [
          { name: 'k8s.service.type', field: 'kubernetes.service.type' },
          { name: 'k8s.service.cluster_ip', field: 'kubernetes.service.cluster_ip' },
          { name: 'k8s.service.created', field: 'kubernetes.service.created' },
        ],
      },
    ],
    suggestedFilters: ['orchestrator.cluster.name', 'kubernetes.namespace', 'k8s.service.type'],
    defaultColumns: [
      'kubernetes.service.name',
      'kubernetes.namespace',
      'orchestrator.cluster.name',
      'k8s.service.type',
      'k8s.service.cluster_ip',
      'last_seen',
    ],
    category: 'kubernetes',
  },
};
