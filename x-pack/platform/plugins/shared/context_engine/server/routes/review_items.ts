/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter, KibanaRequest, Logger } from '@kbn/core/server';
import type { RouteSecurity } from '@kbn/core-http-server';
import type { AuditEvent } from '@kbn/core-security-server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import {
  AI_INDEX_INTERNAL_API_VERSION,
  AI_INDEX_REVIEW_ITEMS_PATH,
  AI_INDEX_REVIEW_ITEMS_RESOLVE_PATH,
} from '../../common/constants';
import { apiPrivileges } from '../../common/features';
import type {
  ListReviewItemsResponse,
  ResolveReviewItemsResponse,
  ReviewItemResolutionResult,
} from '../../common/http_api/review_items';
import { buildKiApiWriter } from '../ai_indices/ki_write';
import type { AiIndexService } from '../ai_indices/service';
import { AiIndexAuditAction, kiAuditEvent } from '../audit/audit_events';
import { createMaintenanceReader } from '../maintenance/reader';
import { resolveReviewItems } from '../maintenance/resolve_review_items';
import { listReviewItems } from '../maintenance/review_items';
import { MEMORY_DISABLED_MESSAGE } from '../session_memory_client/errors';
import type { SessionMemoryService } from '../session_memory/types';
import { resolveSpaceId } from '../utils/resolve_space_id';
import { READ_SECURITY, handleReadError } from './ai_indices';
import { aiIndexIdParamsSchema } from './schemas/ai_indices_schema';
import {
  listReviewItemsQuerySchema,
  resolveReviewItemsBodySchema,
} from './schemas/review_items_schema';
import { withContextEngineFeatureFlag } from './with_feature_flag';

const WRITE_SECURITY: RouteSecurity = {
  authz: { requiredPrivileges: [apiPrivileges.writeContextEngine] },
};

const auditEventsOf = (
  aiIndexId: string,
  {
    id,
    status,
    reason,
    kept_id: keptId,
    tombstoned_ids: tombstonedIds = [],
  }: ReviewItemResolutionResult
): AuditEvent[] => [
  ...(keptId !== undefined
    ? [kiAuditEvent({ action: AiIndexAuditAction.KI_UPDATE, aiIndexId, kiId: keptId })]
    : []),
  ...[...tombstonedIds, ...(status === 'resolved' || status === 'dismissed' ? [id] : [])].map(
    (kiId) => kiAuditEvent({ action: AiIndexAuditAction.KI_DELETE, aiIndexId, kiId })
  ),
  ...(status === 'failed'
    ? [
        kiAuditEvent({
          action: AiIndexAuditAction.KI_UPDATE,
          aiIndexId,
          kiId: id,
          error: new Error(reason),
        }),
      ]
    : []),
];

/** Registers the internal routes that list and resolve the changes maintenance left for a person. */
export const registerReviewItemRoutes = ({
  router,
  logger,
  getAiIndexService,
  getSessionMemoryService,
  isMemoryEnabled,
  getSpaces,
}: {
  router: IRouter;
  logger: Logger;
  getAiIndexService: () => AiIndexService;
  getSessionMemoryService: () => Promise<SessionMemoryService>;
  isMemoryEnabled: (request: KibanaRequest) => Promise<boolean>;
  getSpaces: () => Promise<SpacesPluginStart | undefined>;
}) => {
  router.versioned
    .get({
      path: AI_INDEX_REVIEW_ITEMS_PATH,
      security: READ_SECURITY,
      access: 'internal',
      summary: 'List the review items of an AI Index',
      description:
        'Returns the changes memory maintenance left for a person to decide, each with its proposal and its facts or entities as they are now. Returns a 404 response while the global memory setting is off.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: { params: aiIndexIdParamsSchema, query: listReviewItemsQuerySchema },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        if (!(await isMemoryEnabled(request))) {
          return response.notFound({ body: { message: MEMORY_DISABLED_MESSAGE } });
        }
        const { aiIndexId } = request.params;
        const { size, after } = request.query;
        const spaceId = resolveSpaceId(await getSpaces(), request);
        try {
          const { dest } = await getAiIndexService().get(aiIndexId, spaceId);
          const reader = createMaintenanceReader({
            esClient: (await ctx.core).elasticsearch.client.asCurrentUser,
            dest,
            spaceId,
            aiIndexId,
            sessionMemoryService: await getSessionMemoryService(),
          });
          const body: ListReviewItemsResponse = await listReviewItems({
            reader,
            spaceId,
            size,
            after,
          });
          return response.ok({ body });
        } catch (error) {
          return handleReadError(error, response, logger);
        }
      })
    );

  router.versioned
    .post({
      path: AI_INDEX_REVIEW_ITEMS_RESOLVE_PATH,
      security: WRITE_SECURITY,
      access: 'internal',
      summary: 'Resolve review items of an AI Index',
      description:
        'Applies what a person decided for each review item and deletes it. Returns one result per review item, in request order: one that cannot be resolved does not stop the rest. Returns a 404 response while the global memory setting is off.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: { params: aiIndexIdParamsSchema, body: resolveReviewItemsBodySchema },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        if (!(await isMemoryEnabled(request))) {
          return response.notFound({ body: { message: MEMORY_DISABLED_MESSAGE } });
        }
        const { security, elasticsearch } = await ctx.core;
        const auditLogger = security.audit.logger;
        const { aiIndexId } = request.params;
        const spaceId = resolveSpaceId(await getSpaces(), request);
        try {
          const { dest } = await getAiIndexService().get(aiIndexId, spaceId);
          const esClient = elasticsearch.client.asCurrentUser;
          const results = await resolveReviewItems(
            {
              esClient,
              reader: createMaintenanceReader({
                esClient,
                dest,
                spaceId,
                aiIndexId,
                sessionMemoryService: await getSessionMemoryService(),
              }),
              aiIndexId,
              dest,
              spaceId,
              writer: buildKiApiWriter('review', spaceId),
            },
            request.body.items
          );
          for (const event of results.flatMap((result) => auditEventsOf(aiIndexId, result))) {
            auditLogger.log(event);
          }
          const body: ResolveReviewItemsResponse = { results };
          return response.ok({ body });
        } catch (error) {
          return handleReadError(error, response, logger);
        }
      })
    );
};
