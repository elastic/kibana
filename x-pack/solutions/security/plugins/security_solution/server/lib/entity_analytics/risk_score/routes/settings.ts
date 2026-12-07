/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { buildSiemResponse } from '@kbn/lists-plugin/server/routes/utils';
import { transformError } from '@kbn/securitysolution-es-utils';
import type { IKibanaResponse } from '@kbn/core-http-server';

import {
  type api_entity_analytics_risk_engine_ReadRiskEngineSettingsResponse as ReadRiskEngineSettingsResponse,
  RISK_ENGINE_SETTINGS_URL,
} from '@kbn/security-solution-entity-analytics-common';
import { APP_ID } from '../../../../../common/constants';
import { AUDIT_CATEGORY, AUDIT_OUTCOME, AUDIT_TYPE } from '../../audit';
import type { EntityAnalyticsRoutesDeps } from '../../types';
import { RiskScoreAuditActions } from '../audit';
import { getConfiguration } from '../configuration/saved_object_configuration';

export const riskEngineSettingsRoute = (
  router: EntityAnalyticsRoutesDeps['router'],
  logger: Logger
) => {
  router.versioned
    .get({
      access: 'internal',
      path: RISK_ENGINE_SETTINGS_URL,
      security: {
        authz: {
          requiredPrivileges: ['securitySolution', `${APP_ID}-entity-analytics`],
        },
      },
    })
    .addVersion(
      { version: '1', validate: {} },
      async (
        context,
        request,
        response
      ): Promise<IKibanaResponse<ReadRiskEngineSettingsResponse>> => {
        const siemResponse = buildSiemResponse(response);

        const securitySolution = await context.securitySolution;
        const coreContext = await context.core;

        try {
          const result = await getConfiguration({
            savedObjectsClient: coreContext.savedObjects.client,
            logger,
            namespace: securitySolution.getSpaceId(),
          });
          securitySolution.getAuditLogger()?.log({
            message: 'User accessed risk engine configuration information',
            event: {
              action: RiskScoreAuditActions.RISK_ENGINE_CONFIGURATION_GET,
              category: AUDIT_CATEGORY.DATABASE,
              type: AUDIT_TYPE.ACCESS,
              outcome: AUDIT_OUTCOME.SUCCESS,
            },
          });

          if (!result) {
            return siemResponse.error({
              statusCode: 404,
              body: { message: 'Risk score configuration is not initialized' },
              bypassErrorFormat: true,
            });
          }
          return response.ok({
            body: {
              range: result.range,
              includeClosedAlerts:
                Array.isArray(result?.excludeAlertStatuses) &&
                !result.excludeAlertStatuses.includes('closed'),
              enableResetToZero: result.enableResetToZero,
              filters: (result.filters || []).map((f) => ({
                entity_types: f.entity_types as Array<'host' | 'user' | 'service'>,
                filter: f.filter,
              })),
            },
          });
        } catch (e) {
          const error = transformError(e);

          return siemResponse.error({
            statusCode: error.statusCode,
            body: { message: error.message, full_error: JSON.stringify(e) },
            bypassErrorFormat: true,
          });
        }
      }
    );
};
