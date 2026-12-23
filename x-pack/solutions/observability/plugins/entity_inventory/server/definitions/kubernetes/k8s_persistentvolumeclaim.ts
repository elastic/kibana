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
 * A Kubernetes persistent volume claim, identified by `<cluster>/<namespace>/<name>` read from the
 * ECS names, falling back to `<namespace>/<name>` for documents that carry no cluster name. Only
 * the Elastic Agent Kubernetes integration (state_persistentvolumeclaim) reports claims here. On
 * Elastic's kube-stack values no OpenTelemetry stream names the claim: the kubeletstatsreceiver
 * names it only with `extra_metadata_labels: [k8s.volume.type]`, and the k8sclusterreceiver's
 * claim metrics are opt-in. Neither is read yet.
 */
export const k8sPersistentVolumeClaimDefinition: RegistrableEntityDefinition = {
  type: 'k8s.persistentvolumeclaim',
  name: 'K8s PersistentVolumeClaim',
  description:
    'A Kubernetes persistent volume claim, identified by cluster/namespace/name, or by namespace/name where the cluster name is not reported. Read from the Elastic Agent Kubernetes integration (state_persistentvolumeclaim); the OpenTelemetry collector does not report claims.',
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
              { field: 'kubernetes.persistentvolumeclaim.name' },
            ],
            [
              { field: 'kubernetes.namespace' },
              { sep: '/' },
              { field: 'kubernetes.persistentvolumeclaim.name' },
            ],
          ],
        },
      ],
    },
    documentsFilter: getPresenceFilter([
      [
        'orchestrator.cluster.name',
        'kubernetes.namespace',
        'kubernetes.persistentvolumeclaim.name',
      ],
      ['kubernetes.namespace', 'kubernetes.persistentvolumeclaim.name'],
    ]),
  },
  dynamic: {
    displayLabels: [
      { name: 'orchestrator.cluster.name', label: 'Cluster' },
      { name: 'kubernetes.namespace', label: 'Namespace' },
      { name: 'kubernetes.persistentvolumeclaim.name', label: 'PersistentVolumeClaim' },
      { name: 'k8s.persistentvolumeclaim.phase', label: 'Phase' },
      { name: 'k8s.persistentvolumeclaim.storage_class', label: 'Storage class' },
      { name: 'k8s.persistentvolumeclaim.access_mode', label: 'Access mode' },
      { name: 'k8s.persistentvolume.name', label: 'Volume' },
    ],
    sources: [
      {
        indexPattern: 'metrics-kubernetes.state_persistentvolumeclaim-*',
        attributes: [
          {
            name: 'k8s.persistentvolumeclaim.phase',
            field: 'kubernetes.persistentvolumeclaim.phase',
          },
          {
            name: 'k8s.persistentvolumeclaim.storage_class',
            field: 'kubernetes.persistentvolumeclaim.storage_class',
          },
          {
            name: 'k8s.persistentvolumeclaim.access_mode',
            field: 'kubernetes.persistentvolumeclaim.access_mode',
          },
          {
            name: 'k8s.persistentvolume.name',
            field: 'kubernetes.persistentvolumeclaim.volume_name',
          },
          {
            name: 'k8s.persistentvolumeclaim.created',
            field: 'kubernetes.persistentvolumeclaim.created',
          },
        ],
        metrics: [
          {
            name: 'k8s.persistentvolumeclaim.request_storage',
            field: 'kubernetes.persistentvolumeclaim.request_storage.bytes',
            agg: 'last',
            unit: 'bytes',
          },
        ],
      },
    ],
    suggestedFilters: [
      'orchestrator.cluster.name',
      'kubernetes.namespace',
      'k8s.persistentvolumeclaim.storage_class',
    ],
    defaultColumns: [
      'kubernetes.persistentvolumeclaim.name',
      'kubernetes.namespace',
      'orchestrator.cluster.name',
      'k8s.persistentvolumeclaim.phase',
      'k8s.persistentvolumeclaim.storage_class',
      'k8s.persistentvolumeclaim.request_storage',
      'last_seen',
    ],
    category: 'kubernetes',
  },
};
