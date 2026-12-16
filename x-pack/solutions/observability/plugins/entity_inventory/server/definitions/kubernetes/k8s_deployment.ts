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
 * A Kubernetes deployment, identified by `<cluster>/<namespace>/<name>` read from the ECS names,
 * falling back to `<namespace>/<name>` where no document carries the cluster name. The ECS<->OTel
 * alias layer resolves those names on the OpenTelemetry stream, so the compositions serve both
 * sources.
 */
export const k8sDeploymentDefinition: RegistrableEntityDefinition = {
  type: 'k8s.deployment',
  name: 'K8s Deployment',
  description:
    'A Kubernetes deployment, identified by cluster/namespace/name, or by namespace/name where the cluster name is not reported. Read from the Elastic Agent Kubernetes integration (state_deployment) and the OpenTelemetry k8sclusterreceiver.',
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
              { field: 'kubernetes.deployment.name' },
            ],
            [
              { field: 'kubernetes.namespace' },
              { sep: '/' },
              { field: 'kubernetes.deployment.name' },
            ],
          ],
        },
      ],
    },
    documentsFilter: getPresenceFilter([
      ['orchestrator.cluster.name', 'kubernetes.namespace', 'kubernetes.deployment.name'],
      ['kubernetes.namespace', 'kubernetes.deployment.name'],
    ]),
  },
  dynamic: {
    displayLabels: [
      { name: 'orchestrator.cluster.name', label: 'Cluster' },
      { name: 'kubernetes.namespace', label: 'Namespace' },
      { name: 'kubernetes.deployment.name', label: 'Deployment' },
      { name: 'k8s.deployment.paused', label: 'Paused' },
      { name: 'k8s.deployment.label.app', label: 'App' },
      { name: 'k8s.deployment.uid', label: 'UID' },
    ],
    sources: [
      {
        indexPattern: 'metrics-kubernetes.state_deployment-*',
        filter: 'metricset.name == "state_deployment"',
        attributes: [
          { name: 'k8s.deployment.paused', field: 'kubernetes.deployment.paused' },
          { name: 'k8s.deployment.label.app', field: 'kubernetes.labels.app' },
        ],
        metrics: [
          {
            name: 'k8s.deployment.available',
            field: 'kubernetes.deployment.replicas.available',
            agg: 'last',
            unit: 'count',
          },
          {
            name: 'k8s.deployment.desired',
            field: 'kubernetes.deployment.replicas.desired',
            agg: 'last',
            unit: 'count',
          },
        ],
      },
      {
        // Unfiltered: pod and container documents on this stream carry the owning deployment's
        // name when k8sattributes matches pods by uid or IP, and the restarts metric is read from
        // them. Restarts is per container, so `max` is the highest single container's count, not
        // the deployment's total.
        indexPattern: 'metrics-k8sclusterreceiver.otel-*',
        attributes: [{ name: 'k8s.deployment.uid', field: 'k8s.deployment.uid' }],
        metrics: [
          {
            name: 'k8s.deployment.available',
            field: 'k8s.deployment.available',
            agg: 'last',
            unit: 'count',
          },
          {
            name: 'k8s.deployment.desired',
            field: 'k8s.deployment.desired',
            agg: 'last',
            unit: 'count',
          },
          {
            name: 'k8s.container.restarts',
            field: 'k8s.container.restarts',
            agg: 'max',
            unit: 'count',
          },
        ],
      },
    ],
    suggestedFilters: ['orchestrator.cluster.name', 'kubernetes.namespace'],
    // The first column leads the row and names the deployment. The identity ranks the cluster and
    // namespace first, so the identity order would name a deployment by its cluster.
    defaultColumns: [
      'kubernetes.deployment.name',
      'kubernetes.namespace',
      'orchestrator.cluster.name',
      'k8s.deployment.available',
      'last_seen',
    ],
    category: 'kubernetes',
  },
};
