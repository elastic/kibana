/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RegistrableEntityDefinition } from '@kbn/entity-store/server';
import { MANAGED_BY } from '../constants';

/**
 * A Kubernetes pod, identified by `kubernetes.pod.uid` alone. The uid is globally unique, so the
 * cluster is not part of the identity and there is no fallback composition: the cluster is a
 * column. The ECS<->OTel alias layer resolves the uid on the OpenTelemetry stream, so one id spans
 * both pipelines. Pods are read from state metrics only (Elastic Agent state_pod and the
 * k8sclusterreceiver), which report every pod whatever its phase; the usage streams
 * (kubernetes.pod, kubeletstatsreceiver) report only running pods and add none.
 */
export const k8sPodDefinition: RegistrableEntityDefinition = {
  type: 'k8s.pod',
  name: 'K8s Pod',
  description:
    'A Kubernetes pod, identified by its uid. Read from the Elastic Agent Kubernetes integration (state_pod) and the OpenTelemetry k8sclusterreceiver, so pods in every phase are listed.',
  managedBy: MANAGED_BY,
  identityField: { singleField: 'kubernetes.pod.uid' },
  dynamic: {
    displayLabels: [
      { name: 'k8s.pod.name', label: 'Pod' },
      { name: 'k8s.pod.phase', label: 'Phase' },
      { name: 'orchestrator.cluster.name', label: 'Cluster' },
      { name: 'kubernetes.namespace', label: 'Namespace' },
      { name: 'kubernetes.node.name', label: 'Node' },
      { name: 'k8s.pod.ip', label: 'IP' },
      { name: 'k8s.replicaset.name', label: 'ReplicaSet' },
      { name: 'k8s.statefulset.name', label: 'StatefulSet' },
      { name: 'k8s.daemonset.name', label: 'DaemonSet' },
      { name: 'k8s.job.name', label: 'Job' },
    ],
    sources: [
      {
        indexPattern: 'metrics-kubernetes.state_pod-*',
        attributes: [
          { name: 'k8s.pod.name', field: 'kubernetes.pod.name' },
          { name: 'k8s.pod.phase', field: 'kubernetes.pod.status.phase' },
          { name: 'orchestrator.cluster.name', field: 'orchestrator.cluster.name' },
          { name: 'kubernetes.namespace', field: 'kubernetes.namespace' },
          { name: 'kubernetes.node.name', field: 'kubernetes.node.name' },
          { name: 'k8s.pod.ip', field: 'kubernetes.pod.ip' },
          { name: 'k8s.replicaset.name', field: 'kubernetes.replicaset.name' },
          { name: 'k8s.statefulset.name', field: 'kubernetes.statefulset.name' },
          { name: 'k8s.daemonset.name', field: 'kubernetes.daemonset.name' },
          { name: 'k8s.job.name', field: 'kubernetes.job.name' },
        ],
      },
      {
        indexPattern: 'metrics-k8sclusterreceiver.otel-*',
        filter: 'k8s.pod.phase IS NOT NULL',
        attributes: [
          { name: 'k8s.pod.name', field: 'k8s.pod.name' },
          {
            name: 'k8s.pod.phase',
            field: 'k8s.pod.phase',
            valueLabels: {
              '1': 'pending',
              '2': 'running',
              '3': 'succeeded',
              '4': 'failed',
              '5': 'unknown',
            },
          },
          { name: 'orchestrator.cluster.name', field: 'k8s.cluster.name' },
          { name: 'kubernetes.namespace', field: 'k8s.namespace.name' },
          { name: 'kubernetes.node.name', field: 'k8s.node.name' },
          // No `k8s.pod.ip` here: a collector's resource detection can stamp its own pod IP onto
          // every cluster-receiver document, so the value is not the pod's. The ECS source reads it.
          { name: 'k8s.replicaset.name', field: 'k8s.replicaset.name' },
          { name: 'k8s.statefulset.name', field: 'k8s.statefulset.name' },
          { name: 'k8s.daemonset.name', field: 'k8s.daemonset.name' },
          { name: 'k8s.job.name', field: 'k8s.job.name' },
        ],
      },
    ],
    suggestedFilters: ['orchestrator.cluster.name', 'kubernetes.namespace'],
    // The uid identifies a pod but names nothing a person reads, so the pod name leads the row.
    defaultColumns: [
      'k8s.pod.name',
      'kubernetes.namespace',
      'orchestrator.cluster.name',
      'kubernetes.node.name',
      'k8s.pod.phase',
      'last_seen',
    ],
    category: 'kubernetes',
  },
};
