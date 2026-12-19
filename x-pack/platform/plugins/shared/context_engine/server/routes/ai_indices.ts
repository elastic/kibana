/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import path from 'node:path';
import type { PluginStartContract as ActionsPluginStart } from '@kbn/actions-plugin/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type {
  ElasticsearchClient,
  IRouter,
  KibanaRequest,
  KibanaResponseFactory,
  Logger,
} from '@kbn/core/server';
import type { RouteSecurity } from '@kbn/core-http-server';
import { isResponseError } from '@kbn/es-errors';
import type { WorkflowsManagementApiActions } from '@kbn/workflows';
import { WorkflowsManagementOperationPrivileges } from '@kbn/workflows';
import type { DeleteWorkflowsApi } from '../types';
import {
  AI_INDEX_API_VERSION,
  AI_INDEX_INTERNAL_API_VERSION,
  MAX_AI_INDEX_DESCRIBE_FIELDS,
  MAX_AI_INDEX_QUERY_LIMIT,
  MAX_AI_INDICES,
  AI_INDEX_BY_ID_PATH,
  AI_INDEX_DESCRIBE_PATH,
  AI_INDEX_DREAMING_PATH,
  DREAMING_TEMPLATES_PATH,
  AI_INDEX_DREAMING_RUN_PATH,
  AI_INDEX_FEEDBACK_ANALYSIS_PATH,
  AI_INDEX_KI_BY_ID_PATH,
  AI_INDEX_KI_CONNECTIONS_PATH,
  AI_INDEX_KI_HISTOGRAM_PATH,
  AI_INDEX_KI_RESTORE_PATH,
  AI_INDEX_KI_LIST_PATH,
  AI_INDEX_KI_TYPE_COUNTS_PATH,
  AI_INDEX_PATH,
  AI_INDEX_QUERY_PATH,
} from '../../common/constants';
import type {
  AiIndexHttpItem,
  AiIndexItem,
  AiIndexSaveWarning,
  CreateAiIndexResponse,
  DeleteAiIndexResponse,
  GetAiIndexResponse,
  ListAiIndexResponse,
  PutAiIndexFeedbackAnalysisResponse,
  PutAiIndexResponse,
  QueryAiIndicesResponse,
} from '../../common/http_api/ai_indices';
import type {
  DeleteKiResponse,
  GetKiResponse,
  KiHistogramResponse,
  ListKiConnectionsResponse,
  ListKiTypeCountsResponse,
  ListKisResponse,
  RestoreKiResponse,
  UpdateKiResponse,
} from '../../common/http_api/knowledge_indicators';
import {
  DREAMING_DISABLED,
  type GetAiIndexDreamingResponse,
  type RunAiIndexDreamingResponse,
} from '../../common/dreaming';
import type { ListDreamingTemplatesResponse } from '../../common/dreaming_templates';
import { DreamingNotSetUpError } from '../dreaming/dreaming_not_set_up_error';
import { DreamingRunNothingStartedError } from '../dreaming/dreaming_run_nothing_started_error';
import type { DreamingScheduleService } from '../dreaming/schedule';
import { apiPrivileges } from '../../common/features';
import {
  InvalidAiIndexDestError,
  AiIndexConflictError,
  AiIndexDescribeResponseTooLargeError,
  AiIndexManagedError,
  AiIndexNotFoundError,
  AiIndexNotReadableError,
  AiIndexAlreadyExistsError,
  AiIndexIdConflictError,
  AiIndexQueryResponseTooLargeError,
  InvalidAiIndexQueryError,
  InvalidConnectorSourceError,
  InvalidEsqlSourceError,
  InvalidAiIndexTraceError,
  KiConflictError,
  KiDeletedError,
  KiNotFoundError,
  KiValidationError,
} from '../ai_indices/errors';
import type { AiIndexDataReadServiceApi } from '../ai_indices/data_read_service';
import type { AiIndexService } from '../ai_indices/service';
import {
  deleteAutomationResources,
  deleteBackingStoreResource,
} from '../ai_indices/delete_resources';
import type { AiIndexChangeField, AiIndexChangeNotifier } from '../ai_indices/changes';
import type { ImprovementsServiceApi } from '../improvements/service';
import type { GetAiIndexDataReadServiceParams } from '../types';
import { findKiConnections } from '../ai_indices/ki_connections';
import { getKi } from '../ai_indices/ki_get';
import { findReferenceTargets } from '../ai_indices/ki_reference_targets';
import { toKiReferenceViews } from '../ai_indices/ki_reference_views';
import { getKiHistogram, getKiTypeCounts, getKis } from '../ai_indices/ki_list';
import { buildKiApiWriter, restoreKi, softDeleteKi, updateKi } from '../ai_indices/ki_write';
import { DREAMING_TEMPLATES } from '../dreaming/dreaming_templates';
import { applyBudgetOnFirstSetup } from '../run_settings/translate';
import { validateConnectorSources } from '../ai_indices/validate_connector_sources';
import { validateEsqlSources } from '../ai_indices/validate_esql_sources';
import { validateTraces } from '../ai_indices/validate_traces';
import { formatErrorMessage } from '../utils/format_es_error';
import { resolveSpaceId } from '../utils/resolve_space_id';
import { AiIndexAuditAction, aiIndexAuditEvent, kiAuditEvent } from '../audit/audit_events';
import {
  aiIndexHttpItemResponseSchema,
  aiIndexIdParamsSchema,
  createAiIndexBodySchema,
  createAiIndexResponseSchema,
  deleteAiIndexQuerySchema,
  deleteAiIndexResponseSchema,
  describeAiIndexQuerySchema,
  describeAiIndexResponseSchema,
  errorResponseSchema,
  feedbackAnalysisSchema,
  getKiQuerySchema,
  kiConnectionsQuerySchema,
  kiIdParamsSchema,
  listAiIndexResponseSchema,
  listKiTypeCountsQuerySchema,
  listKiTypeCountsResponseSchema,
  listKisQuerySchema,
  putAiIndexBodySchema,
  queryAiIndicesBodySchema,
  queryAiIndicesResponseSchema,
  updateAiIndexResponseSchema,
  updateKiBodySchema,
  updateKiQuerySchema,
  updateKiResponseSchema,
  deleteKiResponseSchema,
  restoreKiResponseSchema,
} from './schemas/ai_indices_schema';
import {
  dreamingConfigSchema,
  dreamingResponseSchema,
  getDreamingResponseSchema,
  runDreamingResponseSchema,
} from './schemas/dreaming_schema';
import type { ContextEngineAnalyticsService } from '../telemetry';
import { withKiWriteTelemetry } from '../step_types/helpers';
import { CONTEXT_ENGINE_DOCS_NOTE, SOURCE_AUTOMATIONS_NOTE } from './constants';
import { MEMORY_DISABLED_MESSAGE } from '../session_memory_client/errors';
import { withContextEngineFeatureFlag } from './with_feature_flag';

