/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  graphRequestSchema,
  graphResponseSchema,
} from '@kbn/cloud-security-posture-common/schema/graph/latest';
import { transformError } from '@kbn/securitysolution-es-utils';
import type { GraphRequest } from '@kbn/cloud-security-posture-common/types/graph/v1';
import {
  GRAPH_ROUTE_PATH,
  GRAPH_RUNTIME_EVALUATIONS_ENABLED_SETTING,
  GRAPH_SHOW_UNKNOWN_TARGET_ENABLED_SETTING,
} from '../../../common/constants';
import type { CspRequestHandlerContext, CspRouter } from '../../types';
import { getGraph as getGraphV1 } from './v1';

export const defineGraphRoute = (router: CspRouter) =>
  router.versioned
    .post({
      access: 'internal',
      enableQueryVersion: true,
      path: GRAPH_ROUTE_PATH,
      options: {
        tags: ['securitySolutionProductFeature:graph_visualization'],
      },
      security: {
        authz: {
          requiredPrivileges: ['cloud-security-posture-read'],
        },
      },
    })
    .addVersion(
      {
        version: '1',
        validate: {
          request: {
            body: graphRequestSchema,
          },
          response: {
            200: { body: graphResponseSchema },
          },
        },
      },
      async (context: CspRequestHandlerContext, request, response) => {
        const cspContext = await context.csp;
        const {
          originEventIds,
          start,
          end,
          indexPatterns,
          esQuery,
          entityIds,
          pinnedIds,
          projectRouting,
        } = request.body.query as GraphRequest['query'];
        const spaceId = await request.spaceId;

        const { license } = await context.licensing;
        if (!license.hasAtLeast('platinum')) {
          return response.forbidden({
            body: { message: 'Graph visualization requires a Platinum license or higher.' },
          });
        }

        const coreContext = await context.core;
        const integrationRuntimeEvalsEnabled = await coreContext.uiSettings.client.get<boolean>(
          GRAPH_RUNTIME_EVALUATIONS_ENABLED_SETTING
        );
        const showUnknownTargetSetting = await coreContext.uiSettings.client.get<boolean>(
          GRAPH_SHOW_UNKNOWN_TARGET_ENABLED_SETTING
        );
        const { nodesLimit, showUnknownTarget = showUnknownTargetSetting } = request.body;

        try {
          const resp = await getGraphV1({
            services: {
              logger: cspContext.logger,
              esClient: cspContext.esClient,
            },
            query: {
              originEventIds,
              indexPatterns,
              spaceId,
              start,
              end,
              esQuery,
              entityIds,
              pinnedIds,
              projectRouting,
            },
            showUnknownTarget,
            nodesLimit,
            integrationRuntimeEvalsEnabled,
            // Entity resolution (resolution group risk) requires Enterprise, above the graph's Platinum.
            hasEntityResolutionLicense: license.hasAtLeast('enterprise'),
          });

          return response.ok({ body: resp });
        } catch (err) {
          const error = transformError(err);
          cspContext.logger.error(`Failed to fetch graph ${err}`);
          cspContext.logger.error(err);
          return response.customError({
            body: { message: error.message },
            statusCode: error.statusCode,
          });
        }
      }
    );
