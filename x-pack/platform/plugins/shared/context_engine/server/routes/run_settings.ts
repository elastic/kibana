/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  IRouter,
  KibanaRequest,
  KibanaResponseFactory,
  Logger,
  RequestHandler,
} from '@kbn/core/server';
import type { RouteSecurity } from '@kbn/core-http-server';
import { isResponseError } from '@kbn/es-errors';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import { WorkflowsManagementOperationPrivileges } from '@kbn/workflows';
import {
  AI_INDEX_INTERNAL_API_VERSION,
  AI_INDEX_RUN_SETTINGS_PATH,
  AI_INDEX_RUN_SETTINGS_PAUSE_PATH,
  AI_INDEX_RUN_SETTINGS_RESUME_PATH,
  AI_INDEX_RUN_SETTINGS_WORKFLOW_PATH,
} from '../../common/constants';
import { apiPrivileges } from '../../common/features';
import { AiIndexNotFoundError } from '../ai_indices/errors';
import {
  RunSettingsValidationError,
  RunSettingsWorkflowNotFoundError,
} from '../run_settings/errors';
import type { RunSettingsService } from '../run_settings/service';
import type { WorkflowsAccess } from '../run_settings/workflow_state';
import { AiIndexAuditAction, aiIndexAuditEvent } from '../audit/audit_events';
import { formatErrorMessage } from '../utils/format_es_error';
import { resolveSpaceId } from '../utils/resolve_space_id';
import { aiIndexIdParamsSchema } from './schemas/ai_indices_schema';
import {
  putRunSettingsBodySchema,
  putRunSettingsQuerySchema,
  putRunSettingsWorkflowBodySchema,
  runSettingsWorkflowParamsSchema,
} from './schemas/run_settings_schema';
import { withContextEngineFeatureFlag } from './with_feature_flag';

const READ_SECURITY: RouteSecurity = {
  authz: {
    requiredPrivileges: [apiPrivileges.readContextEngine],
    // Reading the workflows of the AI index decides what is shown as paused or invalid.
    extendedPrivileges: [...WorkflowsManagementOperationPrivileges.readManaged],
  },
};

/**
 * Every write acts on the workflows as the caller, so it needs the privilege to update them. The
 * route is denied without it and nothing changes.
 */
export const RUN_SETTINGS_WRITE_SECURITY: RouteSecurity = {
  authz: {
    requiredPrivileges: [
      apiPrivileges.writeContextEngine,
      ...WorkflowsManagementOperationPrivileges.update,
    ],
    extendedPrivileges: [...WorkflowsManagementOperationPrivileges.readManaged],
  },
};

/**
 * What the caller may read of the workflows, from the single check route authorization made. The
 * response leaves out the workflows it may not read.
 */
const workflowsAccessOf = (request: KibanaRequest): WorkflowsAccess => {
  const has = (privileges: readonly string[]) =>
    privileges.every((privilege) => request.authzResult?.[privilege] === true);
  return {
    read: has(WorkflowsManagementOperationPrivileges.read),
    readManaged: has(WorkflowsManagementOperationPrivileges.readManaged),
  };
};

const handleRunSettingsError = (
  error: unknown,
  response: KibanaResponseFactory,
  logger: Logger
) => {
  if (error instanceof RunSettingsValidationError) {
    return response.badRequest({ body: { message: error.message } });
  }
  if (error instanceof AiIndexNotFoundError || error instanceof RunSettingsWorkflowNotFoundError) {
    return response.notFound({ body: { message: error.message } });
  }
  logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  const statusCode = isResponseError(error) ? (error.statusCode ?? 500) : 500;
  return response.customError({ statusCode, body: { message: formatErrorMessage(error) } });
};

/** The caller's name, recorded as who paused or resumed. */
export const userNameOf = async (ctx: Parameters<RequestHandler>[0]): Promise<string> => {
  const { security } = await ctx.core;
  return security.authc.getCurrentUser()?.username ?? 'unknown';
};

