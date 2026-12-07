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
  type ScheduleMonitoringEngineResponse,
  API_VERSIONS,
  MONITORING_ENGINE_SCHEDULE_NOW_URL,
} from '@kbn/security-solution-entity-analytics-common';
import { APP_ID } from '../../../../../common/constants';
import type { EntityAnalyticsRoutesDeps } from '../../types';
import { createEngineStatusService } from '../engine/status_service';
import { PrivilegeMonitoringApiKeyType } from '../auth/saved_object';
import { monitoringEntitySourceType } from '../saved_objects';
import { withMinimumLicense } from '../../utils/with_minimum_license';

export const scheduleNowMonitoringEngineRoute = (
  router: EntityAnalyticsRoutesDeps['router'],
  logger: Logger,
  { experimentalFeatures }: EntityAnalyticsRoutesDeps['config'],
  docLinks: EntityAnalyticsRoutesDeps['docLinks']
) => {
  router.versioned
    .post({
      access: 'public',
      path: MONITORING_ENGINE_SCHEDULE_NOW_URL,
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
        async (
          context,
          request,
          response
        ): Promise<IKibanaResponse<ScheduleMonitoringEngineResponse>> => {
          const siemResponse = buildSiemResponse(response);
          const secSol = await context.securitySolution;

          const dataClient = secSol.getPrivilegeMonitoringDataClient();
          const soClient = dataClient.getScopedSoClient(request, {
            includedHiddenTypes: [
              PrivilegeMonitoringApiKeyType.name,
              monitoringEntitySourceType.name,
            ],
          });
          const service = createEngineStatusService(dataClient, soClient);

          try {
            const result = await service.scheduleNow();
            logger.debug(`Privilege monitoring engine scheduled: ${result}`);
            return response.ok({
              body: {
                success: true,
              },
            });
          } catch (e) {
            const error = transformError(e);
            logger.error(`Error scheduling privilege monitoring engine: ${error.message}`);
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
