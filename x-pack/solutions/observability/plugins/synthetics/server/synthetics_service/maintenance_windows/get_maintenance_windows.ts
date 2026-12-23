/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import type { SyntheticsServerSetup } from '../../types';

const MAINTENANCE_WINDOWS_PER_PAGE = 1000;
const MAX_MAINTENANCE_WINDOWS = 10_000;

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
  const allWindows = [];
  let page = 1;

  while (allWindows.length < MAX_MAINTENANCE_WINDOWS) {
    const mws = await maintenanceWindowClient.find({
      page,
      perPage: MAINTENANCE_WINDOWS_PER_PAGE,
      namespaces,
    });
    allWindows.push(...mws.data);
    if (mws.data.length < MAINTENANCE_WINDOWS_PER_PAGE) {
      break;
    }
    page += 1;
  }

  return allWindows;
};
