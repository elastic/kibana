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
 * A Kubernetes node, identified by `<cluster>/<name>` read from the ECS names, falling back to
 * `<name>` where no document carries the cluster name. The ECS<->OTel alias layer resolves those
 * names on the OpenTelemetry streams, so the compositions serve every source. The Elastic Agent
 * state_node and node streams hold only node documents; the OpenTelemetry streams also carry pod
 * and container documents with the node name, so those sources are filtered to the node's own
 * metrics. The filters name the metrics rather than exclude documents with a pod uid, because a
 * collector's resource detection can stamp its own pod onto node documents.
 */
export const k8sNodeDefinition: RegistrableEntityDefinition = {
  type: 'k8s.node',
  name: 'K8s Node',
  description:
    'A Kubernetes node, identified by cluster/name, or by name where the cluster name is not reported. Read from the Elastic Agent Kubernetes integration (state_node, node) and the OpenTelemetry k8sclusterreceiver and kubeletstatsreceiver.',
  managedBy: MANAGED_BY,
  identityField: {
    euidRanking: {
      branches: [
        {
          ranking: [
            [
              { field: 'orchestrator.cluster.name' },
              { sep: '/' },
              { field: 'kubernetes.node.name' },
            ],
            [{ field: 'kubernetes.node.name' }],
          ],
        },
      ],
    },
    documentsFilter: getPresenceFilter([
      ['orchestrator.cluster.name', 'kubernetes.node.name'],
      ['kubernetes.node.name'],
    ]),
  },
  dynamic: {
    displayLabels: [
      { name: 'kubernetes.node.name', label: 'Node' },
      { name: 'orchestrator.cluster.name', label: 'Cluster' },
      { name: 'k8s.node.condition_ready', label: 'Ready' },
      { name: 'k8s.node.unschedulable', label: 'Unschedulable' },
      { name: 'k8s.kubelet.version', label: 'Kubelet version' },
    ],
    sources: [
      {
        indexPattern: 'metrics-kubernetes.state_node-*',
        attributes: [
          { name: 'k8s.node.condition_ready', field: 'kubernetes.node.status.ready' },
          { name: 'k8s.node.unschedulable', field: 'kubernetes.node.status.unschedulable' },
          { name: 'k8s.kubelet.version', field: 'kubernetes.node.kubelet.version' },
        ],
        metrics: [
          {
            name: 'k8s.node.allocatable_cpu',
            field: 'kubernetes.node.cpu.allocatable.cores',
            agg: 'last',
          },
          {
            name: 'k8s.node.allocatable_memory',
            field: 'kubernetes.node.memory.allocatable.bytes',
            agg: 'last',
            unit: 'bytes',
          },
        ],
      },
      {
        // The receiver writes a node's metrics to one document per unit: the ready condition on
        // one, allocatable cpu and allocatable memory on two others. A source with metrics reads
        // only the documents that carry one of them, so the condition is read by this
        // attributes-only source, filtered to the condition document.
        // The ready condition is a state value, so it is modelled as an attribute here only because
        // it sits on a document without the metrics. The ECS source above reads it as a keyword and
        // this one as a number. Once metric sources can list entities that report none of their
        // metrics and a metric can map a state to a number, both should read it as a `last` metric
        // and this split should go.
        indexPattern: 'metrics-k8sclusterreceiver.otel-*',
        filter: 'k8s.node.condition_ready IS NOT NULL',
        attributes: [
          {
            name: 'k8s.node.condition_ready',
            field: 'k8s.node.condition_ready',
            valueLabels: { '1': 'true', '0': 'false', '-1': 'unknown' },
          },
          { name: 'k8s.kubelet.version', field: 'k8s.kubelet.version' },
          { name: 'k8s.node.uid', field: 'k8s.node.uid' },
        ],
      },
      {
        // The allocatable documents; the metric presence check keeps this source to them.
        indexPattern: 'metrics-k8sclusterreceiver.otel-*',
        filter: 'k8s.node.allocatable_cpu IS NOT NULL OR k8s.node.allocatable_memory IS NOT NULL',
        metrics: [
          { name: 'k8s.node.allocatable_cpu', field: 'k8s.node.allocatable_cpu', agg: 'last' },
          {
            name: 'k8s.node.allocatable_memory',
            field: 'k8s.node.allocatable_memory',
            agg: 'last',
            unit: 'bytes',
          },
        ],
      },
      {
        indexPattern: 'metrics-kubernetes.node-*',
      },
      {
        indexPattern: 'metrics-kubeletstatsreceiver.otel-*',
        // Node-level kubelet stats; this source reads no attributes, so one metric is enough.
        filter: 'k8s.node.cpu.usage IS NOT NULL',
      },
    ],
    // The node name is the entity itself, so it is a column and not a filter.
    suggestedFilters: ['orchestrator.cluster.name'],
    defaultColumns: [
      'kubernetes.node.name',
      'orchestrator.cluster.name',
      'k8s.node.condition_ready',
      'k8s.node.allocatable_cpu',
      'k8s.node.allocatable_memory',
      'last_seen',
    ],
    category: 'kubernetes',
  },
};
