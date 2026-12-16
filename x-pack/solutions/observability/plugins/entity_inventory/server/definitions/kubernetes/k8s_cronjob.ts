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
 * A Kubernetes cronjob, identified by `<cluster>/<namespace>/<name>` read from the ECS names,
 * falling back to `<namespace>/<name>` where no document carries the cluster name. The ECS<->OTel
 * alias layer resolves those names on the OpenTelemetry stream, so the compositions serve both
 * sources.
 */
export const k8sCronJobDefinition: RegistrableEntityDefinition = {
  type: 'k8s.cronjob',
  name: 'K8s CronJob',
  description:
    'A Kubernetes cronjob, identified by cluster/namespace/name, or by namespace/name where the cluster name is not reported. Read from the Elastic Agent Kubernetes integration (state_cronjob) and the OpenTelemetry k8sclusterreceiver.',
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
              { field: 'kubernetes.cronjob.name' },
            ],
            [{ field: 'kubernetes.namespace' }, { sep: '/' }, { field: 'kubernetes.cronjob.name' }],
          ],
        },
      ],
    },
    documentsFilter: getPresenceFilter([
      ['orchestrator.cluster.name', 'kubernetes.namespace', 'kubernetes.cronjob.name'],
      ['kubernetes.namespace', 'kubernetes.cronjob.name'],
    ]),
  },
  dynamic: {
    displayLabels: [
      { name: 'orchestrator.cluster.name', label: 'Cluster' },
      { name: 'kubernetes.namespace', label: 'Namespace' },
      { name: 'kubernetes.cronjob.name', label: 'CronJob' },
      { name: 'k8s.cronjob.suspended', label: 'Suspended' },
    ],
    sources: [
      {
        indexPattern: 'metrics-kubernetes.state_cronjob-*',
        attributes: [
          { name: 'k8s.cronjob.suspended', field: 'kubernetes.cronjob.is_suspended' },
          { name: 'k8s.cronjob.last_schedule.sec', field: 'kubernetes.cronjob.last_schedule.sec' },
        ],
        metrics: [
          {
            name: 'k8s.cronjob.active_jobs',
            field: 'kubernetes.cronjob.active.count',
            agg: 'last',
            unit: 'count',
          },
        ],
      },
      {
        // Pod documents on this stream can also carry the cronjob name, when k8sattributes matches
        // pods by uid or IP; only cronjob documents carry the cronjob metric.
        indexPattern: 'metrics-k8sclusterreceiver.otel-*',
        filter: 'k8s.cronjob.active_jobs IS NOT NULL',
        attributes: [{ name: 'k8s.cronjob.uid', field: 'k8s.cronjob.uid' }],
        metrics: [
          {
            name: 'k8s.cronjob.active_jobs',
            field: 'k8s.cronjob.active_jobs',
            agg: 'last',
            unit: 'count',
          },
        ],
      },
    ],
    suggestedFilters: ['orchestrator.cluster.name', 'kubernetes.namespace'],
    defaultColumns: [
      'kubernetes.cronjob.name',
      'kubernetes.namespace',
      'orchestrator.cluster.name',
      'k8s.cronjob.suspended',
      'k8s.cronjob.active_jobs',
      'last_seen',
    ],
    category: 'kubernetes',
  },
};