export const READ_SECURITY: RouteSecurity = {
  authz: { requiredPrivileges: [apiPrivileges.readContextEngine] },
};

const WRITE_SECURITY: RouteSecurity = {
  authz: { requiredPrivileges: [apiPrivileges.writeContextEngine] },
};

const DELETE_SECURITY: RouteSecurity = {
  authz: {
    requiredPrivileges: [apiPrivileges.writeContextEngine],
    extendedPrivileges: [...WorkflowsManagementOperationPrivileges.delete],
  },
};

const RUN_DREAMING_SECURITY: RouteSecurity = {
  authz: {
    // Managed dreaming workflows read prior executions as the caller during last_run / last_output.
    requiredPrivileges: [
      apiPrivileges.writeContextEngine,
      ...WorkflowsManagementOperationPrivileges.execute,
      ...WorkflowsManagementOperationPrivileges.readManagedExecution,
    ],
  },
};

const CONTEXT_ENGINE_DISABLED_NOTE =
  'Returns a 404 response when Context Engine is turned off in this space (`contextEngine:enabled`).';

const CONTEXT_ENGINE_DISABLED_DESCRIPTION = 'Context Engine is turned off in this space.';

const hasWorkflowPrivileges = (
  request: KibanaRequest,
  privileges: readonly WorkflowsManagementApiActions[]
): boolean => privileges.every((privilege) => request.authzResult?.[privilege] === true);

const hasWorkflowDeletePrivilege = (request: KibanaRequest): boolean =>
  hasWorkflowPrivileges(request, WorkflowsManagementOperationPrivileges.delete);

const toPublicAiIndex = ({
  dreaming: _dreaming,
  run_automations: _runAutomations,
  ...aiIndex
}: AiIndexItem): AiIndexHttpItem => aiIndex;

const findAiIndex = async (
  aiIndexService: AiIndexService,
  aiIndexId: string,
  spaceId: string
): Promise<AiIndexItem | undefined> => {
  try {
    return await aiIndexService.get(aiIndexId, spaceId);
  } catch (error) {
    if (error instanceof AiIndexNotFoundError) {
      return undefined;
    }
    throw error;
  }
};

const handleAiIndexError = (error: unknown, response: KibanaResponseFactory, logger: Logger) => {
  if (
    error instanceof InvalidAiIndexDestError ||
    error instanceof InvalidConnectorSourceError ||
    error instanceof InvalidEsqlSourceError ||
    error instanceof InvalidAiIndexTraceError ||
    error instanceof AiIndexQueryResponseTooLargeError ||
    error instanceof AiIndexDescribeResponseTooLargeError ||
    error instanceof InvalidAiIndexQueryError
  ) {
    return response.badRequest({ body: { message: error.message } });
  }
  if (error instanceof AiIndexNotFoundError || error instanceof KiNotFoundError) {
    return response.notFound({ body: { message: error.message } });
  }
  if (error instanceof AiIndexNotReadableError) {
    return response.forbidden({ body: { message: error.message } });
  }
  if (
    error instanceof AiIndexManagedError ||
    error instanceof AiIndexConflictError ||
    error instanceof AiIndexAlreadyExistsError ||
    error instanceof AiIndexIdConflictError ||
    error instanceof KiConflictError ||
    error instanceof KiDeletedError ||
    error instanceof DreamingNotSetUpError ||
    error instanceof DreamingRunNothingStartedError
  ) {
    return response.conflict({ body: { message: error.message } });
  }
  if (error instanceof KiValidationError) {
    return response.badRequest({ body: { message: error.message } });
  }
  logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
  const statusCode = isResponseError(error) ? (error.statusCode ?? 500) : 500;
  return response.customError({
    statusCode,
    body: { message: formatErrorMessage(error) },
  });
};

/** Current-user reads: ES 4xx (bad ES|QL, missing privilege) is caller's error. */
export const handleReadError = (
  error: unknown,
  response: KibanaResponseFactory,
  logger: Logger
) => {
  if (isResponseError(error)) {
    const { statusCode, message } = error;
    if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
      return response.customError({ statusCode, body: { message } });
    }
  }
  return handleAiIndexError(error, response, logger);
};

