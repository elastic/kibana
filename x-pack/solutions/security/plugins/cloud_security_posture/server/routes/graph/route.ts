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
import type { KibanaRequest } from '@kbn/core/server';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { transformError } from '@kbn/securitysolution-es-utils';
import type { GraphRequest } from '@kbn/cloud-security-posture-common/types/graph/v1';
import {
  GRAPH_ROUTE_PATH,
  GRAPH_RUNTIME_EVALUATIONS_ENABLED_SETTING,
  GRAPH_SHOW_UNKNOWN_TARGET_ENABLED_SETTING,
} from '../../../common/constants';
import type { CspApiRequestHandlerContext, CspRequestHandlerContext, CspRouter } from '../../types';
import { getGraph as getGraphV1 } from './v1';
import { fetchEntityAiSummary } from './fetch_entity_ai_summary';
import type { AiSummaryReader } from './types';

// Reading a persisted entity AI summary is an Entity Analytics capability: both API privileges
// that guard the entity details AI summary routes are required.
const AI_SUMMARY_API_PRIVILEGES = [
  'securitySolution',
  'securitySolution-entity-analytics',
] as const;
const AI_SUMMARY_MINIMUM_LICENSE = 'enterprise';

const hasEntityAnalyticsPrivilege = async (
  { security, logger }: CspApiRequestHandlerContext,
  request: KibanaRequest
): Promise<boolean> => {
  try {
    const { hasAllRequested } = await security.authz.checkPrivilegesDynamicallyWithRequest(request)(
      {
        kibana: AI_SUMMARY_API_PRIVILEGES.map((privilege) =>
          security.authz.actions.api.get(privilege)
        ),
      }
    );
    return hasAllRequested;
  } catch (error) {
    logger.warn(`Failed to check the entity analytics privilege: ${error.message}`);
    return false;
  }
};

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

        const { entityViewMode = 'single', includeOriginDetails = false } = request.body;
        // The graph is opened either from an entity (origin entity) or from an event (origin events,
        // whose actor entities get the summary).
        const hasOriginEntity = entityIds?.some(({ isOrigin }) => isOrigin) ?? false;
        const hasOriginEvents = (originEventIds?.length ?? 0) > 0;
        // Without includeOriginDetails the caller did not ask for a summary: nothing is checked or
        // read. The privilege check starts here and is awaited only before the graph is fetched, so
        // it runs alongside the ui settings reads. It never rejects: a failing check only means no
        // summary.
        const canReadAiSummaryPromise =
          includeOriginDetails &&
          (hasOriginEntity || hasOriginEvents) &&
          license.hasAtLeast(AI_SUMMARY_MINIMUM_LICENSE)
            ? hasEntityAnalyticsPrivilege(cspContext, request)
            : Promise.resolve(false);

        const coreContext = await context.core;
        const integrationRuntimeEvalsEnabled = await coreContext.uiSettings.client.get<boolean>(
          GRAPH_RUNTIME_EVALUATIONS_ENABLED_SETTING
        );
        const showUnknownTargetSetting = await coreContext.uiSettings.client.get<boolean>(
          GRAPH_SHOW_UNKNOWN_TARGET_ENABLED_SETTING
        );
        const { nodesLimit, showUnknownTarget = showUnknownTargetSetting } = request.body;

        const canReadAiSummary = await canReadAiSummaryPromise;
        // Read as the current user so their own metadata index privileges apply.
        const metadataClient = canReadAiSummary
          ? cspContext.entityStore.createEntityMetadataClient(
              cspContext.esClient.asCurrentUser,
              spaceId ?? DEFAULT_SPACE_ID
            )
          : undefined;
        const aiSummaryReader: AiSummaryReader | undefined = metadataClient
          ? (entityId) =>
              fetchEntityAiSummary({
                metadataClient,
                logger: cspContext.logger,
                entityId,
                mode: entityViewMode,
              })
          : undefined;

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
            isResolvedMode: entityViewMode === 'resolved' && license.hasAtLeast('enterprise'),
            includeOriginDetails,
            aiSummaryReader,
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
