/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { IKibanaResponse } from '@kbn/core/server';
import { buildSiemResponse } from '@kbn/lists-plugin/server/routes/utils';
import { transformError } from '@kbn/securitysolution-es-utils';

import {
  type AssetCriticalityGetPrivilegesResponse,
  ASSET_CRITICALITY_INTERNAL_PRIVILEGES_URL,
  API_VERSIONS,
} from '@kbn/security-solution-entity-analytics-common';
import { APP_ID } from '../../../../../common/constants';
import { checkAndInitAssetCriticalityResources } from '../check_and_init_asset_criticality_resources';
import { getUserAssetCriticalityPrivileges } from '../get_user_asset_criticality_privileges';
import type { EntityAnalyticsRoutesDeps } from '../../types';
import { AssetCriticalityAuditActions } from '../audit';
import { AUDIT_CATEGORY, AUDIT_OUTCOME, AUDIT_TYPE } from '../../audit';

export const assetCriticalityInternalPrivilegesRoute = ({
  config,
  docLinks,
  router,
  logger,
  getStartServices,
}: EntityAnalyticsRoutesDeps) => {
  router.versioned
    .get({
      access: 'internal',
      path: ASSET_CRITICALITY_INTERNAL_PRIVILEGES_URL,
      security: {
        authz: {
          requiredPrivileges: ['securitySolution', `${APP_ID}-entity-analytics`],
        },
      },
    })
    .addVersion(
      {
        version: API_VERSIONS.internal.v1,
        validate: false,
        ...(config.experimentalFeatures.entityAnalyticsEntityStoreV2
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
      async (
        context,
        request,
        response
      ): Promise<IKibanaResponse<AssetCriticalityGetPrivilegesResponse>> => {
        const siemResponse = buildSiemResponse(response);
        try {
          await checkAndInitAssetCriticalityResources(context, logger);

          const [_, { security }] = await getStartServices();
          const body = await getUserAssetCriticalityPrivileges(request, security);

          const securitySolution = await context.securitySolution;
          securitySolution.getAuditLogger()?.log({
            message: 'User checked if they have the required privileges to use asset criticality',
            event: {
              action: AssetCriticalityAuditActions.ASSET_CRITICALITY_PRIVILEGE_GET,
              category: AUDIT_CATEGORY.AUTHENTICATION,
              type: AUDIT_TYPE.ACCESS,
              outcome: AUDIT_OUTCOME.UNKNOWN,
            },
          });

          return response.ok({
            body,
          });
        } catch (e) {
          const error = transformError(e);

          return siemResponse.error({
            statusCode: error.statusCode,
            body: error.message,
          });
        }
      }
    );
};
