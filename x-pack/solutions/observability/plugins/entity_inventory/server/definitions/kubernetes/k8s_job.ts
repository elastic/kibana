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
 * A Kubernetes job, identified by `<cluster>/<namespace>/<name>` read from the ECS names, falling
 * back to `<namespace>/<name>` where a document carries no cluster name (the Elastic Agent
 * integration's last state_job document of a deleted job has none). The ECS<->OTel alias layer
 * resolves those names on the OpenTelemetry stream, so the compositions serve both sources. A
 * completed or failed job keeps reporting state metrics until it is deleted, so it is listed while
 * it exists and for one window after.
 */
export const k8sJobDefinition: RegistrableEntityDefinition = {
  type: 'k8s.job',
  name: 'K8s Job',
  description:
    'A Kubernetes job, identified by cluster/namespace/name, or by namespace/name where the cluster name is not reported. Read from the Elastic Agent Kubernetes integration (state_job) and the OpenTelemetry k8sclusterreceiver; completed and failed jobs are listed until they are deleted.',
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
              { field: 'kubernetes.job.name' },
            ],
            [{ field: 'kubernetes.namespace' }, { sep: '/' }, { field: 'kubernetes.job.name' }],
          ],
        },
      ],
    },
    documentsFilter: getPresenceFilter([
      ['orchestrator.cluster.name', 'kubernetes.namespace', 'kubernetes.job.name'],
      ['kubernetes.namespace', 'kubernetes.job.name'],
    ]),
  },
  dynamic: {
    displayLabels: [
      { name: 'orchestrator.cluster.name', label: 'Cluster' },
      { name: 'kubernetes.namespace', label: 'Namespace' },
      { name: 'kubernetes.job.name', label: 'Job' },
      { name: 'k8s.cronjob.name', label: 'CronJob' },
      { name: 'k8s.job.condition.complete', label: 'Complete' },
      { name: 'k8s.job.condition.failed', label: 'Failed' },
    ],
    sources: [
      {
        indexPattern: 'metrics-kubernetes.state_job-*',
        attributes: [
          { name: 'k8s.job.condition.complete', field: 'kubernetes.job.status.complete' },
          { name: 'k8s.job.condition.failed', field: 'kubernetes.job.status.failed' },
          { name: 'k8s.cronjob.name', field: 'kubernetes.cronjob.name' },
        ],
        metrics: [
          {
            name: 'k8s.job.active_pods',
            field: 'kubernetes.job.pods.active',
            agg: 'last',
            unit: 'count',
          },
          {
            name: 'k8s.job.successful_pods',
            field: 'kubernetes.job.pods.succeeded',
            agg: 'last',
            unit: 'count',
          },
          {
            name: 'k8s.job.failed_pods',
            field: 'kubernetes.job.pods.failed',
            agg: 'last',
            unit: 'count',
          },
          {
            name: 'k8s.job.desired_successful_pods',
            field: 'kubernetes.job.completions.desired',
            agg: 'last',
            unit: 'count',
          },
          {
            name: 'k8s.job.max_parallel_pods',
            field: 'kubernetes.job.parallelism.desired',
            agg: 'last',
            unit: 'count',
          },
        ],
      },
      {
        // Pod documents on this stream can also carry the job name, when k8sattributes matches pods
        // by uid or IP; only job documents carry job metrics. Job documents never carry the
        // cronjob name, so that attribute is read from the ECS source only.
        indexPattern: 'metrics-k8sclusterreceiver.otel-*',
        filter: 'k8s.job.active_pods IS NOT NULL',
        attributes: [{ name: 'k8s.job.uid', field: 'k8s.job.uid' }],
        metrics: [
          { name: 'k8s.job.active_pods', field: 'k8s.job.active_pods', agg: 'last', unit: 'count' },
          {
            name: 'k8s.job.successful_pods',
            field: 'k8s.job.successful_pods',
            agg: 'last',
            unit: 'count',
          },
          { name: 'k8s.job.failed_pods', field: 'k8s.job.failed_pods', agg: 'last', unit: 'count' },
          {
            name: 'k8s.job.desired_successful_pods',
            field: 'k8s.job.desired_successful_pods',
            agg: 'last',
            unit: 'count',
          },
          {
            name: 'k8s.job.max_parallel_pods',
            field: 'k8s.job.max_parallel_pods',
            agg: 'last',
            unit: 'count',
          },
        ],
      },
    ],
    suggestedFilters: ['orchestrator.cluster.name', 'kubernetes.namespace'],
    defaultColumns: [
      'kubernetes.job.name',
      'kubernetes.namespace',
      'orchestrator.cluster.name',
      'k8s.job.active_pods',
      'k8s.job.successful_pods',
      'k8s.job.failed_pods',
      'last_seen',
    ],
    category: 'kubernetes',
  },
};
