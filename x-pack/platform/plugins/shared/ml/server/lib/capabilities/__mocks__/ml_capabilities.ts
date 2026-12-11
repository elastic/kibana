/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MlCapabilities } from '@kbn/ml-common-types/capabilities';
import {
  adminMlCapabilities,
  kibanaSavedObjectsMlCapabilities,
  userMlCapabilities,
  getDefaultMlCapabilities,
} from '@kbn/ml-common-types/capabilities';

export function getAdminCapabilities() {
  const caps: any = Object.create(null);
  [...Object.keys(adminMlCapabilities), ...Object.keys(kibanaSavedObjectsMlCapabilities)].forEach(
    (k) => {
      caps[k] = true;
    }
  );
  return { ...getUserCapabilities(), ...caps } as MlCapabilities;
}

export function getUserCapabilities() {
  const caps: any = Object.create(null);
  Object.keys(userMlCapabilities).forEach((k) => {
    caps[k] = true;
  });

  return { ...getDefaultMlCapabilities(), ...caps } as MlCapabilities;
}
