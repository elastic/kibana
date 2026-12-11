/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter, KibanaRequest, KibanaResponseFactory, Logger } from '@kbn/core/server';
import type { RouteSecurity } from '@kbn/core-http-server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import { WorkflowsManagementOperationPrivileges } from '@kbn/workflows';
import type { AiIndexSpendResponse, SpaceSpendResponse } from '../../common/spend';
import {
  AI_INDEX_INTERNAL_API_VERSION,
  AI_INDEX_SPEND_PATH,
  MAX_AI_INDICES,
  SPACE_SPEND_PATH,
} from '../../common/constants';
import { apiPrivileges } from '../../common/features';
import { AiIndexNotFoundError } from '../ai_indices/errors';
import type { ReadWorkflowsApi } from '../types';
import type { SpendServiceApi } from '../spend';
import { authorizeWorkflowSpend } from '../spend/authorize_workflow_spend';
import { isTokenUsageDashboardReadable } from '../spend/token_usage_dashboard';
import { formatErrorMessage } from '../utils/format_es_error';
import { resolveSpaceId } from '../utils/resolve_space_id';
import { aiIndexIdParamsSchema } from './schemas/ai_indices_schema';
import { withContextEngineFeatureFlag } from './with_feature_flag';

const READ_SECURITY: RouteSecurity = {
  authz: { requiredPrivileges: [apiPrivileges.readContextEngine] },
};

/**
 * Reading managed workflows (which includes reading workflows) is declared as an extended
 * privilege: it is evaluated with the request's other privileges, never denies the route, and is
 * read from `request.authzResult`.
 */
const AI_INDEX_SPEND_SECURITY: RouteSecurity = {
  authz: {
    requiredPrivileges: [apiPrivileges.readContextEngine],
    extendedPrivileges: [...WorkflowsManagementOperationPrivileges.readManaged],
  },
};

/**
 * Both privilege decisions come from the single check the route authorization already made, and
 * both need an affirmative result: without one nothing is known about the caller's privileges.
 */
const canReadWorkflows = (request: KibanaRequest): boolean =>
  WorkflowsManagementOperationPrivileges.read.every(
    (privilege) => request.authzResult?.[privilege] === true
  );

const canReadManagedWorkflows = (request: KibanaRequest): boolean =>
  WorkflowsManagementOperationPrivileges.readManaged.every(
    (privilege) => request.authzResult?.[privilege] === true
  );

const handleSpendError = (error: unknown, response: KibanaResponseFactory, logger: Logger) => {
  if (error instanceof AiIndexNotFoundError) {
    return response.notFound({ body: { message: error.message } });
  }
  logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  return response.customError({ statusCode: 500, body: { message: formatErrorMessage(error) } });
};

export const registerSpendRoutes = ({
  router,
  logger,
  getSpendService,
  getSpaces,
  getWorkflowsManagement,
}: {
  router: IRouter;
  logger: Logger;
  getSpendService: () => SpendServiceApi;
  getSpaces: () => Promise<SpacesPluginStart | undefined>;
  /** Resolves to `undefined` without workflows management. */
  getWorkflowsManagement: () => Promise<ReadWorkflowsApi | undefined>;
}) => {
  router.versioned
    .get({
      path: SPACE_SPEND_PATH,
      security: READ_SECURITY,
      access: 'internal',
      summary: 'Get Context Engine AI spend for the space',
      description: `Returns month-to-date AI spend of automation runs, for the space and each AI index. The first ${MAX_AI_INDICES} AI indices of the space by id are attributed; the spend of any that follow them is in neither the per-index list nor the space total. The per-AI-index route reports an AI index whatever its position.`,
    })
    .addVersion(
      { version: AI_INDEX_INTERNAL_API_VERSION, validate: false },
      withContextEngineFeatureFlag(async (_ctx, request, response) => {
        const spaceId = resolveSpaceId(await getSpaces(), request);
        try {
          const body: SpaceSpendResponse = await getSpendService().getSpaceSpend(spaceId);
          return response.ok({ body });
        } catch (error) {
          return handleSpendError(error, response, logger);
        }
      })
    );

  router.versioned
    .get({
      path: AI_INDEX_SPEND_PATH,
      security: AI_INDEX_SPEND_SECURITY,
      access: 'internal',
      summary: 'Get the AI spend of an AI Index',
      description:
        'Returns the month-to-date AI spend of an AI Index, in total and per automation workflow.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: { request: { params: aiIndexIdParamsSchema } },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const spaceId = resolveSpaceId(await getSpaces(), request);
        try {
          const { savedObjects } = await ctx.core;
          // Not part of the cached space usage, since the answer depends on the user.
          const [spend, tokenUsageDashboardReadable] = await Promise.all([
            getSpendService().getAiIndexSpend(spaceId, request.params.aiIndexId),
            isTokenUsageDashboardReadable(savedObjects.client),
          ]);
          // Per caller, so outside the cached space usage. Workflows the caller cannot read are
          // folded into one total: all of them without the Workflows read privilege, and the managed ones
          // without the privilege to read managed workflows.
          const authorized = await authorizeWorkflowSpend(
            spend,
            async (workflowIds) => {
              const workflowsManagement = await getWorkflowsManagement();
              if (!workflowsManagement || !canReadWorkflows(request)) {
                return new Map();
              }
              // Deleted workflows are included, so a removed and deleted automation keeps its row.
              const readable = await workflowsManagement.getWorkflowsSourceByIds(
                workflowIds,
                spaceId,
                ['id', 'name', 'managed'],
                request,
                { includeDeleted: true }
              );
              // Managed (for example dreaming) workflows need their own privilege on top.
              const canReadManaged =
                !readable.some(({ managed }) => managed) || canReadManagedWorkflows(request);
              return new Map(
                readable
                  .filter(({ managed }) => !managed || canReadManaged)
                  .map(({ id, name }) => [id, name])
              );
            },
            logger
          );
          const body: AiIndexSpendResponse = {
            ...spend,
            ...authorized,
            token_usage_dashboard_readable: tokenUsageDashboardReadable,
          };
          return response.ok({ body });
        } catch (error) {
          return handleSpendError(error, response, logger);
        }
      })
    );
};
