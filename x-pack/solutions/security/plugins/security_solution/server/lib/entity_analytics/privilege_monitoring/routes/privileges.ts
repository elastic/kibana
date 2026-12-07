/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IKibanaResponse, Logger } from '@kbn/core/server';
import { buildSiemResponse } from '@kbn/lists-plugin/server/routes/utils';
import { transformError } from '@kbn/securitysolution-es-utils';

import {
  type PrivMonPrivilegesResponse,
  API_VERSIONS,
  PRIVMON_PRIVILEGE_CHECK_API,
} from '@kbn/security-solution-entity-analytics-common';
import { APP_ID } from '../../../../../common/constants';
import type { EntityAnalyticsRoutesDeps } from '../../types';
import { getReadPrivilegeUserMonitoringPrivileges } from '../privilege_monitoring_privileges';
import { withMinimumLicense } from '../../utils/with_minimum_license';

export const privilegesCheckPrivilegeMonitoringRoute = (
  router: EntityAnalyticsRoutesDeps['router'],
  logger: Logger,
  getStartServices: EntityAnalyticsRoutesDeps['getStartServices'],
  { experimentalFeatures }: EntityAnalyticsRoutesDeps['config'],
  docLinks: EntityAnalyticsRoutesDeps['docLinks']
) => {
  router.versioned
    .get({
      access: 'public',
      path: PRIVMON_PRIVILEGE_CHECK_API,
      security: {
        authz: {
          requiredPrivileges: ['securitySolution', `${APP_ID}-entity-analytics`],
        },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.public.v1,
        validate: {},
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

      withMinimumLicense(
        async (context, request, response): Promise<IKibanaResponse<PrivMonPrivilegesResponse>> => {
          const siemResponse = buildSiemResponse(response);
          const secSol = await context.securitySolution;
          const spaceId = secSol.getSpaceId();
          const [_, { security }] = await getStartServices();

          try {
            const body = await getReadPrivilegeUserMonitoringPrivileges(request, security, spaceId);
            return response.ok({ body });
          } catch (e) {
            const error = transformError(e);

            logger.error(`Error checking privilege monitoring privileges: ${error.message}`);
            return siemResponse.error({
              statusCode: error.statusCode,
              body: error.message,
            });
          }
        },
        'platinum'
      )
    );
};
