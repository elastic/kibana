/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import type { SyntheticsServerSetup } from '../../types';

export const getMaintenanceWindows = async (
  server: SyntheticsServerSetup,
  spaceId: string | string[]
) => {
  const maintenanceWindowClient = server.getMaintenanceWindowClientInternal(
    kibanaRequestFactory({ headers: {}, path: '/' })
  );

  if (!maintenanceWindowClient) {
    return [];
  }

  const namespaces = Array.isArray(spaceId) ? [...new Set(spaceId.filter(Boolean))] : [spaceId];
  const mws = await maintenanceWindowClient.find({
    page: 0,
    perPage: 1000,
    namespaces,
  });
  return mws.data;
};
