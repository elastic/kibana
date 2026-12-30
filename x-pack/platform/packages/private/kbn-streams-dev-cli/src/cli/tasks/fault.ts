/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFailError } from '@kbn/dev-cli-errors';
import { CONTROLLER_DEPLOYMENT_NAME, NAMESPACES } from '../../config/constants';
import type { DevEnvironment } from '../../lib/environment';
import { getPlatformContext } from '../../lib/environment';
import type { FaultDeps, FaultKind } from '../../lib/faults/faults';
import { restore, revokeDestinationKeys, stopCollector } from '../../lib/faults/faults';
import { findUnitCollectorDeployment } from '../../lib/platform';
import { validateUnitThroughKibana } from '../../lib/units/publish_unit';
import { runPublish } from './publish';

export interface FaultOptions {
  /** Limits `revoke-destination-keys` to these destinations. */
  destinations: string[];
}

const createFaultDeps = (environment: DevEnvironment): FaultDeps => {
  const { kibana, elasticsearch, kubectl, log } = environment;
  // Resolved on use: only the faults that need the cluster need its project id.
  const platform = () => getPlatformContext(environment);

  return {
    getPublishedUnit: async () => (await kibana.getUnit())?.unit,
    invalidateApiKeysByName: (name) => elasticsearch.invalidateApiKeysByName(name),
    findCollector: () => findUnitCollectorDeployment(platform()),
    findController: async () => {
      const deployment = await kubectl.get({
        kind: 'deployment',
        name: CONTROLLER_DEPLOYMENT_NAME,
        namespace: NAMESPACES.controller,
      });
      if (!deployment) {
        return undefined;
      }
      const { replicas } = (deployment.spec ?? {}) as { replicas?: number };
      return {
        name: CONTROLLER_DEPLOYMENT_NAME,
        namespace: NAMESPACES.controller,
        replicas: replicas ?? 1,
      };
    },
    scale: ({ name, namespace }, replicas) => kubectl.scale(name, namespace, replicas),
    validateUnit: (unit) => validateUnitThroughKibana(unit, environment),
    resetUnit: async () => {
      await kibana.resetUnit();
    },
    publishUnit: async (unit) => {
      await runPublish(environment, { path: 'the unit that was published', unit });
    },
    log,
  };
};

/** Breaks, or repairs, one part of the local deployment, so a state can be recorded or tried. */
export const runFault = async (
  environment: DevEnvironment,
  kind: FaultKind,
  { destinations }: FaultOptions
): Promise<void> => {
  if (destinations.length > 0 && kind !== 'revoke-destination-keys') {
    throw createFailError('--destination only applies to `revoke-destination-keys`.');
  }

  const deps = createFaultDeps(environment);
  switch (kind) {
    case 'revoke-destination-keys':
      return revokeDestinationKeys(deps, destinations);
    case 'stop-collector':
      return stopCollector(deps);
    case 'restore':
      return restore(deps);
  }
};
