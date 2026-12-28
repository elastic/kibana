/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFailError } from '@kbn/dev-cli-errors';
import { LOCAL_CA_SECRET, NAMESPACES, projectNamespace } from '../../config/constants';
import type { Kubectl } from '../kubernetes/kubectl';

const REGISTRY_SECRET = 'elastic-docker-registry';
const CLUSTER_CAS_CONFIG_MAP = 'cluster-internal-cas';

/**
 * Copies the docker.elastic.co pull secret into a namespace. On ECP the External Secrets
 * Operator propagates it to every system namespace; locally the controller's Tilt setup
 * creates it in the project namespace from the developer's `docker login`.
 */
export const ensureRegistrySecret = async (
  kubectl: Kubectl,
  targetId: string,
  namespace: string
): Promise<void> => {
  const source = await kubectl.get({
    kind: 'secret',
    name: REGISTRY_SECRET,
    namespace: projectNamespace(targetId),
  });
  const dockerConfig = source?.data?.['.dockerconfigjson'];
  if (!dockerConfig) {
    throw createFailError(
      `No ${REGISTRY_SECRET} Secret in ${projectNamespace(targetId)}. The controller's Tilt ` +
        `creates it: run \`docker login docker.elastic.co\`, then start (or restart) that Tilt.`
    );
  }

  await kubectl.apply(
    JSON.stringify({
      apiVersion: 'v1',
      kind: 'Secret',
      type: 'kubernetes.io/dockerconfigjson',
      metadata: { name: REGISTRY_SECRET, namespace },
      data: { '.dockerconfigjson': dockerConfig },
    })
  );
};

/**
 * Publishes the cluster CA where charts expect it. On ECP trust-manager injects a
 * `cluster-internal-cas` ConfigMap into labelled namespaces; kind has no trust-manager, so
 * this copies the CA both Tilt setups issue certificates from.
 */
export const ensureClusterInternalCas = async (
  kubectl: Kubectl,
  namespace: string
): Promise<void> => {
  const caSecret = await kubectl.get({
    kind: 'secret',
    name: LOCAL_CA_SECRET,
    namespace: NAMESPACES.certManager,
  });
  const encodedCa = caSecret?.data?.['ca.crt'] ?? caSecret?.data?.['tls.crt'];
  if (!encodedCa) {
    throw createFailError(
      `No ${LOCAL_CA_SECRET} Secret in ${NAMESPACES.certManager}. Both Tilt setups create it: ` +
        `is the distributor or the controller running?`
    );
  }

  await kubectl.apply(
    JSON.stringify({
      apiVersion: 'v1',
      kind: 'ConfigMap',
      metadata: { name: CLUSTER_CAS_CONFIG_MAP, namespace },
      data: { 'ca.crt': Buffer.from(encodedCa, 'base64').toString('utf8') },
    })
  );
};

/**
 * Labels every node with an availability zone. ECP nodes carry one and the ingest chart pins
 * each of its Deployments to a zone; a kind node has none, so the pod would never schedule.
 */
export const ensureNodeZone = async (kubectl: Kubectl, zone: string): Promise<void> => {
  await kubectl.run([
    'label',
    'nodes',
    '--all',
    `topology.kubernetes.io/zone=${zone}`,
    '--overwrite',
  ]);
};

/** Creates a namespace when it is missing. */
export const ensureNamespace = async (kubectl: Kubectl, namespace: string): Promise<void> => {
  await kubectl.apply(
    JSON.stringify({ apiVersion: 'v1', kind: 'Namespace', metadata: { name: namespace } })
  );
};
