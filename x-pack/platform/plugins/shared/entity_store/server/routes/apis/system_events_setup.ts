/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IKibanaResponse, KibanaRequest, KibanaResponseFactory } from '@kbn/core/server';
import { API_VERSIONS, ENTITY_STORE_ROUTES } from '../../../common';
import { getSystemEventsDashboardId } from '../../../common/domain/system_events';
import { DEFAULT_ENTITY_STORE_PERMISSIONS } from '../constants';
import type { EntityStorePluginRouter, EntityStoreRequestHandlerContext } from '../../types';
import { wrapMiddlewares } from '../middleware';
import { ENTITY_STORE_STATUS } from '../../domain/constants';
import { enforceEntityStorePrivileges } from './utils/check_entity_store_privileges';

export async function handleSystemEventsSetup(
  ctx: EntityStoreRequestHandlerContext,
  req: KibanaRequest,
  res: KibanaResponseFactory
): Promise<IKibanaResponse> {
  const { assetManagerClient, namespace } = await ctx.entityStore;
  const forbidden = await enforceEntityStorePrivileges(assetManagerClient, req, res);
  if (forbidden) return forbidden;
  const { status } = await assetManagerClient.getStatus();
  if (status === ENTITY_STORE_STATUS.NOT_INSTALLED) {
    return res.ok({ body: { installed: false } });
  }
  if (!(await assetManagerClient.installSystemEvents())) {
    return res.ok({ body: { installed: false } });
  }
  return res.ok({
    body: { installed: true, dashboardId: getSystemEventsDashboardId(namespace) },
  });
}

/**
 * Installs the system events streams and dashboard for stores installed before they existed.
 * Idempotent. The work runs as the internal user, so the caller needs the same Entity Store
 * privileges as for install.
 */
export function registerSystemEventsSetup(router: EntityStorePluginRouter) {
  router.versioned
    .post({
      path: ENTITY_STORE_ROUTES.internal.SYSTEM_EVENTS_SETUP,
      access: 'internal',
      summary: 'Set up Entity Store system events',
      description: 'Install the run history data streams and dashboard if they are missing.',
      security: {
        authz: DEFAULT_ENTITY_STORE_PERMISSIONS,
      },
      enableQueryVersion: true,
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v2,
        validate: {},
      },
      wrapMiddlewares(handleSystemEventsSetup)
    );
}
