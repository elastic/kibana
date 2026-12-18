/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SECURITY_EXTENSION_ID } from '@kbn/core/server';
import type { IRouter, Logger, SavedObjectsServiceStart } from '@kbn/core/server';
import type { License } from '@kbn/license-api-guard-plugin/server';

import {
  QUERY_LOG_DATA_STREAM,
  USAGE_DASHBOARD_ID,
  USAGE_DASHBOARD_ROUTE_PATH,
} from '../../../common';
import { installUsageDashboardIfMissing } from '../../dashboard';
import { getRouteErrorMessage } from '../../get_route_error_message';

export interface UsageDashboardRouteDeps {
  logger: Logger;
  getSavedObjects: () => Promise<SavedObjectsServiceStart>;
}

export function registerInstallUsageDashboard(
  router: IRouter,
  license: License,
  { logger, getSavedObjects }: UsageDashboardRouteDeps
): void {
  router.post(
    {
      path: USAGE_DASHBOARD_ROUTE_PATH,
      security: {
        authz: {
          enabled: false,
          reason:
            'Installs a fixed, managed dashboard with the internal saved objects client, so access is checked here against the Elasticsearch privileges that gate the Usage stats button',
        },
      },
      options: {
        access: 'internal',
      },
      validate: false,
    },
    router.handleLegacyErrors(
      license.guardApiRoute(async (context, request, response) => {
        const { client } = (await context.core).elasticsearch;
        try {
          const { has_all_requested: hasAllRequested } =
            await client.asCurrentUser.security.hasPrivileges({
              cluster: ['manage'],
              index: [{ names: [QUERY_LOG_DATA_STREAM], privileges: ['read'] }],
            });
          if (!hasAllRequested) {
            return response.forbidden();
          }

          const savedObjects = await getSavedObjects();
          // Space-aware, but without the security extension: the user may be allowed to see the
          // query log without being allowed to create dashboards.
          const savedObjectsClient = savedObjects.getScopedClient(request, {
            excludedExtensions: [SECURITY_EXTENSION_ID],
          });
          await installUsageDashboardIfMissing(
            savedObjectsClient,
            savedObjects.createImporter(savedObjectsClient),
            logger
          );
          return response.ok({ body: { id: USAGE_DASHBOARD_ID } });
        } catch (error) {
          return response.customError({
            statusCode: 500,
            body: { message: getRouteErrorMessage(error) },
          });
        }
      })
    )
  );
}