export const registerRunSettingsRoutes = ({
  router,
  logger,
  getRunSettingsService,
  getSpaces,
  isMemoryEnabled,
}: {
  router: IRouter;
  logger: Logger;
  getRunSettingsService: () => RunSettingsService;
  getSpaces: () => Promise<SpacesPluginStart | undefined>;
  isMemoryEnabled: (request: KibanaRequest) => Promise<boolean>;
}) => {
  router.versioned
    .get({
      path: AI_INDEX_RUN_SETTINGS_PATH,
      security: READ_SECURITY,
      access: 'internal',
      summary: 'Get the run settings of an AI Index',
      description:
        'Returns the budget, the Customize settings, the pause state and the automations of an AI Index.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: { request: { params: aiIndexIdParamsSchema } },
      },
      withContextEngineFeatureFlag(async (_ctx, request, response) => {
        const { aiIndexId } = request.params;
        const spaceId = resolveSpaceId(await getSpaces(), request);
        try {
          const body = await getRunSettingsService().get({
            aiIndexId,
            spaceId,
            request,
            access: workflowsAccessOf(request),
            memoryEnabled: await isMemoryEnabled(request),
          });
          return response.ok({ body });
        } catch (error) {
          return handleRunSettingsError(error, response, logger);
        }
      })
    );

  router.versioned
    .put({
      path: AI_INDEX_RUN_SETTINGS_PATH,
      security: RUN_SETTINGS_WRITE_SECURITY,
      access: 'internal',
      summary: 'Change the run settings of an AI Index',
      description:
        'Writes the budget and Customize settings of an AI Index and applies them to its workflows. With `dry_run`, returns what the budget would overwrite and changes nothing.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: {
            params: aiIndexIdParamsSchema,
            query: putRunSettingsQuerySchema,
            body: putRunSettingsBodySchema,
          },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const auditLogger = (await ctx.core).security.audit.logger;
        const { aiIndexId } = request.params;
        const spaceId = resolveSpaceId(await getSpaces(), request);
        const memoryEnabled = await isMemoryEnabled(request);
        const isDryRun = request.query.dry_run === true;
        try {
          const service = getRunSettingsService();
          const params = {
            aiIndexId,
            spaceId,
            request,
            access: workflowsAccessOf(request),
            body: request.body,
            memoryEnabled,
          };
          if (isDryRun) {
            return response.ok({ body: await service.dryRun(params) });
          }
          const body = await service.put(params);
          auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.UPDATE, id: aiIndexId }));
          return response.ok({ body });
        } catch (error) {
          if (!isDryRun) {
            auditLogger.log(
              aiIndexAuditEvent({ action: AiIndexAuditAction.UPDATE, id: aiIndexId, error })
            );
          }
          return handleRunSettingsError(error, response, logger);
        }
      })
    );

  const registerSwitch = (
    path: string,
    action: 'pause' | 'resume',
    summary: string,
    description: string
  ) =>
    router.versioned
      .post({
        path,
        security: RUN_SETTINGS_WRITE_SECURITY,
        access: 'internal',
        summary,
        description,
      })
      .addVersion(
        {
          version: AI_INDEX_INTERNAL_API_VERSION,
          validate: { request: { params: aiIndexIdParamsSchema } },
        },
        withContextEngineFeatureFlag(async (ctx, request, response) => {
          const auditLogger = (await ctx.core).security.audit.logger;
          const { aiIndexId } = request.params;
          const spaceId = resolveSpaceId(await getSpaces(), request);
          try {
            const body = await getRunSettingsService()[action]({
              aiIndexId,
              spaceId,
              request,
              access: workflowsAccessOf(request),
              userName: await userNameOf(ctx),
              memoryEnabled: await isMemoryEnabled(request),
            });
            auditLogger.log(
              aiIndexAuditEvent({ action: AiIndexAuditAction.UPDATE, id: aiIndexId })
            );
            return response.ok({ body });
          } catch (error) {
            auditLogger.log(
              aiIndexAuditEvent({ action: AiIndexAuditAction.UPDATE, id: aiIndexId, error })
            );
            return handleRunSettingsError(error, response, logger);
          }
        })
      );

  registerSwitch(
    AI_INDEX_RUN_SETTINGS_PAUSE_PATH,
    'pause',
    'Pause every automation of an AI Index',
    'Turns Run automations off: disables every automation of the AI Index without uninstalling it and records who paused it.'
  );
  registerSwitch(
    AI_INDEX_RUN_SETTINGS_RESUME_PATH,
    'resume',
    'Resume the automations of an AI Index',
    'Turns Run automations on and restores each automation to what it was before the pause. Automations run as the caller afterwards. On an AI Index that is not paused, enables the automations disabled outside this page.'
  );

  router.versioned
    .put({
      path: AI_INDEX_RUN_SETTINGS_WORKFLOW_PATH,
      security: RUN_SETTINGS_WRITE_SECURITY,
      access: 'internal',
      summary: 'Change the schedule of one automation of an AI Index',
      description:
        'Sets how often one automation runs. A managed automation then reads as edited and the budget as Custom.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: {
            params: runSettingsWorkflowParamsSchema,
            body: putRunSettingsWorkflowBodySchema,
          },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const auditLogger = (await ctx.core).security.audit.logger;
        const { aiIndexId, workflowId } = request.params;
        const spaceId = resolveSpaceId(await getSpaces(), request);
        try {
          const body = await getRunSettingsService().setWorkflowSchedule({
            aiIndexId,
            spaceId,
            request,
            access: workflowsAccessOf(request),
            workflowId,
            interval: request.body.interval,
            memoryEnabled: await isMemoryEnabled(request),
          });
          auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.UPDATE, id: aiIndexId }));
          return response.ok({ body });
        } catch (error) {
          auditLogger.log(
            aiIndexAuditEvent({ action: AiIndexAuditAction.UPDATE, id: aiIndexId, error })
          );
          return handleRunSettingsError(error, response, logger);
        }
      })
    );
};
