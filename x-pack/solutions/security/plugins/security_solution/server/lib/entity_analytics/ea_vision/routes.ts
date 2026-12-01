/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod';
import { buildRouteValidationWithZod } from '@kbn/zod-helpers/v4';
import { buildSiemResponse } from '@kbn/lists-plugin/server/routes/utils';
import { transformError } from '@kbn/securitysolution-es-utils';
import { APP_ID } from '../../../../common/constants';
import { API_VERSIONS } from '../../../../common/entity_analytics/constants';
import {
  EA_VISION_LOAD_URL,
  EA_VISION_STATUS_URL,
} from '../../../../common/entity_analytics/ea_vision/constants';
import type { EntityAnalyticsRoutesDeps } from '../types';
import { getEaVisionStatus, indexEaVisionCorpus } from './index_corpus';

const security = {
  authz: { requiredPrivileges: ['securitySolution', `${APP_ID}-entity-analytics`] },
};

/**
 * EA vision design prototype — the routes its pages load the mock data with. They index as
 * Kibana's own user, as the server does when it refreshes the data, so a visitor needs no
 * Elasticsearch privileges of their own; the Kibana half of the setup runs in their session.
 */
export const registerEaVisionRoutes = ({
  router,
  logger: rootLogger,
}: EntityAnalyticsRoutesDeps) => {
  const logger = rootLogger.get('entityAnalytics.eaVision');

  router.versioned
    .get({ access: 'internal', path: EA_VISION_STATUS_URL, security })
    .addVersion(
      { version: API_VERSIONS.internal.v1, validate: false },
      async (context, request, response) => {
        const siemResponse = buildSiemResponse(response);
        try {
          const spaceId = (await context.securitySolution).getSpaceId();
          const esClient = (await context.core).elasticsearch.client.asInternalUser;
          return response.ok({ body: await getEaVisionStatus(esClient, spaceId) });
        } catch (err) {
          const error = transformError(err);
          return siemResponse.error({ statusCode: error.statusCode, body: error.message });
        }
      }
    );

  router.versioned.post({ access: 'internal', path: EA_VISION_LOAD_URL, security }).addVersion(
    {
      version: API_VERSIONS.internal.v1,
      validate: {
        request: {
          body: buildRouteValidationWithZod(
            z.object({ watchlistIds: z.record(z.string(), z.string()) })
          ),
        },
      },
    },
    async (context, request, response) => {
      const siemResponse = buildSiemResponse(response);
      try {
        const spaceId = (await context.securitySolution).getSpaceId();
        const esClient = (await context.core).elasticsearch.client.asInternalUser;
        await indexEaVisionCorpus({
          esClient,
          spaceId,
          watchlistIds: request.body.watchlistIds,
          log: logger,
        });
        return response.ok({ body: await getEaVisionStatus(esClient, spaceId) });
      } catch (err) {
        logger.error(`Failed to load the EA vision prototype data: ${err}`);
        const error = transformError(err);
        return siemResponse.error({ statusCode: error.statusCode, body: error.message });
      }
    }
  );
};
