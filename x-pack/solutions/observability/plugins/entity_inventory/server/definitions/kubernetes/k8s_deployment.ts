/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getPresenceFilter } from '@kbn/entity-store/common';
import type { RegistrableEntityDefinition } from '@kbn/entity-store/server';
import { MANAGED_BY } from '../constants';

export const k8sDeploymentDefinition: RegistrableEntityDefinition = {
  type: 'k8s.deployment',
  name: 'K8s Deployment',
  description:
    'A Kubernetes deployment, identified by namespace/name. Read from the Elastic Agent Kubernetes integration (state_deployment) and the OpenTelemetry k8sclusterreceiver. The same namespace/name in two clusters is one entity; the cluster is shown as a column.',
  managedBy: MANAGED_BY,
  identityField: {
    euidRanking: {
      branches: [
        {
          ranking: [
            [
              { field: 'kubernetes.namespace' },
              { sep: '/' },
              { field: 'kubernetes.deployment.name' },
            ],
          ],
        },
      ],
    },
    documentsFilter: getPresenceFilter([['kubernetes.namespace', 'kubernetes.deployment.name']]),
  },
  dynamic: {
    displayLabels: [
      { name: 'kubernetes.namespace', label: 'Namespace' },
      { name: 'kubernetes.deployment.name', label: 'Deployment' },
      { name: 'k8s.cluster.name', label: 'Cluster' },
      { name: 'k8s.deployment.paused', label: 'Paused' },
      { name: 'k8s.deployment.label.app', label: 'App' },
      { name: 'k8s.deployment.uid', label: 'UID' },
    ],
    sources: [
      {
        indexPattern: 'metrics-kubernetes.state_deployment-*',
        filter: 'metricset.name == "state_deployment"',
        attributes: [
          { name: 'k8s.cluster.name', field: 'orchestrator.cluster.name' },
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
        indexPattern: 'metrics-k8sclusterreceiver.otel-*',
        attributes: [
          { name: 'k8s.cluster.name', field: 'orchestrator.cluster.name' },
          { name: 'k8s.deployment.uid', field: 'k8s.deployment.uid' },
        ],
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
    suggestedFilters: ['k8s.cluster.name', 'kubernetes.namespace'],
    // The first column leads the row and names the deployment. The identity ranks the namespace
    // first, so the identity order would name a deployment by its namespace. Last seen stands in
    // for restarts and up time until metric columns exist.
    defaultColumns: [
      'kubernetes.deployment.name',
      'kubernetes.namespace',
      'k8s.cluster.name',
      'k8s.deployment.available',
      'last_seen',
    ],
    category: 'kubernetes',
  },
};
