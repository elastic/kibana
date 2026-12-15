/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type {
  IRouter,
  KibanaRequest,
  KibanaResponseFactory,
  Logger,
  RouteSecurity,
} from '@kbn/core/server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import {
  AI_INDEX_INTERNAL_API_VERSION,
  AI_INDEX_REVIEW_ITEMS_PATH,
  AI_INDEX_REVIEW_ITEM_PATH,
  AI_INDEX_REVIEW_ITEM_RESOLVE_PATH,
} from '../../common/constants';
import { apiPrivileges } from '../../common/features';
import type {
  ListReviewItemsResponse,
  ResolveReviewItemResponse,
  ReviewItemOutcomeResponse,
} from '../../common/http_api/review_items';
import { MAX_KI_ID_LENGTH } from '../../common/step_types/ki';
import type { AiIndexService } from '../ai_indices/service';
import { AiIndexAuditAction, aiIndexAuditEvent } from '../audit/audit_events';
import { createMaintenanceReader } from '../maintenance/reader';
import {
  getReviewItemOutcome,
  listReviewItems,
  resolveReviewItem,
  type ReviewQueueContext,
} from '../maintenance/review_queue';
import {
  ProposalsError,
  type ProposalsErrorReason,
  type ProposalsProvider,
} from '../proposals/provider';
import { MEMORY_DISABLED_MESSAGE } from '../session_memory_client/errors';
import type { SessionMemoryService } from '../session_memory/types';
import { resolveSpaceId } from '../utils/resolve_space_id';
import { handleAiIndexError, handleReadError } from './ai_indices';
import { aiIndexIdParamsSchema, aiIndexIdSchema } from './schemas/ai_indices_schema';
import { withContextEngineFeatureFlag } from './with_feature_flag';

const MAX_REVIEW_ITEM_ID_LENGTH = 256;
const PROPOSALS_UNAVAILABLE_MESSAGE = 'Review items need Proposed Actions, which is not available.';

/** The proposals privileges are enforced by the proposals provider, as the user behind the request. */
const READ_SECURITY: RouteSecurity = {
  authz: { requiredPrivileges: [apiPrivileges.readContextEngine] },
};

const WRITE_SECURITY: RouteSecurity = {
  authz: { requiredPrivileges: [apiPrivileges.writeContextEngine] },
};

const STATUS_CODES: Readonly<Record<ProposalsErrorReason, number>> = {
  invalid: 400,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
};

const reviewItemParamsSchema = schema.object({
  aiIndexId: aiIndexIdSchema,
  reviewItemId: schema.string({ minLength: 1, maxLength: MAX_REVIEW_ITEM_ID_LENGTH }),
});

const resolveBodySchema = schema.object({
  keep_id: schema.string({ minLength: 1, maxLength: MAX_KI_ID_LENGTH }),
});

const refusalOf = (error: unknown, response: KibanaResponseFactory) =>
  error instanceof ProposalsError
    ? response.customError({
        statusCode: STATUS_CODES[error.reason],
        body: { message: error.message },
      })
    : undefined;