export const registerAiIndexRoutes = ({
  router,
  logger,
  getAiIndexService,
  getAiIndexDataReadService,
  getImprovementsService,
  aiIndexChanges,
  isMemoryEnabled,
  getActions,
  getAgentBuilder,
  getWorkflowsManagementApi,
  getDreamingScheduleService,
  analyticsService,
}: {
  router: IRouter;
  logger: Logger;
  getAiIndexService: () => AiIndexService;
  getAiIndexDataReadService: (params: GetAiIndexDataReadServiceParams) => AiIndexDataReadServiceApi;
  getImprovementsService: (
    esClient: ElasticsearchClient,
    spaceId: string
  ) => ImprovementsServiceApi;
  aiIndexChanges: Pick<AiIndexChangeNotifier, 'notify'>;
  isMemoryEnabled: (request: KibanaRequest) => Promise<boolean>;
  getActions: () => Promise<ActionsPluginStart>;
  getAgentBuilder: () => Promise<AgentBuilderPluginStart | undefined>;
  getWorkflowsManagementApi: () => Promise<DeleteWorkflowsApi | undefined>;
  getDreamingScheduleService: () => DreamingScheduleService;
  analyticsService: ContextEngineAnalyticsService;
}) => {
  const notifySaved = async ({
    aiIndexId,
    spaceId,
    request,
    previous,
    saved,
  }: {
    aiIndexId: string;
    spaceId: string;
    request: KibanaRequest;
    previous: AiIndexItem | undefined;
    saved?: readonly AiIndexChangeField[];
  }): Promise<AiIndexSaveWarning[]> => {
    let current: AiIndexItem;
    try {
      current = await getAiIndexService().get(aiIndexId, spaceId);
    } catch (error) {
      logger.warn(
        `Saved AI index '${aiIndexId}' in space '${spaceId}', but could not read it back to apply the change: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      return [];
    }
    return aiIndexChanges.notify({
      aiIndexId,
      spaceId,
      request,
      previous,
      current,
      ...(saved !== undefined && { saved }),
    });
  };
  // Create an AI Index
  router.versioned
    .post({
      path: AI_INDEX_PATH,
      security: WRITE_SECURITY,
      access: 'public',
      summary: 'Create an AI Index',
      description: [
        'Creates an AI Index record attached to a data stream or index. Fails with a 409 if an AI Index with the same ID already exists.',
        SOURCE_AUTOMATIONS_NOTE,
        CONTEXT_ENGINE_DISABLED_NOTE,
        CONTEXT_ENGINE_DOCS_NOTE,
      ].join('\n\n'),
      options: {
        tags: ['oas-tag:context engine'],
        availability: { stability: 'experimental', since: '9.6.0' },
      },
    })
    .addVersion(
      {
        version: AI_INDEX_API_VERSION,
        validate: {
          request: {
            body: createAiIndexBodySchema,
          },
          response: {
            201: {
              body: createAiIndexResponseSchema,
              description: 'The AI Index was created.',
            },
            400: {
              body: errorResponseSchema,
              description:
                'The request was invalid, for example a malformed `dest`, an invalid ES|QL source, or an unresolvable connector source or trace.',
            },
            403: {
              body: errorResponseSchema,
              description:
                'Elasticsearch denied the `index` trace lookup outright; the caller lacks index privileges for it.',
            },
            404: {
              body: errorResponseSchema,
              description: CONTEXT_ENGINE_DISABLED_DESCRIPTION,
            },
            409: {
              body: errorResponseSchema,
              description: 'An AI Index with the same ID already exists, or the write conflicted.',
            },
          },
        },
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/ai_index_create.yaml'),
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const { security, elasticsearch } = await ctx.core;
        const auditLogger = security.audit.logger;
        const { id, ...properties } = request.body;
        try {
          await validateEsqlSources(properties.sources, properties.dest);
          await validateConnectorSources({
            sources: properties.sources,
            actions: await getActions(),
            request,
          });
          await validateTraces({
            traces: properties.traces,
            esClient: elasticsearch.client.asCurrentUser,
            agents: (await getAgentBuilder())?.agents,
            request,
          });
          const spaceId = resolveSpaceId(request);
          await getAiIndexService().create(id, spaceId, properties);
          auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.CREATE, id }));
          const warnings = await notifySaved({
            aiIndexId: id,
            spaceId,
            request,
            previous: undefined,
          });
          const body: CreateAiIndexResponse = {
            status: 'created',
            ...(warnings.length > 0 && { warnings }),
          };
          return response.created({ body });
        } catch (error) {
          auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.CREATE, id, error }));
          return handleAiIndexError(error, response, logger);
        }
      })
    );

  // Create or update an AI Index
  router.versioned
    .put({
      path: AI_INDEX_BY_ID_PATH,
      security: WRITE_SECURITY,
      access: 'public',
      summary: 'Create or update an AI Index',
      description: [
        'Creates an AI Index with the given ID, or replaces an existing one. The request body replaces the whole record: omitted fields are removed, and omitted arrays become empty. A managed AI Index cannot be replaced and returns a 409.',
        SOURCE_AUTOMATIONS_NOTE,
        CONTEXT_ENGINE_DISABLED_NOTE,
        CONTEXT_ENGINE_DOCS_NOTE,
      ].join('\n\n'),
      options: {
        tags: ['oas-tag:context engine'],
        availability: { stability: 'experimental', since: '9.6.0' },
      },
    })
    .addVersion(
      {
        version: AI_INDEX_API_VERSION,
        validate: {
          request: {
            params: aiIndexIdParamsSchema,
            body: putAiIndexBodySchema,
          },
          response: {
            200: {
              body: updateAiIndexResponseSchema,
              description: 'The AI Index was updated.',
            },
            201: {
              body: createAiIndexResponseSchema,
              description: 'The AI Index was created.',
            },
            400: {
              body: errorResponseSchema,
              description:
                'The request was invalid, for example a malformed `dest`, an invalid ES|QL source, or an unresolvable connector source or trace.',
            },
            403: {
              body: errorResponseSchema,
              description:
                'Elasticsearch denied the `index` trace lookup outright; the caller lacks index privileges for it.',
            },
            404: {
              body: errorResponseSchema,
              description: CONTEXT_ENGINE_DISABLED_DESCRIPTION,
            },
            409: {
              body: errorResponseSchema,
              description: 'The AI Index is managed and immutable, or the write conflicted.',
            },
          },
        },
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/ai_index_put.yaml'),
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const { security, elasticsearch } = await ctx.core;
        const auditLogger = security.audit.logger;
        const { aiIndexId } = request.params;
        try {
          const spaceId = resolveSpaceId(request);
          const aiIndexService = getAiIndexService();
          const previous = await findAiIndex(aiIndexService, aiIndexId, spaceId);
          const properties = request.body;
          await validateEsqlSources(properties.sources, properties.dest);
          await validateConnectorSources({
            sources: properties.sources,
            actions: await getActions(),
            request,
          });
          await validateTraces({
            traces: properties.traces,
            esClient: elasticsearch.client.asCurrentUser,
            agents: (await getAgentBuilder())?.agents,
            request,
          });
          const status = await aiIndexService.put(aiIndexId, spaceId, properties);
          const putAction =
            status === 'created' ? AiIndexAuditAction.CREATE : AiIndexAuditAction.UPDATE;
          auditLogger.log(aiIndexAuditEvent({ action: putAction, id: aiIndexId }));
          const warnings = await notifySaved({ aiIndexId, spaceId, request, previous });
          const body: PutAiIndexResponse = {
            status,
            ...(warnings.length > 0 && { warnings }),
          };
          return status === 'created' ? response.created({ body }) : response.ok({ body });
        } catch (error) {
          auditLogger.log(
            aiIndexAuditEvent({ action: AiIndexAuditAction.CREATE_OR_UPDATE, id: aiIndexId, error })
          );
          return handleAiIndexError(error, response, logger);
        }
      })
    );

  // Get an AI Index by id
  router.versioned
    .get({
      path: AI_INDEX_BY_ID_PATH,
      security: READ_SECURITY,
      access: 'public',
      summary: 'Get an AI Index',
      description: [
        'Fetches an AI Index by ID from the current space, including the ES|QL query derived from each trace.',
        CONTEXT_ENGINE_DISABLED_NOTE,
        CONTEXT_ENGINE_DOCS_NOTE,
      ].join('\n\n'),
      options: {
        tags: ['oas-tag:context engine'],
        availability: { stability: 'experimental', since: '9.6.0' },
      },
    })
    .addVersion(
      {
        version: AI_INDEX_API_VERSION,
        validate: {
          request: {
            params: aiIndexIdParamsSchema,
          },
          response: {
            200: {
              body: aiIndexHttpItemResponseSchema,
              description: 'The requested AI Index.',
            },
            404: {
              body: errorResponseSchema,
              description:
                'No AI Index with the given ID exists in the current space, or Context Engine is turned off in this space.',
            },
          },
        },
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/ai_index_get.yaml'),
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const auditLogger = (await ctx.core).security.audit.logger;
        const { aiIndexId } = request.params;
        const spaceId = resolveSpaceId(request);
        try {
          const body: GetAiIndexResponse = toPublicAiIndex(
            await getAiIndexService().get(aiIndexId, spaceId)
          );
          auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.GET, id: aiIndexId }));
          return response.ok({ body });
        } catch (error) {
          auditLogger.log(
            aiIndexAuditEvent({ action: AiIndexAuditAction.GET, id: aiIndexId, error })
          );
          return handleAiIndexError(error, response, logger);
        }
      })
    );

  // List AI Indices
  router.versioned
    .get({
      path: AI_INDEX_PATH,
      security: READ_SECURITY,
      access: 'public',
      summary: 'List AI Indices',
      description: [
        `Lists up to ${MAX_AI_INDICES} AI Indices in the current space that the caller can read. The response omits an AI Index when the caller cannot read its backing index. Empty AI Indices are still included. A caller with no read privilege on any index gets a 403 response.`,
        'The space comes from the request URL (`/s/{spaceId}/…`) or defaults to the default space. It cannot be specified in any other way.',
        CONTEXT_ENGINE_DISABLED_NOTE,
        CONTEXT_ENGINE_DOCS_NOTE,
      ].join('\n\n'),
      options: {
        tags: ['oas-tag:context engine'],
        availability: { stability: 'experimental', since: '9.6.0' },
      },
    })
    .addVersion(
      {
        version: AI_INDEX_API_VERSION,
        validate: {
          response: {
            200: {
              body: listAiIndexResponseSchema,
              description: 'The AI Indices available to the caller in the current space.',
            },
            403: {
              body: errorResponseSchema,
              description:
                'The caller has no read privilege on any index, so Elasticsearch rejected the request.',
            },
            404: {
              body: errorResponseSchema,
              description: CONTEXT_ENGINE_DISABLED_DESCRIPTION,
            },
          },
        },
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/ai_index_list.yaml'),
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const esClient = (await ctx.core).elasticsearch.client.asCurrentUser;
        try {
          const body: ListAiIndexResponse = {
            ai_indices: (await getAiIndexDataReadService({ esClient, request }).list()).map(
              toPublicAiIndex
            ),
          };
          return response.ok({ body });
        } catch (error) {
          return handleReadError(error, response, logger);
        }
      })
    );

  // Query AI Indices with ES|QL
  router.versioned
    .post({
      path: AI_INDEX_QUERY_PATH,
      security: READ_SECURITY,
      access: 'public',
      summary: 'Query AI Indices',
      description: [
        `Runs an ES|QL query as the current user. The server applies a space filter and limits the response to at most ${MAX_AI_INDEX_QUERY_LIMIT} rows. When the body carries \`user_id\`, rows are also limited to documents with that \`user_id\` or no \`user_id\`.`,
        'The query determines which indices it reads. Elasticsearch index privileges limit which indices the current user can access.',
        'The space comes from the request URL (`/s/{spaceId}/…`) or defaults to the default space. The request body cannot change the space or replace the space filter.',
        CONTEXT_ENGINE_DISABLED_NOTE,
        CONTEXT_ENGINE_DOCS_NOTE,
      ].join('\n\n'),
      options: {
        tags: ['oas-tag:context engine'],
        availability: { stability: 'experimental', since: '9.6.0' },
      },
    })
    .addVersion(
      {
        version: AI_INDEX_API_VERSION,
        validate: {
          request: {
            body: queryAiIndicesBodySchema,
          },
          response: {
            200: {
              body: queryAiIndicesResponseSchema,
              description: 'The columns and rows returned by the ES|QL query.',
            },
            400: {
              body: errorResponseSchema,
              description: 'The ES|QL query was invalid, or its response exceeded the size limit.',
            },
            403: {
              body: errorResponseSchema,
              description: 'Elasticsearch rejected the read; the caller lacks index privileges.',
            },
            404: {
              body: errorResponseSchema,
              description: CONTEXT_ENGINE_DISABLED_DESCRIPTION,
            },
          },
        },
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/ai_index_query.yaml'),
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const esClient = (await ctx.core).elasticsearch.client.asCurrentUser;
        try {
          const body: QueryAiIndicesResponse = await getAiIndexDataReadService({
            esClient,
            request,
          }).query(request.body);
          return response.ok({ body });
        } catch (error) {
          return handleReadError(error, response, logger);
        }
      })
    );

  // Describe an AI Index
  router.versioned
    .get({
      path: AI_INDEX_DESCRIBE_PATH,
      security: READ_SECURITY,
      access: 'public',
      summary: 'Describe an AI Index',
      description: [
        `Returns a free-form text context block for an agent. The block describes the AI Index and its ES|QL target. It also includes up to ${MAX_AI_INDEX_DESCRIBE_FIELDS} fields exposed by the backing indices, identifies which fields are semantic, provides knowledge item type and tag counts for the current space, and includes example ES|QL queries.`,
        'The API reads data as the current user. Elasticsearch index privileges limit which indices the current user can access. A caller who cannot read the backing indices gets a 403 response. When `user_id` is given, the counts are limited to documents with that `user_id` or no `user_id`.',
        'The space comes from the request URL (`/s/{spaceId}/…`) or defaults to the default space. It cannot be specified in any other way.',
        CONTEXT_ENGINE_DISABLED_NOTE,
        CONTEXT_ENGINE_DOCS_NOTE,
      ].join('\n\n'),
      options: {
        tags: ['oas-tag:context engine'],
        availability: { stability: 'experimental', since: '9.6.0' },
      },
    })
    .addVersion(
      {
        version: AI_INDEX_API_VERSION,
        validate: {
          request: {
            params: aiIndexIdParamsSchema,
            query: describeAiIndexQuerySchema,
          },
          response: {
            200: {
              body: describeAiIndexResponseSchema,
              description: 'A free-form text context block describing the AI Index.',
            },
            400: {
              body: errorResponseSchema,
              description: 'The description response exceeded the size limit.',
            },
            403: {
              body: errorResponseSchema,
              description:
                'The caller cannot read the backing indices. Describing an AI Index requires the `read` and `view_index_metadata` index privileges on them.',
            },
            404: {
              body: errorResponseSchema,
              description:
                'No AI Index with the given ID exists in the current space, or Context Engine is turned off in this space.',
            },
          },
        },
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/ai_index_describe.yaml'),
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const esClient = (await ctx.core).elasticsearch.client.asCurrentUser;
        const { aiIndexId } = request.params;
        const { user_id: userId } = request.query;
        try {
          const body = await getAiIndexDataReadService({ esClient, request }).describe(aiIndexId, {
            userId,
          });
          return response.ok({ body });
        } catch (error) {
          return handleReadError(error, response, logger);
        }
      })
    );

  // List Knowledge Indicators for an AI Index
  router.versioned
    .get({
      path: AI_INDEX_KI_LIST_PATH,
      security: READ_SECURITY,
      access: 'internal',
      summary: 'List Knowledge Indicators',
      description:
        'Returns a paginated list of Knowledge Indicators stored in the AI Index destination backing store.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: {
            params: aiIndexIdParamsSchema,
            query: listKisQuerySchema,
          },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const auditLogger = (await ctx.core).security.audit.logger;
        const { aiIndexId } = request.params;
        const {
          size,
          type,
          exclude_types: excludeType,
          untyped,
          status,
          query,
          sort,
        } = request.query;
        const statuses = status !== undefined ? [status].flat() : undefined;
        const excludeTypes = excludeType !== undefined ? [excludeType].flat() : undefined;
        const spaceId = resolveSpaceId(request);
        try {
          const aiIndex = await getAiIndexService().get(aiIndexId, spaceId);
          const esClient = (await ctx.core).elasticsearch.client.asCurrentUser;
          const body: ListKisResponse = await getKis(esClient, {
            dest: aiIndex.dest,
            size,
            ...(type !== undefined ? { type } : {}),
            ...(excludeTypes !== undefined ? { excludeTypes } : {}),
            ...(untyped === true ? { untyped } : {}),
            ...(statuses !== undefined ? { statuses } : {}),
            ...(query !== undefined ? { query } : {}),
            sort,
          });
          auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.LIST, id: aiIndexId }));
          return response.ok({ body });
        } catch (error) {
          auditLogger.log(
            aiIndexAuditEvent({ action: AiIndexAuditAction.LIST, id: aiIndexId, error })
          );
          return handleAiIndexError(error, response, logger);
        }
      })
    );

  // KI type counts. The router picks a static segment over `{kiId}`.
  router.versioned
    .get({
      path: AI_INDEX_KI_TYPE_COUNTS_PATH,
      security: READ_SECURITY,
      access: 'internal',
      summary: 'List Knowledge Indicator type counts',
      description:
        'Returns how many Knowledge Indicators each type has in the AI Index destination backing store, using the same latest-revision and lifecycle filters as the Knowledge documents list. The optional `types` filter takes exact types or patterns with `*`. The optional `status` and `query` filters work as they do on the list, so each count matches what the list returns for that type.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: {
            params: aiIndexIdParamsSchema,
            query: listKiTypeCountsQuerySchema,
          },
          response: {
            200: {
              body: listKiTypeCountsResponseSchema,
              description: 'Type counts for the Knowledge Indicators in the AI Index.',
            },
            400: {
              body: errorResponseSchema,
              description: 'The request was invalid.',
            },
            404: {
              body: errorResponseSchema,
              description: CONTEXT_ENGINE_DISABLED_DESCRIPTION,
            },
          },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const auditLogger = (await ctx.core).security.audit.logger;
        const { aiIndexId } = request.params;
        const { types: typePatterns, status, query } = request.query;
        const types = typePatterns !== undefined ? [typePatterns].flat() : undefined;
        const statuses = status !== undefined ? [status].flat() : undefined;
        const spaceId = resolveSpaceId(request);
        try {
          const aiIndex = await getAiIndexService().get(aiIndexId, spaceId);
          const esClient = (await ctx.core).elasticsearch.client.asCurrentUser;
          const body: ListKiTypeCountsResponse = await getKiTypeCounts(esClient, {
            dest: aiIndex.dest,
            ...(types !== undefined ? { types } : {}),
            ...(statuses !== undefined ? { statuses } : {}),
            ...(query !== undefined ? { query } : {}),
          });
          auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.LIST, id: aiIndexId }));
          return response.ok({ body });
        } catch (error) {
          auditLogger.log(
            aiIndexAuditEvent({ action: AiIndexAuditAction.LIST, id: aiIndexId, error })
          );
          return handleAiIndexError(error, response, logger);
        }
      })
    );

  router.versioned
    .get({
      path: AI_INDEX_KI_HISTOGRAM_PATH,
      security: READ_SECURITY,
      access: 'internal',
      summary: 'Count knowledge documents added per day',
      description:
        'Returns how many non-deleted knowledge documents were added on each of the last 30 UTC days, oldest first, days without knowledge documents included. The added date is the first revision `@timestamp` of a knowledge document, else its `updated_at`.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: {
            params: aiIndexIdParamsSchema,
          },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const auditLogger = (await ctx.core).security.audit.logger;
        const { aiIndexId } = request.params;
        const spaceId = resolveSpaceId(request);
        try {
          const aiIndex = await getAiIndexService().get(aiIndexId, spaceId);
          const esClient = (await ctx.core).elasticsearch.client.asCurrentUser;
          const body: KiHistogramResponse = await getKiHistogram(esClient, { dest: aiIndex.dest });
          auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.LIST, id: aiIndexId }));
          return response.ok({ body });
        } catch (error) {
          auditLogger.log(
            aiIndexAuditEvent({ action: AiIndexAuditAction.LIST, id: aiIndexId, error })
          );
          return handleAiIndexError(error, response, logger);
        }
      })
    );

  router.versioned
    .get({
      path: AI_INDEX_KI_BY_ID_PATH,
      security: READ_SECURITY,
      access: 'internal',
      summary: 'Get a Knowledge Indicator',
      description:
        'Returns the stored Knowledge Indicator document from the Elasticsearch index that stores it, and its references ready to show.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: {
            params: kiIdParamsSchema,
            query: getKiQuerySchema,
          },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const auditLogger = (await ctx.core).security.audit.logger;
        const { aiIndexId, kiId } = request.params;
        const { index, lifecycle_status: lifecycleStatus } = request.query;
        const lifecycleStatuses = lifecycleStatus ? [lifecycleStatus].flat() : undefined;
        const spaceId = resolveSpaceId(request);
        try {
          const aiIndex = await getAiIndexService().get(aiIndexId, spaceId);
          const esClient = (await ctx.core).elasticsearch.client.asCurrentUser;
          const ki = await getKi(esClient, {
            aiIndexId,
            dest: aiIndex.dest,
            index,
            kiId,
            ...(lifecycleStatuses !== undefined ? { lifecycleStatuses } : {}),
          });
          const { references } = ki.document;
          const targets = await findReferenceTargets(esClient, {
            dest: aiIndex.dest,
            spaceId,
            references,
            preferredIndex: index,
          }).catch((error) => {
            logger.warn(
              `Could not look up the references of KI '${kiId}' in AI index '${aiIndexId}', showing them as stored: ${
                error instanceof Error ? error.message : String(error)
              }`
            );
            return {};
          });
          const body: GetKiResponse = {
            ...ki,
            resolved_references: toKiReferenceViews(references, targets),
          };
          auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.GET, id: aiIndexId }));
          return response.ok({ body });
        } catch (error) {
          auditLogger.log(
            aiIndexAuditEvent({ action: AiIndexAuditAction.GET, id: aiIndexId, error })
          );
          return handleAiIndexError(error, response, logger);
        }
      })
    );

  router.versioned
    .get({
      path: AI_INDEX_KI_CONNECTIONS_PATH,
      security: READ_SECURITY,
      access: 'internal',
      summary: 'List the connections of a Knowledge Indicator',
      description:
        'Returns the relationships that link a Knowledge Indicator, most recently updated first, each with the fact or entity at its other end as seen in the current space.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: {
            params: kiIdParamsSchema,
            query: kiConnectionsQuerySchema,
          },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const auditLogger = (await ctx.core).security.audit.logger;
        const { aiIndexId, kiId } = request.params;
        const { index } = request.query;
        const spaceId = resolveSpaceId(request);
        try {
          const aiIndex = await getAiIndexService().get(aiIndexId, spaceId);
          const esClient = (await ctx.core).elasticsearch.client.asCurrentUser;
          const body: ListKiConnectionsResponse = await findKiConnections(esClient, {
            dest: aiIndex.dest,
            spaceId,
            kiId,
            index,
            onEndLookupError: (error) => {
              logger.warn(
                `Could not look up the connected KIs of KI '${kiId}' in AI index '${aiIndexId}', showing their ids only: ${
                  error instanceof Error ? error.message : String(error)
                }`
              );
            },
          });
          auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.GET, id: aiIndexId }));
          return response.ok({ body });
        } catch (error) {
          auditLogger.log(
            aiIndexAuditEvent({ action: AiIndexAuditAction.GET, id: aiIndexId, error })
          );
          return handleAiIndexError(error, response, logger);
        }
      })
    );

  router.versioned
    .patch({
      path: AI_INDEX_KI_BY_ID_PATH,
      security: WRITE_SECURITY,
      access: 'internal',
      summary: 'Update a Knowledge Indicator',
      description:
        'Applies a partial update to a Knowledge Indicator in the backing store of the specified AI index. Fails with a 404 if the KI does not exist, or a 409 if it is soft-deleted.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: {
            params: kiIdParamsSchema,
            query: updateKiQuerySchema,
            body: updateKiBodySchema,
          },
          response: {
            200: {
              body: updateKiResponseSchema,
              description: 'The Knowledge Indicator was updated.',
            },
            404: {
              body: errorResponseSchema,
              description: 'The KI or AI index does not exist.',
            },
            409: {
              body: errorResponseSchema,
              description: 'The KI is soft-deleted or was modified concurrently.',
            },
          },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const auditLogger = (await ctx.core).security.audit.logger;
        const { aiIndexId, kiId } = request.params;
        const { index: backingIndex } = request.query;
        const spaceId = resolveSpaceId(request);
        try {
          const { output } = await withKiWriteTelemetry({
            action: 'update',
            aiIndexId,
            analyticsService,
            logger,
            run: async (setManaged) => {
              const { dest, managed } = await getAiIndexService().get(aiIndexId, spaceId);
              setManaged(managed);
              const esClient = (await ctx.core).elasticsearch.client.asCurrentUser;
              const writer = buildKiApiWriter('update', spaceId);
              const result = await updateKi(esClient, {
                aiIndexId,
                dest,
                kiId,
                ki: request.body.ki,
                writer,
                personEdit: true,
                backingIndex,
              });
              return { output: result };
            },
          });
          auditLogger.log(kiAuditEvent({ action: AiIndexAuditAction.KI_UPDATE, aiIndexId, kiId }));
          const body: UpdateKiResponse = { id: output.id, status: output.result };
          return response.ok({ body });
        } catch (error) {
          auditLogger.log(
            kiAuditEvent({
              action: AiIndexAuditAction.KI_UPDATE,
              aiIndexId,
              kiId,
              error,
            })
          );
          return handleAiIndexError(error, response, logger);
        }
      })
    );

  router.versioned
    .delete({
      path: AI_INDEX_KI_BY_ID_PATH,
      security: WRITE_SECURITY,
      access: 'internal',
      summary: 'Delete a Knowledge Indicator',
      description:
        'Marks a Knowledge Indicator as deleted via a lifecycle tombstone, without removing the underlying document (the backing store keeps the data for audit/history). Idempotent: deleting an already-deleted KI succeeds without rewriting it. Fails with a 404 if the KI does not exist.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: {
            params: kiIdParamsSchema,
            query: updateKiQuerySchema,
          },
          response: {
            200: {
              body: deleteKiResponseSchema,
              description: 'The Knowledge Indicator was soft-deleted.',
            },
            404: {
              body: errorResponseSchema,
              description: 'The KI or AI index does not exist.',
            },
          },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const auditLogger = (await ctx.core).security.audit.logger;
        const { aiIndexId, kiId } = request.params;
        const { index: backingIndex } = request.query;
        const spaceId = resolveSpaceId(request);
        try {
          const { output } = await withKiWriteTelemetry({
            action: 'delete',
            aiIndexId,
            analyticsService,
            logger,
            run: async (setManaged) => {
              const { dest, managed } = await getAiIndexService().get(aiIndexId, spaceId);
              setManaged(managed);
              const esClient = (await ctx.core).elasticsearch.client.asCurrentUser;
              const writer = buildKiApiWriter('delete', spaceId);
              const result = await softDeleteKi(esClient, {
                aiIndexId,
                dest,
                kiId,
                writer,
                deleteLinkedRelationships: await isMemoryEnabled(request),
                backingIndex,
              });
              return { output: result };
            },
          });
          const { id, deletedRelationshipIds } = output;
          for (const deletedKiId of [kiId, ...deletedRelationshipIds]) {
            auditLogger.log(
              kiAuditEvent({ action: AiIndexAuditAction.KI_DELETE, aiIndexId, kiId: deletedKiId })
            );
          }
          const body: DeleteKiResponse = { id };
          return response.ok({ body });
        } catch (error) {
          auditLogger.log(
            kiAuditEvent({
              action: AiIndexAuditAction.KI_DELETE,
              aiIndexId,
              kiId,
              error,
            })
          );
          return handleAiIndexError(error, response, logger);
        }
      })
    );

  router.versioned
    .post({
      path: AI_INDEX_KI_RESTORE_PATH,
      security: WRITE_SECURITY,
      access: 'internal',
      summary: 'Restore a deleted Knowledge Indicator',
      description:
        'Restores a Knowledge Indicator previously marked as deleted by setting its lifecycle status back to active. Idempotent: restoring an already-active KI succeeds without rewriting it. Fails with a 404 if the KI does not exist.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: {
            params: kiIdParamsSchema,
            query: updateKiQuerySchema,
          },
          response: {
            200: {
              body: restoreKiResponseSchema,
              description: 'The Knowledge Indicator was restored.',
            },
            404: {
              body: errorResponseSchema,
              description: 'The KI or AI index does not exist.',
            },
          },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const auditLogger = (await ctx.core).security.audit.logger;
        const { aiIndexId, kiId } = request.params;
        const { index: backingIndex } = request.query;
        const spaceId = resolveSpaceId(request);
        try {
          const { output } = await withKiWriteTelemetry({
            action: 'restore',
            aiIndexId,
            analyticsService,
            logger,
            run: async (setManaged) => {
              const { dest, managed } = await getAiIndexService().get(aiIndexId, spaceId);
              setManaged(managed);
              const esClient = (await ctx.core).elasticsearch.client.asCurrentUser;
              const writer = buildKiApiWriter('restore', spaceId);
              const result = await restoreKi(esClient, {
                aiIndexId,
                dest,
                kiId,
                writer,
                backingIndex,
              });
              return { output: result };
            },
          });
          auditLogger.log(kiAuditEvent({ action: AiIndexAuditAction.KI_RESTORE, aiIndexId, kiId }));
          const body: RestoreKiResponse = output;
          return response.ok({ body });
        } catch (error) {
          auditLogger.log(
            kiAuditEvent({
              action: AiIndexAuditAction.KI_RESTORE,
              aiIndexId,
              kiId,
              error,
            })
          );
          return handleAiIndexError(error, response, logger);
        }
      })
    );

  // Update the feedback analysis configuration of an AI Index
  router.versioned
    .put({
      path: AI_INDEX_FEEDBACK_ANALYSIS_PATH,
      security: WRITE_SECURITY,
      access: 'internal',
      summary: 'Update AI Index feedback analysis configuration',
      description:
        'Replaces the feedback analysis configuration of an AI Index without touching the rest of the entry. Permitted on managed AI Indices, whose definition is otherwise immutable.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: {
            params: aiIndexIdParamsSchema,
            body: feedbackAnalysisSchema,
          },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const auditLogger = (await ctx.core).security.audit.logger;
        const { aiIndexId } = request.params;
        const spaceId = resolveSpaceId(request);
        try {
          const aiIndexService = getAiIndexService();
          const previous = await findAiIndex(aiIndexService, aiIndexId, spaceId);
          const feedbackAnalysis = await aiIndexService.setFeedbackAnalysis(
            aiIndexId,
            spaceId,
            request.body
          );
          auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.UPDATE, id: aiIndexId }));
          await notifySaved({
            aiIndexId,
            spaceId,
            request,
            previous,
            saved: ['feedback_analysis'],
          });
          const body: PutAiIndexFeedbackAnalysisResponse = { feedback_analysis: feedbackAnalysis };
          return response.ok({ body });
        } catch (error) {
          auditLogger.log(
            aiIndexAuditEvent({ action: AiIndexAuditAction.UPDATE, id: aiIndexId, error })
          );
          return handleAiIndexError(error, response, logger);
        }
      })
    );

  router.versioned
    .get({
      path: DREAMING_TEMPLATES_PATH,
      security: READ_SECURITY,
      access: 'internal',
      summary: 'List example dreaming configurations',
      description:
        'Returns the built-in example dreaming configurations offered when setting up an AI Index. Returns a 404 response while the global memory setting is off.',
    })
    .addVersion(
      { version: AI_INDEX_INTERNAL_API_VERSION, validate: false },
      withContextEngineFeatureFlag(async (_ctx, request, response) => {
        if (!(await isMemoryEnabled(request))) {
          return response.notFound({ body: { message: MEMORY_DISABLED_MESSAGE } });
        }
        const body: ListDreamingTemplatesResponse = { templates: DREAMING_TEMPLATES };
        return response.ok({ body });
      })
    );

  router.versioned
    .get({
      path: AI_INDEX_DREAMING_PATH,
      security: READ_SECURITY,
      access: 'internal',
      summary: 'Get the dreaming configuration of an AI Index',
      description:
        'Returns what the AI Index learns from its memories. An AI Index that never configured dreaming returns `{ "enabled": false }`. Returns a 404 response while the global memory setting is off.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: { params: aiIndexIdParamsSchema },
          response: {
            200: { body: getDreamingResponseSchema },
            404: { body: errorResponseSchema },
          },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        if (!(await isMemoryEnabled(request))) {
          return response.notFound({ body: { message: MEMORY_DISABLED_MESSAGE } });
        }
        const { aiIndexId } = request.params;
        const spaceId = resolveSpaceId(request);
        try {
          const aiIndex = await getAiIndexService().get(aiIndexId, spaceId);
          const dreaming = aiIndex.dreaming ?? DREAMING_DISABLED;
          const workflowIds = getDreamingScheduleService().getWorkflowIds({ aiIndex, spaceId });
          const body: GetAiIndexDreamingResponse = { dreaming, workflow_ids: workflowIds };
          return response.ok({ body });
        } catch (error) {
          return handleAiIndexError(error, response, logger);
        }
      })
    );

  router.versioned
    .put({
      path: AI_INDEX_DREAMING_PATH,
      security: WRITE_SECURITY,
      access: 'internal',
      summary: 'Configure dreaming for an AI Index',
      description:
        'Replaces the dreaming configuration of an AI Index without touching the rest of the entry. Permitted on managed AI Indices, whose definition is otherwise immutable. Returns a 404 response while the global memory setting is off.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: { params: aiIndexIdParamsSchema, body: dreamingConfigSchema },
          response: {
            200: { body: dreamingResponseSchema },
            400: { body: errorResponseSchema },
            404: { body: errorResponseSchema },
            409: { body: errorResponseSchema },
          },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        if (!(await isMemoryEnabled(request))) {
          return response.notFound({ body: { message: MEMORY_DISABLED_MESSAGE } });
        }
        const auditLogger = (await ctx.core).security.audit.logger;
        const { aiIndexId } = request.params;
        const spaceId = resolveSpaceId(request);
        try {
          const aiIndexService = getAiIndexService();
          const previous = await findAiIndex(aiIndexService, aiIndexId, spaceId);
          const firstSetup = applyBudgetOnFirstSetup(previous, request.body);
          // What the first setup writes is worked out from the document the write sees, so a pause
          // saved since the read above is kept.
          let writtenRunAutomations = firstSetup.runAutomations;
          const dreaming = firstSetup.runAutomations
            ? ((
                await aiIndexService.updateRunSettings(aiIndexId, spaceId, (current) => {
                  const fresh = applyBudgetOnFirstSetup(current, request.body);
                  writtenRunAutomations = fresh.runAutomations;
                  return {
                    dreaming: fresh.dreaming,
                    ...(fresh.runAutomations && { run_automations: fresh.runAutomations }),
                  };
                })
              ).dreaming ?? firstSetup.dreaming)
            : await aiIndexService.setDreaming(aiIndexId, spaceId, firstSetup.dreaming);
          auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.UPDATE, id: aiIndexId }));
          await notifySaved({ aiIndexId, spaceId, request, previous, saved: ['dreaming'] });
          // The first setup can also write the Link relationships intent of the stored tier, which
          // decides which workflows were installed.
          const aiIndexForIds =
            previous !== undefined
              ? {
                  ...previous,
                  dreaming,
                  ...(writtenRunAutomations && { run_automations: writtenRunAutomations }),
                }
              : await aiIndexService.get(aiIndexId, spaceId);
          const workflowIds = getDreamingScheduleService().getWorkflowIds({
            aiIndex: aiIndexForIds,
            spaceId,
          });
          const body: GetAiIndexDreamingResponse = { dreaming, workflow_ids: workflowIds };
          return response.ok({ body });
        } catch (error) {
          auditLogger.log(
            aiIndexAuditEvent({ action: AiIndexAuditAction.UPDATE, id: aiIndexId, error })
          );
          return handleAiIndexError(error, response, logger);
        }
      })
    );

  router.versioned
    .post({
      path: AI_INDEX_DREAMING_RUN_PATH,
      security: RUN_DREAMING_SECURITY,
      access: 'internal',
      summary: 'Run dreaming workflows for an AI Index now',
      description:
        'Starts the dreaming, trace dreaming and relationships workflows for an AI Index using its saved configuration. Returns a 404 response while the global memory setting is off.',
    })
    .addVersion(
      {
        version: AI_INDEX_INTERNAL_API_VERSION,
        validate: {
          request: { params: aiIndexIdParamsSchema },
          response: {
            200: { body: runDreamingResponseSchema },
            403: { body: errorResponseSchema },
            404: { body: errorResponseSchema },
            409: { body: errorResponseSchema },
          },
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        if (!(await isMemoryEnabled(request))) {
          return response.notFound({ body: { message: MEMORY_DISABLED_MESSAGE } });
        }
        const auditLogger = (await ctx.core).security.audit.logger;
        const { aiIndexId } = request.params;
        const spaceId = resolveSpaceId(request);
        try {
          const aiIndex = await getAiIndexService().get(aiIndexId, spaceId);
          const body: RunAiIndexDreamingResponse = await getDreamingScheduleService().run({
            aiIndex,
            spaceId,
            request,
          });
          auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.UPDATE, id: aiIndexId }));
          return response.ok({ body });
        } catch (error) {
          auditLogger.log(
            aiIndexAuditEvent({ action: AiIndexAuditAction.UPDATE, id: aiIndexId, error })
          );
          return handleAiIndexError(error, response, logger);
        }
      })
    );

  // Delete an AI Index
  router.versioned
    .delete({
      path: AI_INDEX_BY_ID_PATH,
      security: DELETE_SECURITY,
      access: 'public',
      summary: 'Delete an AI Index',
      description: [
        'Deletes an AI Index by ID.',
        'By default, the API preserves the backing data stream or index, its Knowledge Indicators, and attached workflow automations. Set `delete_knowledge_indicators` to `true` to delete the backing data stream or index and its Knowledge Indicators. Set `delete_automations` to `true` to delete the attached workflow automations.',
        'The API does not delete the backing data stream or index when another AI Index uses the same destination.',
        CONTEXT_ENGINE_DISABLED_NOTE,
        CONTEXT_ENGINE_DOCS_NOTE,
      ].join('\n\n'),
      options: {
        tags: ['oas-tag:context engine'],
        availability: { stability: 'experimental', since: '9.6.0' },
      },
    })
    .addVersion(
      {
        version: AI_INDEX_API_VERSION,
        validate: {
          request: {
            params: aiIndexIdParamsSchema,
            query: deleteAiIndexQuerySchema,
          },
          response: {
            200: {
              body: deleteAiIndexResponseSchema,
              description:
                'The AI Index entry was deleted. `errors` lists any best-effort cleanup failures.',
            },
            404: {
              body: errorResponseSchema,
              description:
                'No AI Index with the given ID exists in the current space, or Context Engine is turned off in this space.',
            },
            409: {
              body: errorResponseSchema,
              description: 'The AI Index is managed and cannot be deleted.',
            },
          },
        },
        options: {
          oasOperationObject: () => path.join(__dirname, 'examples/ai_index_delete.yaml'),
        },
      },
      withContextEngineFeatureFlag(async (ctx, request, response) => {
        const core = await ctx.core;
        const auditLogger = core.security.audit.logger;
        const { aiIndexId } = request.params;
        const spaceId = resolveSpaceId(request);
        const {
          delete_knowledge_indicators: deleteKnowledgeIndicators,
          delete_automations: deleteAutomations,
        } = request.query;
        try {
          const aiIndex = await getAiIndexService().get(aiIndexId, spaceId);
          if (aiIndex.managed) {
            throw new AiIndexManagedError(aiIndexId);
          }
          await getAiIndexService().delete(aiIndexId, spaceId);
          // Audited here rather than after the cleanup below: the deletion is done and cannot be
          // undone, so an audit record is owed for it whatever happens next.
          auditLogger.log(aiIndexAuditEvent({ action: AiIndexAuditAction.DELETE, id: aiIndexId }));

          await aiIndexChanges.notify({ aiIndexId, spaceId, request, previous: aiIndex });

          // From here on, failures are best-effort: the AI index entry is already gone (the primary
          // goal), so any failure is reported back to the caller as a partial-failure
          const errors: string[] = [];

          if (deleteKnowledgeIndicators) {
            const err = await deleteBackingStoreResource({
              esClient: core.elasticsearch.client,
              dest: aiIndex.dest,
              logger,
              aiIndexId,
              spaceId,
            });
            if (err) errors.push(err);
          }

          if (deleteAutomations) {
            if (
              aiIndex.automations.some((automation) => automation.type === 'workflow') &&
              !hasWorkflowDeletePrivilege(request)
            ) {
              const message = 'Missing privilege to delete workflow automations.';
              logger.warn(
                `Deleted AI index '${aiIndexId}', but could not delete its automations: ${message}`
              );
              errors.push(`Failed to delete automations: ${message}`);
            } else {
              const automationErrors = await deleteAutomationResources({
                automations: aiIndex.automations,
                workflowsManagementApi: await getWorkflowsManagementApi(),
                spaceId,
                request,
                logger,
                aiIndexId,
              });
              errors.push(...automationErrors);
            }
          }

          // Log any partial failures to audit trail
          for (const err of errors) {
            auditLogger.log(
              aiIndexAuditEvent({
                action: AiIndexAuditAction.DELETE_RESOURCES,
                id: aiIndexId,
                error: new Error(err),
              })
            );
          }

          // The improvements store is keyed by AI Index id, so revisions left behind would
          // resurface if an AI Index were later recreated under the same id. Best-effort: the store
          // is a user-owned index and the caller may well have no privileges on it, and reporting a
          // failure for an index that is already gone would only send them to retry a delete that
          // now 404s. What is left behind is inert until an id is reused.
          await getImprovementsService(core.elasticsearch.client.asCurrentUser, spaceId)
            .deleteByAiIndex(aiIndexId)
            .catch((error) => {
              logger.warn(
                `Deleted AI index '${aiIndexId}', but failed to clear its improvements: ${
                  error instanceof Error ? error.message : String(error)
                }`
              );
            });

          const body: DeleteAiIndexResponse = { acknowledged: true, errors };
          return response.ok({ body });
        } catch (error) {
          auditLogger.log(
            aiIndexAuditEvent({ action: AiIndexAuditAction.DELETE, id: aiIndexId, error })
          );
          return handleAiIndexError(error, response, logger);
        }
      })
    );
};
