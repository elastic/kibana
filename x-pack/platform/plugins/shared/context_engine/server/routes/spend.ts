/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter, KibanaRequest, KibanaResponseFactory, Logger } from '@kbn/core/server';
import type { RouteSecurity } from '@kbn/core-http-server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import type { AiIndexSpendResponse, SpaceSpendResponse } from '../../common/spend';
import {
  AI_INDEX_INTERNAL_API_VERSION,
  AI_INDEX_SPEND_PATH,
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
  canReadWorkflows,
  canReadManagedWorkflows,
}: {
  router: IRouter;
  logger: Logger;
  getSpendService: () => SpendServiceApi;
  getSpaces: () => Promise<SpacesPluginStart | undefined>;
  /** Resolves to `undefined` without workflows management. */
  getWorkflowsManagement: () => Promise<ReadWorkflowsApi | undefined>;
  /** Whether the request holds the Workflows read privilege in the space. */
  canReadWorkflows: (request: KibanaRequest, spaceId: string) => Promise<boolean>;
  /** Whether the request also holds the privilege to read managed workflows in the space. */
  canReadManagedWorkflows: (request: KibanaRequest, spaceId: string) => Promise<boolean>;
}) => {
  router.versioned
    .get({
      path: SPACE_SPEND_PATH,
      security: READ_SECURITY,
      access: 'internal',
      summary: 'Get Context Engine AI spend for the space',
      description:
        'Returns month-to-date AI spend of automation runs, for the space and each AI index.',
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
      security: READ_SECURITY,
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
          const authorized = await authorizeWorkflowSpend(spend, async (workflowIds) => {
            const workflowsManagement = await getWorkflowsManagement();
            if (!workflowsManagement || !(await canReadWorkflows(request, spaceId))) {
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
              !readable.some(({ managed }) => managed) ||
              (await canReadManagedWorkflows(request, spaceId));
            return new Map(
              readable
                .filter(({ managed }) => !managed || canReadManaged)
                .map(({ id, name }) => [id, name])
            );
          });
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
