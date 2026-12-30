/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RegistrableEntityDefinition } from '@kbn/entity-store/server';
import { k8sCronJobDefinition } from './k8s_cronjob';
import { k8sDaemonSetDefinition } from './k8s_daemonset';
import { k8sDeploymentDefinition } from './k8s_deployment';
import { k8sJobDefinition } from './k8s_job';
import { k8sNamespaceDefinition } from './k8s_namespace';
import { k8sNodeDefinition } from './k8s_node';
import { k8sPersistentVolumeClaimDefinition } from './k8s_persistentvolumeclaim';
import { k8sPodDefinition } from './k8s_pod';
import { k8sReplicaSetDefinition } from './k8s_replicaset';
import { k8sServiceDefinition } from './k8s_service';
import { k8sStatefulSetDefinition } from './k8s_statefulset';

/** The Kubernetes definitions this plugin registers: cluster, workloads, pods, then networking and storage. */
export const KUBERNETES_DEFINITIONS: readonly RegistrableEntityDefinition[] = [
  k8sNodeDefinition,
  k8sNamespaceDefinition,
  k8sDeploymentDefinition,
  k8sReplicaSetDefinition,
  k8sStatefulSetDefinition,
  k8sDaemonSetDefinition,
  k8sJobDefinition,
  k8sCronJobDefinition,
  k8sPodDefinition,
  k8sServiceDefinition,
  k8sPersistentVolumeClaimDefinition,
];
