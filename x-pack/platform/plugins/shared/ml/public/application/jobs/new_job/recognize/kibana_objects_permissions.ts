/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Capabilities } from '@kbn/core/public';
import type { KibanaObjects } from '@kbn/ml-common-types/modules';

// The UI capability that allows writing each saved object type a module can create.
const WRITE_CAPABILITY_BY_TYPE: Readonly<Record<string, readonly [string, string]>> = {
  dashboard: ['dashboard_v2', 'createNew'],
  search: ['discover_v2', 'save'],
  visualization: ['visualize_v2', 'save'],
};

// ML's "Kibana saved objects" sub-feature and Saved Objects Management both grant write on every type.
const canWriteAllTypes = (capabilities: Capabilities): boolean =>
  capabilities.ml?.canManageKibanaSavedObjects === true ||
  capabilities.savedObjectsManagement?.edit === true;

/**
 * Returns the module's saved object types which the user cannot write and which still need creating.
 */
export const getUnwritableKibanaObjectTypes = (
  kibanaObjects: KibanaObjects,
  capabilities: Capabilities
): string[] => {
  if (canWriteAllTypes(capabilities)) {
    return [];
  }
  return Object.entries(kibanaObjects)
    .filter(([, objects]) => (objects ?? []).some(({ exists }) => exists !== true))
    .map(([objectType]) => objectType)
    .filter((objectType) => {
      const writeCapability = WRITE_CAPABILITY_BY_TYPE[objectType];
      if (writeCapability === undefined) {
        return false;
      }
      const [featureId, capabilityId] = writeCapability;
      return capabilities[featureId]?.[capabilityId] !== true;
    });
};
