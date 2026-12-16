/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { NAMESPACES, PORTS } from '../../config/constants';
import { resolveTargetId } from '../../config/target_id';
import type { DevEnvironment } from '../environment';
import type { Kubectl } from '../kubernetes/kubectl';
import { isPortOpen } from '../kubernetes/port_forward';
import type { CheckResult } from '../platform';

/** Names of the deployments in a namespace that have no available replica. */
const listUnavailableDeployments = async (
  kubectl: Kubectl,
  namespace: string
): Promise<string[] | undefined> => {
  const deployments = await kubectl.list('deployment', { namespace });
  if (deployments.length === 0) {
    return undefined;
  }
  return deployments
    .filter(({ status }) => !(Number(status?.availableReplicas) > 0))
    .map(({ metadata }) => metadata.name);
};

const checkNamespace = async (
  kubectl: Kubectl,
  {
    label,
    namespace,
    detail,
    fix,
  }: { label: string; namespace: string; detail: string; fix: string }
): Promise<CheckResult> => {
  const unavailable = await listUnavailableDeployments(kubectl, namespace);
  if (unavailable === undefined) {
    return { state: 'missing', label, detail: `nothing deployed in namespace ${namespace}`, fix };
  }
  if (unavailable.length > 0) {
    return {
      state: 'warning',
      label,
      detail: `not ready in ${namespace}: ${unavailable.join(', ')}`,
      fix: `kubectl --context ${kubectl.context} -n ${namespace} get pods`,
    };
  }
  return { state: 'ok', label, detail };
};

const checkProjectId = (environment: DevEnvironment): CheckResult => {
  const label = 'Project id';
  try {
    const targetId = resolveTargetId(environment.settings);
    return {
      state: 'ok',
      label,
      detail: environment.settings.targetIdOverride
        ? `${targetId} (from --target-id)`
        : `${targetId} (named by the client certificate the distributor issued for Kibana)`,
    };
  } catch (error) {
    return {
      state: 'missing',
      label,
      detail: (error as Error).message,
      fix: 'start the distributor once so that it issues the certificate',
    };
  }
};

/** The four long-running processes the developer starts, and what they bring up. */
export const checkBackendServices = async (environment: DevEnvironment): Promise<CheckResult[]> => {
  const { settings, kubectl, kibana, elasticsearch } = environment;
  const { repos, kubeContext } = settings;

  const distributorLabel = 'Config distributor';
  const distributorFix = `cd ${repos.distributor} && tilt up --context ${kubeContext} -- --port ${PORTS.distributor}`;
  const distributor: CheckResult = (await isPortOpen(PORTS.distributor))
    ? {
        state: 'ok',
        label: distributorLabel,
        detail: `https://localhost:${PORTS.distributor} (mTLS), namespace ${NAMESPACES.distributor}, Tilt UI http://localhost:${PORTS.distributorTiltUi}`,
      }
    : {
        state: 'missing',
        label: distributorLabel,
        detail: `nothing listens on localhost:${PORTS.distributor}`,
        fix: distributorFix,
      };

  const controllerFix = `cd ${repos.controller} && tilt up --context ${kubeContext} --port ${PORTS.controllerTiltUi}`;
  const controller = await checkNamespace(kubectl, {
    label: 'Streams controller',
    namespace: NAMESPACES.controller,
    detail: `namespace ${NAMESPACES.controller}, Tilt UI http://localhost:${PORTS.controllerTiltUi}`,
    fix: controllerFix,
  });
  const warpstream = await checkNamespace(kubectl, {
    label: 'WarpStream (Kafka)',
    namespace: NAMESPACES.warpstream,
    detail: `namespace ${NAMESPACES.warpstream}, deployed by the controller's Tilt setup`,
    fix: controllerFix,
  });

  const elasticsearchLabel = 'Elasticsearch';
  const version = await elasticsearch.getVersion();
  const elasticsearchCheck: CheckResult = version
    ? {
        state: 'ok',
        label: elasticsearchLabel,
        detail: `${settings.elasticsearch.url}, ${version}`,
      }
    : {
        state: 'missing',
        label: elasticsearchLabel,
        detail: `${settings.elasticsearch.url} does not answer`,
        fix: `cd ${settings.kibanaRepo} && pnpm es serverless --projectType=observability`,
      };

  const kibanaLabel = 'Kibana';
  const kibanaCheck: CheckResult = (await kibana.isAvailable())
    ? {
        state: 'ok',
        label: kibanaLabel,
        detail: `${settings.kibana.url} as ${settings.kibana.username}`,
      }
    : {
        state: 'missing',
        label: kibanaLabel,
        detail: `${settings.kibana.url} does not answer`,
        fix: `cd ${settings.kibanaRepo} && pnpm serverless-oblt`,
      };

  return [
    distributor,
    checkProjectId(environment),
    controller,
    warpstream,
    elasticsearchCheck,
    kibanaCheck,
  ];
};