/** Registers the routes behind the Review items tab of an AI index. */
export const registerReviewItemRoutes = ({
  router,
  logger,
  getAiIndexService,
  getProposalsProvider,
  getSessionMemoryService,
  getSpaces,
  isMemoryEnabled,
}: {
  router: IRouter;
  logger: Logger;
  getAiIndexService: () => Pick<AiIndexService, 'get'>;
  getProposalsProvider: () => ProposalsProvider | undefined;
  getSessionMemoryService: () => Promise<SessionMemoryService>;
  getSpaces: () => Promise<SpacesPluginStart | undefined>;
  isMemoryEnabled: (request: KibanaRequest) => Promise<boolean>;
}) => {
  /** The review queue of an AI index of the space, or why there is none. */
  const reviewQueueOf = async (
    request: KibanaRequest,
    aiIndexId: string
  ): Promise<ReviewQueueContext | string> => {
    if (!(await isMemoryEnabled(request))) {
      return MEMORY_DISABLED_MESSAGE;
    }
    const provider = getProposalsProvider();
    return provider
      ? { provider, aiIndexId, spaceId: resolveSpaceId(await getSpaces(), request), request }
      : PROPOSALS_UNAVAILABLE_MESSAGE;
  };

  router.versioned
    .get({
      path: AI_INDEX_REVIEW_ITEMS_PATH,
      security: READ_SECURITY,
      access: 'internal',
      summary: 'List the review items of an AI Index',
      description:
        'Returns the changed values and conflicts memory maintenance left for a person, with the facts as they are stored now.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: { request: { params: aiIndexIdParamsSchema } },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const { aiIndexId } = request.params;
        const queue = await reviewQueueOf(request, aiIndexId);
        if (typeof queue === 'string') {
          return response.notFound({ body: { message: queue } });
        }
        try {
          const { dest } = await getAiIndexService().get(aiIndexId, queue.spaceId);
          const body: ListReviewItemsResponse = await listReviewItems(
            queue,
            createMaintenanceReader({
              esClient: (await ctx.core).elasticsearch.client.asCurrentUser,
              dest,
              spaceId: queue.spaceId,
              aiIndexId,
              sessionMemoryService: await getSessionMemoryService(),
            })
          );
          return response.ok({ body });
        } catch (error) {
          return refusalOf(error, response) ?? handleReadError(error, response, logger);
        }
      })
    );

  router.versioned
    .get({
      path: AI_INDEX_REVIEW_ITEM_PATH,
      security: READ_SECURITY,
      access: 'internal',
      summary: 'Get where a review item stands',
      description:
        'Returns whether a review item still waits for a person, is being resolved, was resolved, or failed.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: { request: { params: reviewItemParamsSchema } },
      },
      withContextEngineFeatureFlag(async (_ctx, request, response) => {
        const { aiIndexId, reviewItemId } = request.params;
        const queue = await reviewQueueOf(request, aiIndexId);
        if (typeof queue === 'string') {
          return response.notFound({ body: { message: queue } });
        }
        try {
          await getAiIndexService().get(aiIndexId, queue.spaceId);
          const body: ReviewItemOutcomeResponse | undefined = await getReviewItemOutcome(
            queue,
            reviewItemId
          );
          return body
            ? response.ok({ body })
            : response.notFound({
                body: { message: `AI index '${aiIndexId}' has no review item '${reviewItemId}'` },
              });
        } catch (error) {
          return refusalOf(error, response) ?? handleReadError(error, response, logger);
        }
      })
    );

  router.versioned
    .post({
      path: AI_INDEX_REVIEW_ITEM_RESOLVE_PATH,
      security: WRITE_SECURITY,
      access: 'internal',
      summary: 'Resolve a review item',
      description:
        'Keeps the picked fact of a review item and removes the other, as the calling user. The change runs in the background: read the review item to see how it ended.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: { request: { params: reviewItemParamsSchema, body: resolveBodySchema } },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const { aiIndexId, reviewItemId } = request.params;
        const queue = await reviewQueueOf(request, aiIndexId);
        if (typeof queue === 'string') {
          return response.notFound({ body: { message: queue } });
        }
        const auditLogger = (await ctx.core).security.audit.logger;
        try {
          await getAiIndexService().get(aiIndexId, queue.spaceId);
          const body: ResolveReviewItemResponse = await resolveReviewItem(
            queue,
            reviewItemId,
            request.body.keep_id
          );
          auditLogger.log(
            aiIndexAuditEvent({
              action: AiIndexAuditAction.REVIEW_ITEM_RESOLVE,
              id: aiIndexId,
              outcome: 'unknown',
            })
          );
          return response.ok({ body });
        } catch (error) {
          auditLogger.log(
            aiIndexAuditEvent({
              action: AiIndexAuditAction.REVIEW_ITEM_RESOLVE,
              id: aiIndexId,
              error,
            })
          );
          return refusalOf(error, response) ?? handleAiIndexError(error, response, logger);
        }
      })
    );
};
