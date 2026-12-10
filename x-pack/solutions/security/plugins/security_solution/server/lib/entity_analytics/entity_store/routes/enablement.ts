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
  getAllMissingPrivileges,
  getMissingPrivilegesErrorMessage,
} from '../../../../../common/entity_analytics/privileges';
import { buildInitRequestBodyValidation } from './validation';
import type { InitEntityStoreResponse } from '../../../../../common/api/entity_analytics/entity_store/enable.gen';
import { API_VERSIONS, APP_ID } from '../../../../../common/constants';
import type { EntityAnalyticsRoutesDeps } from '../../types';
import { checkAndInitAssetCriticalityResources } from '../../asset_criticality/check_and_init_asset_criticality_resources';
import { InitEntityStoreRequestBody } from '../../../../../common/api/entity_analytics/entity_store/enable.gen';
import { buildIndexPatterns, mergeEntityStoreIndices } from '../utils';

export const enableEntityStoreRoute = (
  router: EntityAnalyticsRoutesDeps['router'],
  logger: Logger,
  config: EntityAnalyticsRoutesDeps['config']
) => {
  router.versioned
    .post({
      access: 'public',
      path: '/api/entity_store/enable',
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
            body: buildInitRequestBodyValidation(InitEntityStoreRequestBody),
          },
        },
      },

      async (context, request, response): Promise<IKibanaResponse<InitEntityStoreResponse>> => {
        const siemResponse = buildSiemResponse(response);
        const secSol = await context.securitySolution;
        const { pipelineDebugMode } = config.entityAnalytics.entityStore.developer;
        const { getSpaceId, getAppClient, getDataViewsService } = secSol;
        const entityStoreClient = secSol.getEntityStoreDataClient();

        try {
          // Enabling creates indices, transforms, pipelines and an API key, so it requires the
          // same Elasticsearch privileges as initializing the entity engines. The Kibana feature
          // privilege alone does not gate this, so enforce the init privileges before doing any work.
          const securitySolutionIndices = await buildIndexPatterns(
            getSpaceId(),
            getAppClient(),
            getDataViewsService()
          );
          const privileges = await entityStoreClient.getEntityStoreInitPrivileges(
            mergeEntityStoreIndices(securitySolutionIndices, request.body.indexPattern)
          );

          if (!privileges.has_all_required) {
            const missingPrivilegesMsg = getMissingPrivilegesErrorMessage(
              getAllMissingPrivileges(privileges)
            );

            return siemResponse.error({
              statusCode: 403,
              body: `User does not have the required privileges to enable the entity store\n${missingPrivilegesMsg}`,
            });
          }

          await checkAndInitAssetCriticalityResources(context, logger);

          const body: InitEntityStoreResponse = await entityStoreClient.enable(request.body, {
            pipelineDebugMode,
          });

          return response.ok({ body });
        } catch (e) {
          const error = transformError(e);
          logger.error(`Error initialising entity store: ${error.message}`);
          return siemResponse.error({
            statusCode: error.statusCode,
            body: error.message,
          });
        }
      }
    );
};
