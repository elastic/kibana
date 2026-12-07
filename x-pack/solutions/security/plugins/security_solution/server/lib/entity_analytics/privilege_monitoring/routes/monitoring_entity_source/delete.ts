/* eslint-disable @kbn/eslint/require-license-header */

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildSiemResponse } from '@kbn/lists-plugin/server/routes/utils';
import { transformError } from '@kbn/securitysolution-es-utils';
import type { IKibanaResponse, Logger } from '@kbn/core/server';

import {
  API_VERSIONS,
  MONITORING_ENTITY_SOURCE_URL,
  DeleteEntitySourceRequestParams,
} from '@kbn/security-solution-entity-analytics-common';
import { APP_ID } from '../../../../../../common/constants';
import type { EntityAnalyticsRoutesDeps } from '../../../types';

import { withMinimumLicense } from '../../../utils/with_minimum_license';

export const deleteMonitoringEntitySourceRoute = (
  router: EntityAnalyticsRoutesDeps['router'],
  logger: Logger,
  { experimentalFeatures }: EntityAnalyticsRoutesDeps['config'],
  docLinks: EntityAnalyticsRoutesDeps['docLinks']
) => {
  router.versioned
    .delete({
      access: 'public',
      path: `${MONITORING_ENTITY_SOURCE_URL}/{id}`,
      security: {
        authz: {
          requiredPrivileges: ['securitySolution', `${APP_ID}-entity-analytics`],
        },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        validate: {
          request: {
            params: DeleteEntitySourceRequestParams,
          },
        },
        ...(experimentalFeatures.entityAnalyticsEntityStoreV2
          ? {
              options: {
                deprecated: {
                  documentationUrl: docLinks.links.securitySolution.entityAnalytics.api,
                  severity: 'warning',
                  reason: { type: 'remove' },
                },
              },
            }
          : {}),
      },
      withMinimumLicense(async (context, request, response): Promise<IKibanaResponse> => {
        const siemResponse = buildSiemResponse(response);

        try {
          const secSol = await context.securitySolution;
          const client = secSol.getMonitoringEntitySourceDataClient();

          // Get the source first to check if it's managed
          const source = await client.get(request.params.id);

          if (source.managed === true) {
            return siemResponse.error({
              statusCode: 400,
              body: 'Cannot delete managed entity source',
            });
          }

          await client.delete(request.params.id);

          return response.ok({ body: { acknowledged: true } });
        } catch (e) {
          const error = transformError(e);
          logger.error(`Error deleting monitoring entity source sync config: ${error.message}`);
          return siemResponse.error({
            statusCode: error.statusCode,
            body: error.message,
          });
        }
      }, 'platinum')
    );
};
