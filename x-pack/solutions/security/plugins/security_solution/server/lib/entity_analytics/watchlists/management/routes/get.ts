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
  API_VERSIONS,
  entity_analytics_watchlists_constants_WATCHLISTS_URL as WATCHLISTS_URL,
  GetWatchlistRequestParams,
  type GetWatchlistResponse,
} from '@kbn/security-solution-entity-analytics-common';
import { APP_ID } from '../../../../../../common/constants';

import type { EntityAnalyticsRoutesDeps } from '../../../types';
import { withMinimumLicense } from '../../../utils/with_minimum_license';

import { WatchlistConfigClient } from '../watchlist_config';

export const getWatchlistRoute = (router: EntityAnalyticsRoutesDeps['router'], logger: Logger) => {
  router.versioned
    .get({
      access: 'public',
      path: `${WATCHLISTS_URL}/{id}`,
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
            params: GetWatchlistRequestParams,
          },
        },
      },
      withMinimumLicense(
        async (context, request, response): Promise<IKibanaResponse<GetWatchlistResponse>> => {
          const siemResponse = buildSiemResponse(response);
          try {
            const secSol = await context.securitySolution;
            const core = await context.core;

            const watchlistClient = new WatchlistConfigClient({
              logger,
              namespace: secSol.getSpaceId(),
              soClient: core.savedObjects.client,
              esClient: core.elasticsearch.client.asCurrentUser,
            });
            const body = await watchlistClient.get(request.params.id);
            return response.ok({ body });
          } catch (e) {
            const error = transformError(e);
            logger.error(`Failed to get watchlist: ${error.message}`);
            return siemResponse.error({
              body: error.message,
              statusCode: error.statusCode,
            });
          }
        },
        'platinum'
      )
    );
};
