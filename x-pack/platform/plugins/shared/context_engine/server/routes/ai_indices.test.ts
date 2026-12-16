/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('../ai_indices/ki_write');

import { errors } from '@elastic/elasticsearch';
import type { DiagnosticResult } from '@elastic/elasticsearch';
import { actionsClientMock, actionsMock } from '@kbn/actions-plugin/server/mocks';
import type { ActionResult, ConnectorType } from '@kbn/actions-plugin/server';
import type { Type } from '@kbn/config-schema';
import type { IRouter, RequestHandler } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { asSpaceId } from '@kbn/core-spaces-common';
import { loggerMock } from '@kbn/logging-mocks';
import {
  WorkflowsManagementApiActions,
  WorkflowsManagementOperationPrivileges,
} from '@kbn/workflows';
import { buildKiApiWriter, restoreKi, softDeleteKi, updateKi } from '../ai_indices/ki_write';
import { KiConflictError, KiDeletedError, KiNotFoundError } from '../ai_indices/errors';
import type { ContextEngineAnalyticsService } from '../telemetry';
import { registerAiIndexRoutes } from './ai_indices';
import { listKiTypeCountsResponseSchema } from './schemas/ai_indices_schema';
import {
  MAX_AI_INDEX_QUERY_LENGTH,
  MAX_AI_INDEX_QUERY_LIMIT,
  MAX_AI_INDEX_QUERY_PARAM_KEY_LENGTH,
  MAX_AI_INDEX_QUERY_PARAM_VALUE_LENGTH,
  MAX_AI_INDEX_QUERY_PARAMS,
  MAX_AI_INDEX_SOURCES,
  MAX_AI_INDEX_SOURCE_VALUE_LENGTH,
  MAX_AI_INDICES,
  MAX_AI_INDEX_TRACES,
  MAX_AI_INDEX_TRACE_INDEX_EXPRESSIONS,
  MAX_AI_INDEX_USER_ID_LENGTH,
  MAX_KI_EXCLUDE_TYPES,
  MAX_KI_SEARCH_QUERY_LENGTH,
  MAX_KI_TYPE_COUNTS,
  MAX_KI_TYPE_COUNTS_PATTERNS,
  MAX_KI_TYPE_FILTER_LENGTH,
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
import { aiIndicesIndexName } from '../ai_indices/storage';
import { kiIdQuery } from '../ai_indices/ki_get';
import { createAiIndexIdentityDslFilter } from '../utils/ai_index_identity_filter';
import { apiPrivileges } from '../../common/features';
import type {
  AiIndexHttpItem,
  AiIndexSaveWarning,
  DescribeAiIndexResponse,
} from '../../common/http_api/ai_indices';
import { IMPROVEMENT_ACTIONS } from '../../common/http_api/improvement_actions';
import {
  InvalidAiIndexDestError,
  AiIndexConflictError,
  AiIndexDescribeResponseTooLargeError,
  AiIndexNotFoundError,
  AiIndexNotReadableError,
  AiIndexAlreadyExistsError,
  AiIndexQueryResponseTooLargeError,
  InvalidAiIndexQueryError,
} from '../ai_indices/errors';
import type { AiIndexDataReadServiceApi } from '../ai_indices/data_read_service';
import type { AiIndexService } from '../ai_indices/service';
import type { FeedbackAnalysisScheduleService } from '../feedback_analysis/schedule';
import type { DreamingScheduleService } from '../dreaming/schedule';
import { DreamingNotSetUpError } from '../dreaming/dreaming_not_set_up_error';
import { DreamingRunNothingStartedError } from '../dreaming/dreaming_run_nothing_started_error';
import { createFeedbackAnalysisChangeHandler } from '../feedback_analysis/change_handler';
import { AiIndexChangeNotifier } from '../ai_indices/changes';
import type { AiIndexChangeEvent } from '../ai_indices/changes';
import type { ImprovementsServiceApi } from '../improvements/service';
import type { DeleteWorkflowsApi } from '../types';
import type { GetAiIndexDataReadServiceParams } from '../types';

interface RegisteredRoute {
  config: {
    path: string;
    access: string;
    security: { authz: { requiredPrivileges: string[]; extendedPrivileges?: string[] } };
  };
  handler: RequestHandler;
  validate:
    | false
    | { request?: { params?: Type<unknown>; query?: Type<unknown>; body?: Type<unknown> } };
}

const SUPPORTED_TYPE_IDS = [
  '.google_drive',
  '.one_drive',
  '.notion',
  '.amazon_s3',
  '.github',
  '.box',
  '.dropbox',
  '.google_cloud_storage',
  '.salesforce',
  '.zendesk',
];

const buildConnector = (id: string, actionTypeId: string): ActionResult => ({
  id,
  actionTypeId,
  name: `Connector ${id}`,
  isPreconfigured: false,
  isDeprecated: false,
  isSystemAction: false,
  isConnectorTypeDeprecated: false,
});

const buildConnectorType = (id: string): ConnectorType =>
  ({
    id,
    name: `Type ${id}`,
    supportedFeatureIds: ['contextEngine'],
  }) as unknown as ConnectorType;

const aiIndexItem: AiIndexHttpItem = {
  id: 'customer_support',
  description: 'Customer support context',
  managed: false,
  dest: { type: 'data_stream', value: 'ai-index-ds-customer_support' },
  automations: [{ type: 'workflow', value: 'nightly-refresh' }],
  sources: [{ type: 'esql', value: 'FROM ai-index-ds-customer_support | LIMIT 10' }],
  traces: [],
  date_created: '2026-07-08T12:10:30.000Z',
  date_modified: '2026-07-08T12:10:30.000Z',
};

const kiBackingIndex = '.ds-ai-index-ds-customer_support-2026.01.01-000001';

describe('ai indices routes', () => {
  let routes: Record<string, RegisteredRoute>;
  let aiIndexService: jest.Mocked<
    Pick<
      AiIndexService,
      | 'create'
      | 'put'
      | 'get'
      | 'list'
      | 'delete'
      | 'setFeedbackAnalysis'
      | 'setDreaming'
      | 'updateRunSettings'
    >
  >;
  let improvementsService: jest.Mocked<Pick<ImprovementsServiceApi, 'deleteByAiIndex'>>;
  let workflowsManagementApi: jest.Mocked<DeleteWorkflowsApi>;
  let scheduleService: jest.Mocked<FeedbackAnalysisScheduleService>;
  let dreamingScheduleService: jest.Mocked<DreamingScheduleService>;
  const onAiIndexChange = jest.fn<Promise<void | AiIndexSaveWarning[]>, [AiIndexChangeEvent]>();
  let readService: jest.Mocked<AiIndexDataReadServiceApi>;
  let readServiceParams: GetAiIndexDataReadServiceParams[];
  let response: ReturnType<typeof httpServerMock.createResponseFactory>;
  let featureFlagEnabled: boolean;
  let memoryFlagEnabled: boolean;
  let actionsClient: ReturnType<typeof actionsClientMock.create>;
  let actions: ReturnType<typeof actionsMock.createStart>;
  let auditLogger: { log: jest.Mock };
  let esSearch: jest.Mock;
  let esMsearch: jest.Mock;
  let esEsqlQuery: jest.Mock;
  let esGet: jest.Mock;
  let esDeleteDataStream: jest.Mock;
  let esDeleteIndex: jest.Mock;
  let esInternalSearch: jest.Mock;
  let improvementsClients: unknown[];
  let improvementsSpaceIds: string[];
  let getAgentBuilder: jest.Mock;
  let esResolveIndex: jest.Mock;
  let analyticsService: jest.Mocked<Pick<ContextEngineAnalyticsService, 'reportKiWrite'>>;
  const logger = loggerMock.create();
  const defaultSpaceId = 'default';

  const createAiIndexChanges = () => {
    const notifier = new AiIndexChangeNotifier(logger);
    notifier.register(createFeedbackAnalysisChangeHandler(() => scheduleService));
    notifier.register({ id: 'spy', onChange: onAiIndexChange });
    return notifier;
  };

  const createContext = () =>
    ({
      core: Promise.resolve({
        uiSettings: {
          client: { get: jest.fn().mockImplementation(async () => featureFlagEnabled) },
        },
        security: { audit: { logger: auditLogger } },
        elasticsearch: {
          client: {
            asCurrentUser: {
              search: esSearch,
              msearch: esMsearch,
              get: esGet,
              esql: { query: esEsqlQuery },
              indices: {
                deleteDataStream: esDeleteDataStream,
                delete: esDeleteIndex,
                resolveIndex: esResolveIndex,
              },
            },
            asInternalUser: {
              search: esInternalSearch,
            },
          },
        },
      }),
    }) as unknown as Parameters<RequestHandler>[0];

  const getRoute = (method: string, path: string): RegisteredRoute => {
    const route = routes[`${method}:${path}`];
    expect(route).toBeDefined();
    return route;
  };

  const getQuerySchema = (method: string, path: string): Type<unknown> => {
    const { validate } = getRoute(method, path);
    const querySchema = validate && validate.request?.query;
    if (!querySchema) {
      throw new Error(`No query schema registered for ${method} ${path}`);
    }
    return querySchema;
  };

  const getBodySchema = (method: string, path: string): Type<unknown> => {
    const { validate } = getRoute(method, path);
    const bodySchema = validate && validate.request?.body;
    if (!bodySchema) {
      throw new Error(`No body schema registered for ${method} ${path}`);
    }
    return bodySchema;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    routes = {};
    featureFlagEnabled = true;
    memoryFlagEnabled = true;
    response = httpServerMock.createResponseFactory();
    actionsClient = actionsClientMock.create();
    actions = actionsMock.createStart();
    actions.getActionsClientWithRequest.mockResolvedValue(actionsClient);
    actionsClient.listTypes.mockResolvedValue(SUPPORTED_TYPE_IDS.map(buildConnectorType));
    auditLogger = { log: jest.fn() };
    esSearch = jest.fn();
    esMsearch = jest.fn();
    esGet = jest.fn();
    esEsqlQuery = jest.fn();
    esDeleteDataStream = jest.fn().mockResolvedValue({ acknowledged: true });
    esDeleteIndex = jest.fn().mockResolvedValue({ acknowledged: true });
    esResolveIndex = jest.fn().mockResolvedValue({
      indices: [{ name: 'logs-default', attributes: ['open'] }],
      aliases: [],
      data_streams: [],
    });
    esInternalSearch = jest.fn().mockResolvedValue({ hits: { hits: [] } });
    aiIndexService = {
      create: jest.fn(),
      put: jest.fn(),
      get: jest.fn().mockResolvedValue(aiIndexItem),
      list: jest.fn(),
      delete: jest.fn(),
      setFeedbackAnalysis: jest.fn(),
      setDreaming: jest.fn(),
      updateRunSettings: jest.fn(),
    };
    improvementsService = { deleteByAiIndex: jest.fn().mockResolvedValue(undefined) };
    workflowsManagementApi = {
      deleteWorkflows: jest.fn().mockResolvedValue({ failures: [] }),
    };
    improvementsClients = [];
    improvementsSpaceIds = [];
    getAgentBuilder = jest.fn().mockResolvedValue(undefined);
    analyticsService = { reportKiWrite: jest.fn() };
    jest.mocked(updateKi).mockResolvedValue({ id: 'ki-1', result: 'updated' });
    jest.mocked(softDeleteKi).mockResolvedValue({ id: 'ki-1', deletedRelationshipIds: [] });
    jest.mocked(restoreKi).mockResolvedValue({ id: 'ki-1' });
    jest.mocked(buildKiApiWriter).mockReturnValue({
      uri: 'api://context_engine.ki.update',
      metadata: { space_id: defaultSpaceId },
    });
    scheduleService = {
      reconcile: jest.fn().mockResolvedValue({ installed: false }),
      remove: jest.fn().mockResolvedValue(undefined),
    };
    dreamingScheduleService = {
      reconcile: jest.fn().mockResolvedValue(undefined),
      remove: jest.fn().mockResolvedValue(undefined),
      installMissingBatchWorkflows: jest.fn().mockResolvedValue('installed'),
      getWorkflowIds: jest.fn().mockReturnValue([]),
      run: jest.fn(),
    };
    readService = {
      query: jest.fn(),
      describe: jest.fn(),
      export: jest.fn(),
      listByIds: jest.fn(),
      list: jest.fn(),
      search: jest.fn(),
    };
    readServiceParams = [];

    const createVersionedRoute = (method: string) => (config: RegisteredRoute['config']) => ({
      addVersion: (
        versionConfig: { validate: RegisteredRoute['validate'] },
        handler: RequestHandler
      ) => {
        routes[`${method}:${config.path}`] = {
          config,
          handler,
          validate: versionConfig.validate,
        };
      },
    });

    const router = {
      versioned: {
        get: jest.fn(createVersionedRoute('GET')),
        post: jest.fn(createVersionedRoute('POST')),
        put: jest.fn(createVersionedRoute('PUT')),
        patch: jest.fn(createVersionedRoute('PATCH')),
        delete: jest.fn(createVersionedRoute('DELETE')),
      },
    } as unknown as IRouter;

    registerAiIndexRoutes({
      router,
      logger,
      analyticsService: analyticsService as unknown as ContextEngineAnalyticsService,
      getAiIndexService: () => aiIndexService as unknown as AiIndexService,
      getAiIndexDataReadService: (params) => {
        readServiceParams.push(params);
        return readService;
      },
      getImprovementsService: (esClient, spaceId) => {
        improvementsClients.push(esClient);
        improvementsSpaceIds.push(spaceId);
        return improvementsService as unknown as ImprovementsServiceApi;
      },
      aiIndexChanges: createAiIndexChanges(),
      isMemoryEnabled: async () => memoryFlagEnabled,
      getActions: async () => actions,
      getAgentBuilder,
      getWorkflowsManagementApi: async () => workflowsManagementApi,
      getDreamingScheduleService: () => dreamingScheduleService,
    });
  });

  const callRoute = async (
    method: string,
    path: string,
    request: Record<string, unknown>,
    authzResult?: Record<string, boolean>
  ) => {
    const { handler } = getRoute(method, path);
    const { spaceId, ...rest } = request as Record<string, unknown> & {
      spaceId?: ReturnType<typeof asSpaceId>;
    };
    const kibanaRequest = httpServerMock.createKibanaRequest({
      ...rest,
      ...(spaceId !== undefined ? { spaceId } : {}),
      kibanaRequestState: {
        requestId: '123',
        requestUuid: '123e4567-e89b-12d3-a456-426614174000',
        startTime: new Date('2025-01-01T00:00:00.000Z').getTime(),
        authzResult,
      },
    });
    return handler(createContext(), kibanaRequest, response);
  };

  const withWorkflowDeletePrivilege = {
    [WorkflowsManagementApiActions.delete]: true,
  };

  it('returns 404 on every route when the context engine is disabled', async () => {
    featureFlagEnabled = false;

    await callRoute('POST', AI_INDEX_PATH, { body: { id: 'a' } });
    await callRoute('PUT', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'a' }, body: {} });
    await callRoute('GET', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'a' } });
    await callRoute('GET', AI_INDEX_KI_LIST_PATH, { params: { aiIndexId: 'a' } });
    await callRoute('GET', AI_INDEX_KI_TYPE_COUNTS_PATH, { params: { aiIndexId: 'a' } });
    await callRoute('GET', AI_INDEX_KI_HISTOGRAM_PATH, { params: { aiIndexId: 'a' } });
    await callRoute('GET', AI_INDEX_KI_BY_ID_PATH, {
      params: { aiIndexId: 'a', kiId: 'ki-1' },
      query: { index: kiBackingIndex },
    });
    await callRoute('GET', AI_INDEX_KI_CONNECTIONS_PATH, {
      params: { aiIndexId: 'a', kiId: 'ki-1' },
      query: { index: kiBackingIndex },
    });
    await callRoute('PATCH', AI_INDEX_KI_BY_ID_PATH, {
      params: { aiIndexId: 'a', kiId: 'ki-1' },
      body: { ki: { content: 'Updated' } },
    });
    await callRoute('DELETE', AI_INDEX_KI_BY_ID_PATH, {
      params: { aiIndexId: 'a', kiId: 'ki-1' },
    });
    await callRoute('POST', AI_INDEX_KI_RESTORE_PATH, {
      params: { aiIndexId: 'a', kiId: 'ki-1' },
    });
    await callRoute('GET', AI_INDEX_PATH, {});
    await callRoute('POST', AI_INDEX_QUERY_PATH, { body: { query: 'FROM ai-index-idx-a' } });
    await callRoute('GET', AI_INDEX_DESCRIBE_PATH, { params: { aiIndexId: 'a' } });
    await callRoute('DELETE', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'a' } });
    await callRoute('PUT', AI_INDEX_FEEDBACK_ANALYSIS_PATH, {
      params: { aiIndexId: 'a' },
      body: { enabled: true },
    });

    expect(response.notFound.mock.calls).toEqual(
      Array(16).fill([{ body: { message: 'Not Found' } }])
    );
    expect(aiIndexService.create).not.toHaveBeenCalled();
    expect(aiIndexService.put).not.toHaveBeenCalled();
    expect(aiIndexService.get).not.toHaveBeenCalled();
    expect(aiIndexService.delete).not.toHaveBeenCalled();
    expect(aiIndexService.setFeedbackAnalysis).not.toHaveBeenCalled();
    expect(readService.query).not.toHaveBeenCalled();
    expect(readService.describe).not.toHaveBeenCalled();
    expect(readService.list).not.toHaveBeenCalled();
  });

  it('registers routes with the expected access and privileges', () => {
    expect(getRoute('POST', AI_INDEX_PATH).config).toMatchObject({
      access: 'public',
      security: { authz: { requiredPrivileges: [apiPrivileges.writeContextEngine] } },
    });
    expect(getRoute('PUT', AI_INDEX_BY_ID_PATH).config).toMatchObject({
      access: 'public',
      security: { authz: { requiredPrivileges: [apiPrivileges.writeContextEngine] } },
    });
    expect(getRoute('GET', AI_INDEX_BY_ID_PATH).config).toMatchObject({
      access: 'public',
      security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
    });
    expect(getRoute('GET', AI_INDEX_KI_LIST_PATH).config).toMatchObject({
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
    });
    expect(getRoute('GET', AI_INDEX_KI_TYPE_COUNTS_PATH).config).toMatchObject({
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
    });
    expect(getRoute('GET', AI_INDEX_KI_HISTOGRAM_PATH).config).toMatchObject({
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
    });
    expect(getRoute('GET', AI_INDEX_KI_BY_ID_PATH).config).toMatchObject({
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
    });
    expect(getRoute('GET', AI_INDEX_KI_CONNECTIONS_PATH).config).toMatchObject({
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
    });
    expect(getRoute('PATCH', AI_INDEX_KI_BY_ID_PATH).config).toMatchObject({
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.writeContextEngine] } },
    });
    expect(getRoute('DELETE', AI_INDEX_KI_BY_ID_PATH).config).toMatchObject({
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.writeContextEngine] } },
    });
    expect(getRoute('POST', AI_INDEX_KI_RESTORE_PATH).config).toMatchObject({
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.writeContextEngine] } },
    });
    expect(getRoute('GET', AI_INDEX_PATH).config).toMatchObject({
      access: 'public',
      security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
    });
    expect(getRoute('POST', AI_INDEX_QUERY_PATH).config).toMatchObject({
      access: 'public',
      security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
    });
    expect(getRoute('GET', AI_INDEX_DESCRIBE_PATH).config).toMatchObject({
      access: 'public',
      security: { authz: { requiredPrivileges: [apiPrivileges.readContextEngine] } },
    });
    expect(getRoute('DELETE', AI_INDEX_BY_ID_PATH).config).toMatchObject({
      access: 'public',
      security: {
        authz: {
          requiredPrivileges: [apiPrivileges.writeContextEngine],
          extendedPrivileges: [WorkflowsManagementApiActions.delete],
        },
      },
    });
    expect(getRoute('PUT', AI_INDEX_FEEDBACK_ANALYSIS_PATH).config).toMatchObject({
      access: 'internal',
      security: { authz: { requiredPrivileges: [apiPrivileges.writeContextEngine] } },
    });
  });

  const createEsError = (statusCode: number, message: string) =>
    new errors.ResponseError({
      meta: {
        aborted: false,
        attempts: 1,
        connection: null,
        context: null,
        name: message,
        request: {} as unknown as DiagnosticResult['meta']['request'],
      },
      warnings: [],
      body: { error: { type: message, reason: message } },
      statusCode,
    });

  describe('POST /api/context_engine/ai_index', () => {
    const postBody = {
      id: 'customer_support',
      dest: { type: 'data_stream', value: 'ai-index-ds-customer_support*' },
      automations: [{ type: 'workflow', value: 'nightly-refresh' }],
      sources: [{ type: 'esql', value: 'FROM ai-index-ds-customer_support | LIMIT 10' }],
      traces: [],
    };

    it('returns 201 when the AI Index is created', async () => {
      aiIndexService.create.mockResolvedValue(undefined);

      await callRoute('POST', AI_INDEX_PATH, { body: postBody });

      const { id, ...properties } = postBody;
      expect(aiIndexService.create).toHaveBeenCalledWith(
        'customer_support',
        defaultSpaceId,
        properties
      );
      expect(response.created).toHaveBeenCalledWith({ body: { status: 'created' } });
    });

    it('does not accept a dreaming config', () => {
      expect(() =>
        getBodySchema('POST', AI_INDEX_PATH).validate({
          ...postBody,
          dreaming: { enabled: true, facts: [{ type: 'preference' }] },
        })
      ).toThrow("'dreaming' was unexpected");
    });

    it('returns 409 when the id already exists', async () => {
      aiIndexService.create.mockRejectedValue(new AiIndexAlreadyExistsError('customer_support'));

      await callRoute('POST', AI_INDEX_PATH, { body: postBody });

      expect(response.conflict).toHaveBeenCalledWith({
        body: { message: "AI index 'customer_support' already exists" },
      });
    });

    it('returns 400 when the dest is invalid', async () => {
      aiIndexService.create.mockRejectedValue(
        new InvalidAiIndexDestError("dest.value 'customer_support*' is not allowed")
      );

      await callRoute('POST', AI_INDEX_PATH, { body: postBody });

      expect(response.badRequest).toHaveBeenCalledWith({
        body: { message: "dest.value 'customer_support*' is not allowed" },
      });
    });

    it('passes connector sources through to create once validated', async () => {
      aiIndexService.create.mockResolvedValue(undefined);
      actionsClient.getBulk.mockResolvedValue([buildConnector('connector-1', '.google_drive')]);
      const body = {
        ...postBody,
        sources: [{ type: 'connector', value: 'connector-1' }],
      };

      await callRoute('POST', AI_INDEX_PATH, { body });

      const { id, ...properties } = body;
      expect(aiIndexService.create).toHaveBeenCalledWith(
        'customer_support',
        defaultSpaceId,
        properties
      );
      expect(response.created).toHaveBeenCalledWith({ body: { status: 'created' } });
    });

    it('returns 400 without creating when a connector source is not a data connector', async () => {
      actionsClient.getBulk.mockResolvedValue([buildConnector('slack-1', '.slack')]);

      await callRoute('POST', AI_INDEX_PATH, {
        body: { ...postBody, sources: [{ type: 'connector', value: 'slack-1' }] },
      });

      expect(aiIndexService.create).not.toHaveBeenCalled();
      expect(response.badRequest).toHaveBeenCalledWith({
        body: {
          message: 'Connector [slack-1] of type [.slack] cannot be used as an AI index source',
        },
      });
    });

    it('returns 400 without creating when a connector source cannot be resolved', async () => {
      actionsClient.getBulk.mockRejectedValue(new Error('Failed to load action missing-1 (404)'));

      await callRoute('POST', AI_INDEX_PATH, {
        body: { ...postBody, sources: [{ type: 'connector', value: 'missing-1' }] },
      });

      expect(aiIndexService.create).not.toHaveBeenCalled();
      expect(response.badRequest).toHaveBeenCalledWith({
        body: { message: 'Unable to resolve connector sources: missing-1' },
      });
    });

    it('returns 400 without creating when an ES|QL source is invalid', async () => {
      await callRoute('POST', AI_INDEX_PATH, {
        body: { ...postBody, sources: [{ type: 'esql', value: 'FROM logs | WHERE' }] },
      });

      expect(aiIndexService.create).not.toHaveBeenCalled();
      expect(response.badRequest).toHaveBeenCalledWith({
        body: {
          message: expect.stringMatching(/^ES\|QL source 'FROM logs \| WHERE' is invalid: /),
        },
      });
    });

    it('returns 400 without creating when an ES|QL source is circular', async () => {
      await callRoute('POST', AI_INDEX_PATH, {
        body: {
          ...postBody,
          dest: { type: 'data_stream', value: 'ai-index-ds-customer_support' },
          sources: [{ type: 'esql', value: 'FROM ai-index-ds-customer_support' }],
        },
      });

      expect(aiIndexService.create).not.toHaveBeenCalled();
      expect(response.badRequest).toHaveBeenCalledWith({
        body: {
          message:
            "ES|QL source 'FROM ai-index-ds-customer_support' reads from the AI index's own dest 'ai-index-ds-customer_support'",
        },
      });
    });

    it('does not consult the actions client when there are no connector sources', async () => {
      aiIndexService.create.mockResolvedValue(undefined);

      await callRoute('POST', AI_INDEX_PATH, { body: postBody });

      expect(actions.getActionsClientWithRequest).not.toHaveBeenCalled();
    });

    it('returns 400 without creating when an index trace does not resolve', async () => {
      esResolveIndex.mockResolvedValue({ indices: [], aliases: [], data_streams: [] });

      await callRoute('POST', AI_INDEX_PATH, {
        body: { ...postBody, traces: [{ type: 'index', value: 'missing-logs' }] },
      });

      expect(aiIndexService.create).not.toHaveBeenCalled();
      expect(response.badRequest).toHaveBeenCalledWith({
        body: {
          message: `Index trace 'missing-logs' does not match any index, data stream, or alias`,
        },
      });
    });

    it('returns 403 without creating when Elasticsearch denies an index trace lookup', async () => {
      esResolveIndex.mockRejectedValue(createEsError(403, 'security_exception'));

      await callRoute('POST', AI_INDEX_PATH, {
        body: { ...postBody, traces: [{ type: 'index', value: 'traces-support' }] },
      });

      expect(aiIndexService.create).not.toHaveBeenCalled();
      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 403,
        body: { message: expect.stringMatching(/^security_exception: /) },
      });
    });

    it('returns 400 without creating when an agent trace is not found', async () => {
      getAgentBuilder.mockResolvedValue({
        agents: {
          getRegistry: async () => ({
            has: async () => false,
          }),
        },
      });

      await callRoute('POST', AI_INDEX_PATH, {
        body: { ...postBody, traces: [{ type: 'elastic_agent', value: 'missing-agent' }] },
      });

      expect(aiIndexService.create).not.toHaveBeenCalled();
      expect(response.badRequest).toHaveBeenCalledWith({
        body: { message: `Agent 'missing-agent' was not found` },
      });
    });
  });

  describe('PUT /api/context_engine/ai_index/{aiIndexId}', () => {
    const putRequest = {
      params: { aiIndexId: 'customer_support' },
      body: {
        dest: { type: 'data_stream', value: 'ai-index-ds-customer_support*' },
        automations: [{ type: 'workflow', value: 'nightly-refresh' }],
        sources: [{ type: 'esql', value: 'FROM ai-index-ds-customer_support | LIMIT 10' }],
        traces: [],
      },
    };

    it('returns 201 when the AI Index is created', async () => {
      aiIndexService.put.mockResolvedValue('created');

      await callRoute('PUT', AI_INDEX_BY_ID_PATH, putRequest);

      expect(aiIndexService.put).toHaveBeenCalledWith(
        'customer_support',
        defaultSpaceId,
        putRequest.body
      );
      expect(response.created).toHaveBeenCalledWith({ body: { status: 'created' } });
    });

    it('returns 200 when the AI Index is updated', async () => {
      aiIndexService.put.mockResolvedValue('updated');

      await callRoute('PUT', AI_INDEX_BY_ID_PATH, putRequest);

      expect(response.ok).toHaveBeenCalledWith({ body: { status: 'updated' } });
    });

    it('does not accept a dreaming config', () => {
      expect(() =>
        getBodySchema('PUT', AI_INDEX_BY_ID_PATH).validate({
          ...putRequest.body,
          dreaming: { enabled: true },
        })
      ).toThrow("'dreaming' was unexpected");
    });

    it('returns 400 when the dest is invalid', async () => {
      aiIndexService.put.mockRejectedValue(
        new InvalidAiIndexDestError(
          "dest.value 'customer_support*' does not match any existing index, index pattern, or data stream"
        )
      );

      await callRoute('PUT', AI_INDEX_BY_ID_PATH, putRequest);

      expect(response.badRequest).toHaveBeenCalledWith({
        body: {
          message:
            "dest.value 'customer_support*' does not match any existing index, index pattern, or data stream",
        },
      });
    });

    it('returns 409 when the AI Index is modified concurrently', async () => {
      aiIndexService.put.mockRejectedValue(new AiIndexConflictError('customer_support'));

      await callRoute('PUT', AI_INDEX_BY_ID_PATH, putRequest);

      expect(response.conflict).toHaveBeenCalledWith({
        body: { message: "AI index 'customer_support' was modified concurrently; please retry" },
      });
    });

    it('passes connector sources through to put once validated', async () => {
      aiIndexService.put.mockResolvedValue('updated');
      actionsClient.getBulk.mockResolvedValue([buildConnector('connector-1', '.notion')]);
      const body = { ...putRequest.body, sources: [{ type: 'connector', value: 'connector-1' }] };

      await callRoute('PUT', AI_INDEX_BY_ID_PATH, { ...putRequest, body });

      expect(aiIndexService.put).toHaveBeenCalledWith('customer_support', defaultSpaceId, body);
      expect(response.ok).toHaveBeenCalledWith({ body: { status: 'updated' } });
    });

    it('returns 400 without updating when an ES|QL source is invalid', async () => {
      await callRoute('PUT', AI_INDEX_BY_ID_PATH, {
        ...putRequest,
        body: { ...putRequest.body, sources: [{ type: 'esql', value: 'FROM logs | WHERE' }] },
      });

      expect(aiIndexService.put).not.toHaveBeenCalled();
      expect(response.badRequest).toHaveBeenCalledWith({
        body: {
          message: expect.stringMatching(/^ES\|QL source 'FROM logs \| WHERE' is invalid: /),
        },
      });
    });

    it('returns 400 without updating when an ES|QL source is circular', async () => {
      await callRoute('PUT', AI_INDEX_BY_ID_PATH, {
        ...putRequest,
        body: {
          ...putRequest.body,
          dest: { type: 'data_stream', value: 'ai-index-ds-customer_support' },
          sources: [{ type: 'esql', value: 'FROM ai-index-ds-customer_support' }],
        },
      });

      expect(aiIndexService.put).not.toHaveBeenCalled();
      expect(response.badRequest).toHaveBeenCalledWith({
        body: {
          message:
            "ES|QL source 'FROM ai-index-ds-customer_support' reads from the AI index's own dest 'ai-index-ds-customer_support'",
        },
      });
    });

    it('returns 400 without updating when a connector source is not a data connector', async () => {
      actionsClient.getBulk.mockResolvedValue([buildConnector('slack-1', '.slack')]);

      await callRoute('PUT', AI_INDEX_BY_ID_PATH, {
        ...putRequest,
        body: { ...putRequest.body, sources: [{ type: 'connector', value: 'slack-1' }] },
      });

      expect(aiIndexService.put).not.toHaveBeenCalled();
      expect(response.badRequest).toHaveBeenCalledWith({
        body: {
          message: 'Connector [slack-1] of type [.slack] cannot be used as an AI index source',
        },
      });
    });

    it('returns 400 without updating when an index trace does not resolve', async () => {
      esResolveIndex.mockResolvedValue({ indices: [], aliases: [], data_streams: [] });

      await callRoute('PUT', AI_INDEX_BY_ID_PATH, {
        ...putRequest,
        body: { ...putRequest.body, traces: [{ type: 'index', value: 'missing-logs' }] },
      });

      expect(aiIndexService.put).not.toHaveBeenCalled();
      expect(response.badRequest).toHaveBeenCalledWith({
        body: {
          message: `Index trace 'missing-logs' does not match any index, data stream, or alias`,
        },
      });
    });

    it('returns 403 without updating when Elasticsearch denies an index trace lookup', async () => {
      esResolveIndex.mockRejectedValue(createEsError(403, 'security_exception'));

      await callRoute('PUT', AI_INDEX_BY_ID_PATH, {
        ...putRequest,
        body: { ...putRequest.body, traces: [{ type: 'index', value: 'traces-support' }] },
      });

      expect(aiIndexService.put).not.toHaveBeenCalled();
      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 403,
        body: { message: expect.stringMatching(/^security_exception: /) },
      });
    });
  });

  describe('GET /api/context_engine/ai_index/{aiIndexId}', () => {
    it('returns the AI Index', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);

      await callRoute('GET', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'customer_support' } });

      expect(aiIndexService.get).toHaveBeenCalledWith('customer_support', defaultSpaceId);
      expect(response.ok).toHaveBeenCalledWith({ body: aiIndexItem });
    });

    it('returns 404 when the AI Index does not exist', async () => {
      aiIndexService.get.mockRejectedValue(new AiIndexNotFoundError('missing'));

      await callRoute('GET', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'missing' } });

      expect(response.notFound).toHaveBeenCalledWith({
        body: { message: "AI index 'missing' not found" },
      });
    });

    it('returns 500 with the unexpected error message after logging it', async () => {
      const boom = new Error('boom');
      aiIndexService.get.mockRejectedValue(boom);

      await callRoute('GET', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'customer_support' } });

      expect(logger.error).toHaveBeenCalledWith(boom.stack);
      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 500,
        body: { message: 'boom' },
      });
      expect(auditLogger.log).toHaveBeenCalledTimes(1);
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_get', outcome: 'failure' }),
          kibana: { saved_object: { type: 'ai_index', id: 'customer_support' } },
        })
      );
    });

    it('forwards Elasticsearch status codes instead of forcing 500', async () => {
      aiIndexService.get.mockRejectedValue(
        new errors.ResponseError(
          elasticsearchClientMock.createApiResponse({
            statusCode: 429,
            body: {
              error: { type: 'es_rejected_execution_exception', reason: 'too many requests' },
            },
          })
        )
      );

      await callRoute('GET', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'customer_support' } });

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 429,
        body: { message: 'es_rejected_execution_exception: too many requests' },
      });
    });
  });

  describe('POST /api/context_engine/ai_index/_query', () => {
    const queryBody = { query: 'FROM ai-index-idx-a | LIMIT 10', params: { type: 'faq' } };
    const esqlResponse = { columns: [{ name: 'title', type: 'keyword' }], values: [['Refunds']] };

    it('builds the read service from the current user client and request, then queries', async () => {
      readService.query.mockResolvedValue(esqlResponse);

      const request = httpServerMock.createKibanaRequest({ body: queryBody });
      await getRoute('POST', AI_INDEX_QUERY_PATH).handler(createContext(), request, response);

      expect(readServiceParams).toHaveLength(1);
      expect(readServiceParams[0].request).toBe(request);
      expect(readServiceParams[0].esClient).toMatchObject({ search: esSearch, get: esGet });
      expect(readService.query).toHaveBeenCalledWith(queryBody);
      expect(response.ok).toHaveBeenCalledWith({ body: esqlResponse });
    });

    it('returns 400 when the service rejects the input', async () => {
      readService.query.mockRejectedValue(new InvalidAiIndexQueryError('limit: bad'));

      await callRoute('POST', AI_INDEX_QUERY_PATH, { body: queryBody });

      expect(response.badRequest).toHaveBeenCalledWith({ body: { message: 'limit: bad' } });
    });

    it('returns 400 when the response exceeds the size cap', async () => {
      readService.query.mockRejectedValue(new AiIndexQueryResponseTooLargeError(20 * 1024 * 1024));

      await callRoute('POST', AI_INDEX_QUERY_PATH, { body: queryBody });

      expect(response.badRequest).toHaveBeenCalledWith({
        body: { message: expect.stringContaining('20MB') },
      });
    });

    it('passes Elasticsearch 4xx errors through with their status', async () => {
      readService.query.mockRejectedValue(createEsError(403, 'security_exception'));

      await callRoute('POST', AI_INDEX_QUERY_PATH, { body: queryBody });

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 403,
        body: { message: expect.stringContaining('security_exception') },
      });
    });

    it('returns Elasticsearch 5xx errors with their status code and logs them', async () => {
      const esError = createEsError(503, 'unavailable');
      readService.query.mockRejectedValue(esError);

      await callRoute('POST', AI_INDEX_QUERY_PATH, { body: queryBody });

      expect(logger.error).toHaveBeenCalledWith(esError.stack);
      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 503,
        body: { message: 'unavailable: unavailable' },
      });
    });

    describe('body validation', () => {
      const validateBody = (body: unknown) => {
        const { validate } = getRoute('POST', AI_INDEX_QUERY_PATH);
        if (validate === false || !validate.request?.body) {
          throw new Error('expected a body schema');
        }
        return validate.request.body.validate(body);
      };

      it('accepts a full body', () => {
        expect(() =>
          validateBody({
            query: 'FROM a',
            params: { s: 'x', n: 1, b: true },
            limit: 5,
            user_id: 'alice',
          })
        ).not.toThrow();
      });

      it('bounds user_id', () => {
        expect(() => validateBody({ query: 'FROM a', user_id: '' })).toThrow(/user_id/);
        expect(() =>
          validateBody({ query: 'FROM a', user_id: 'u'.repeat(MAX_AI_INDEX_USER_ID_LENGTH + 1) })
        ).toThrow(/user_id/);
      });

      it('requires a non-empty query', () => {
        expect(() => validateBody({})).toThrow(/query/);
        expect(() => validateBody({ query: '' })).toThrow();
      });

      it('bounds the query length', () => {
        expect(() => validateBody({ query: 'a'.repeat(MAX_AI_INDEX_QUERY_LENGTH) })).not.toThrow();
        expect(() => validateBody({ query: 'a'.repeat(MAX_AI_INDEX_QUERY_LENGTH + 1) })).toThrow();
      });

      it('requires an integer limit within bounds', () => {
        expect(() => validateBody({ query: 'FROM a', limit: 1 })).not.toThrow();
        expect(() =>
          validateBody({ query: 'FROM a', limit: MAX_AI_INDEX_QUERY_LIMIT })
        ).not.toThrow();
        expect(() => validateBody({ query: 'FROM a', limit: 0 })).toThrow();
        expect(() => validateBody({ query: 'FROM a', limit: -5 })).toThrow();
        expect(() => validateBody({ query: 'FROM a', limit: 1.5 })).toThrow(/integer/);
        expect(() =>
          validateBody({ query: 'FROM a', limit: MAX_AI_INDEX_QUERY_LIMIT + 1 })
        ).toThrow();
      });

      it('bounds param count, key length, and value length', () => {
        const tooMany = Object.fromEntries(
          Array.from({ length: MAX_AI_INDEX_QUERY_PARAMS + 1 }, (_, i) => [`p${i}`, i])
        );
        expect(() => validateBody({ query: 'FROM a', params: tooMany })).toThrow(/entries/);
        expect(() =>
          validateBody({
            query: 'FROM a',
            params: { ['k'.repeat(MAX_AI_INDEX_QUERY_PARAM_KEY_LENGTH + 1)]: 1 },
          })
        ).toThrow();
        expect(() =>
          validateBody({
            query: 'FROM a',
            params: { v: 'x'.repeat(MAX_AI_INDEX_QUERY_PARAM_VALUE_LENGTH + 1) },
          })
        ).toThrow();
      });

      it('rejects non-scalar param values', () => {
        expect(() => validateBody({ query: 'FROM a', params: { v: null } })).toThrow();
        expect(() => validateBody({ query: 'FROM a', params: { v: [1] } })).toThrow();
        expect(() => validateBody({ query: 'FROM a', params: { v: { a: 1 } } })).toThrow();
      });
    });
  });

  describe('GET /api/context_engine/ai_index/{aiIndexId}/_describe', () => {
    const contextBlock = 'AI index: a\nQuery with ES|QL against: ai-index-idx-a\n\nFields\n(none)';
    const description = { response: contextBlock } satisfies DescribeAiIndexResponse;

    it('builds the read service from the current user client and request, then describes', async () => {
      readService.describe.mockResolvedValue(description);

      const request = httpServerMock.createKibanaRequest({ params: { aiIndexId: 'a' } });
      await getRoute('GET', AI_INDEX_DESCRIBE_PATH).handler(createContext(), request, response);

      expect(readServiceParams).toHaveLength(1);
      expect(readServiceParams[0].request).toBe(request);
      expect(readServiceParams[0].esClient).toMatchObject({ search: esSearch, get: esGet });
      expect(readService.describe).toHaveBeenCalledWith('a', { userId: undefined });
      expect(response.ok).toHaveBeenCalledWith({ body: description });
    });

    it('passes user_id from the query string to the read service', async () => {
      readService.describe.mockResolvedValue(description);

      await callRoute('GET', AI_INDEX_DESCRIBE_PATH, {
        params: { aiIndexId: 'a' },
        query: { user_id: 'alice' },
      });

      expect(readService.describe).toHaveBeenCalledWith('a', { userId: 'alice' });
    });

    it('returns 404 when the AI Index does not exist', async () => {
      readService.describe.mockRejectedValue(new AiIndexNotFoundError('missing'));

      await callRoute('GET', AI_INDEX_DESCRIBE_PATH, { params: { aiIndexId: 'missing' } });

      expect(response.notFound).toHaveBeenCalledWith({
        body: { message: "AI index 'missing' not found" },
      });
    });

    it('returns 403 when the caller cannot read the backing indices', async () => {
      readService.describe.mockRejectedValue(new AiIndexNotReadableError('a'));

      await callRoute('GET', AI_INDEX_DESCRIBE_PATH, { params: { aiIndexId: 'a' } });

      expect(response.forbidden).toHaveBeenCalledWith({
        body: { message: expect.stringContaining("AI index 'a' is not readable") },
      });
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('does not report a backing index that cannot be searched as forbidden', async () => {
      readService.describe.mockRejectedValue(
        new Error("AI index 'a' is not available: index_closed_exception")
      );

      await callRoute('GET', AI_INDEX_DESCRIBE_PATH, { params: { aiIndexId: 'a' } });

      expect(response.forbidden).not.toHaveBeenCalled();
      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 500,
        body: { message: "AI index 'a' is not available: index_closed_exception" },
      });
    });

    it('returns 400 when the field metadata exceeds the size cap', async () => {
      readService.describe.mockRejectedValue(
        new AiIndexDescribeResponseTooLargeError(20 * 1024 * 1024)
      );

      await callRoute('GET', AI_INDEX_DESCRIBE_PATH, { params: { aiIndexId: 'a' } });

      expect(response.badRequest).toHaveBeenCalledWith({
        body: { message: expect.stringContaining('20MB') },
      });
    });

    it('passes Elasticsearch 4xx errors through with their status', async () => {
      readService.describe.mockRejectedValue(createEsError(403, 'security_exception'));

      await callRoute('GET', AI_INDEX_DESCRIBE_PATH, { params: { aiIndexId: 'a' } });

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 403,
        body: { message: expect.stringContaining('security_exception') },
      });
    });

    it('returns Elasticsearch 5xx errors with their status code and logs them', async () => {
      const esError = createEsError(503, 'unavailable');
      readService.describe.mockRejectedValue(esError);

      await callRoute('GET', AI_INDEX_DESCRIBE_PATH, { params: { aiIndexId: 'a' } });

      expect(logger.error).toHaveBeenCalledWith(esError.stack);
      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 503,
        body: { message: 'unavailable: unavailable' },
      });
    });
  });

  describe('GET /internal/context_engine/ai_index/{aiIndexId}/kis', () => {
    const rows = (values: unknown[][]) => ({
      columns: [
        { name: '_index' },
        { name: 'id' },
        { name: 'type' },
        { name: 'title' },
        { name: 'updated_at' },
        { name: 'ki_status' },
      ],
      values,
    });
    const probe = {
      columns: [
        'id',
        '@timestamp',
        'updated_at',
        'type',
        'title',
        'governance.lifecycle.status',
      ].map((name) => ({
        name,
      })),
      values: [],
    };
    const totals = (total: number) => ({ columns: [{ name: 'total' }], values: [[total]] });
    const buckets = (values: unknown[][]) => ({
      columns: [{ name: 'count' }, { name: 'type' }],
      values,
    });

    const validateListKisQuery = (query: unknown) =>
      getQuerySchema('GET', AI_INDEX_KI_LIST_PATH).validate(query);

    it('accepts scalar status as sent by ?status=deleted', () => {
      expect(() => validateListKisQuery({ size: 25, status: 'deleted' })).not.toThrow();
    });

    it('accepts expired in status and the title sort', () => {
      expect(() =>
        validateListKisQuery({ size: 25, status: ['active', 'expired'], sort: 'title' })
      ).not.toThrow();
      expect(() => validateListKisQuery({ size: 25, status: 'expired' })).not.toThrow();
    });

    it('defaults sort to updated and rejects unknown sort values', () => {
      expect(validateListKisQuery({ size: 25 })).toEqual(
        expect.objectContaining({ sort: 'updated' })
      );
      expect(() => validateListKisQuery({ size: 25, sort: 'type' })).toThrow();
    });

    it('rejects more statuses than exist', () => {
      expect(() =>
        validateListKisQuery({
          size: 25,
          status: ['active', 'deleted', 'verification_failed', 'expired', 'active'],
        })
      ).toThrow();
    });

    it('passes sort to the list query', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery
        .mockResolvedValueOnce(probe)
        .mockResolvedValueOnce(rows([]))
        .mockResolvedValueOnce(totals(0))
        .mockResolvedValueOnce(buckets([]));

      await callRoute('GET', AI_INDEX_KI_LIST_PATH, {
        params: { aiIndexId: 'customer_support' },
        query: { size: 25, sort: 'title' },
      });

      expect(esEsqlQuery.mock.calls[1][0].query).toContain(
        'SORT title_sort ASC NULLS LAST, id ASC'
      );
    });

    it('returns the current Knowledge Indicators from the destination', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery
        .mockResolvedValueOnce(probe)
        .mockResolvedValueOnce(
          rows([[kiBackingIndex, 'ki-1', 'playbook', 'Refund playbook', null, 'active']])
        )
        .mockResolvedValueOnce(totals(12))
        .mockResolvedValueOnce(buckets([[12, 'playbook']]));

      await callRoute('GET', AI_INDEX_KI_LIST_PATH, {
        params: { aiIndexId: 'customer_support' },
        query: { size: 25 },
      });

      expect(aiIndexService.get).toHaveBeenCalledWith('customer_support', 'default');
      expect(esEsqlQuery.mock.calls[0][0].query).toBe(
        `FROM "${aiIndexItem.dest.value}" METADATA _id, _index\n| LIMIT 0`
      );
      expect(esEsqlQuery.mock.calls[1][0].query).toContain('| LIMIT 25');
      expect(response.ok).toHaveBeenCalledWith({
        body: {
          total: 12,
          summary: {
            total: 12,
            counts_by_type: [{ type: 'playbook', count: 12 }],
          },
          kis: [
            {
              id: 'ki-1',
              index: kiBackingIndex,
              type: 'playbook',
              title: 'Refund playbook',
              status: 'active',
            },
          ],
        },
      });
    });

    it('passes status to the list query', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery
        .mockResolvedValueOnce(probe)
        .mockResolvedValueOnce(rows([]))
        .mockResolvedValueOnce(totals(0))
        .mockResolvedValueOnce(buckets([]));

      await callRoute('GET', AI_INDEX_KI_LIST_PATH, {
        params: { aiIndexId: 'customer_support' },
        query: { size: 25, status: ['deleted'] },
      });

      expect(esEsqlQuery.mock.calls[1][0].query).toContain('WHERE ki_status IN ("deleted")');
    });

    it('passes type filter to Elasticsearch', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery
        .mockResolvedValueOnce(probe)
        .mockResolvedValueOnce(rows([]))
        .mockResolvedValueOnce({
          columns: [{ name: 'total' }, { name: 'filtered' }],
          values: [[0, 0]],
        })
        .mockResolvedValueOnce(buckets([]));

      await callRoute('GET', AI_INDEX_KI_LIST_PATH, {
        params: { aiIndexId: 'customer_support' },
        query: {
          size: 10,
          type: 'fact',
        },
      });

      expect(esEsqlQuery.mock.calls[1][0]).toEqual({
        query: expect.stringContaining('| WHERE type == ?type'),
        params: [{ type: 'fact' }],
      });
    });

    it('passes search query to Elasticsearch', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery
        .mockResolvedValueOnce(probe)
        .mockResolvedValueOnce(rows([]))
        .mockResolvedValueOnce(totals(0))
        .mockResolvedValueOnce(buckets([]));

      await callRoute('GET', AI_INDEX_KI_LIST_PATH, {
        params: { aiIndexId: 'customer_support' },
        query: { size: 25, query: 'refund policy' },
      });

      expect(esEsqlQuery.mock.calls[1][0]).toEqual({
        query: expect.stringContaining(
          'MATCH(title, ?searchQuery, {"fuzziness":"AUTO", "boost": 2})'
        ),
        params: [{ searchQuery: 'refund policy' }],
      });
    });

    describe('query validation', () => {
      const validateQuery = (queryParams: unknown) => {
        const { validate } = getRoute('GET', AI_INDEX_KI_LIST_PATH);
        if (validate === false || !validate.request?.query) {
          throw new Error('expected a query schema');
        }
        return validate.request.query.validate(queryParams);
      };

      it('accepts a bounded search query', () => {
        expect(() =>
          validateQuery({ query: 'a'.repeat(MAX_KI_SEARCH_QUERY_LENGTH) })
        ).not.toThrow();
        expect(() =>
          validateQuery({ query: 'a'.repeat(MAX_KI_SEARCH_QUERY_LENGTH + 1) })
        ).toThrow();
      });

      it('rejects a decimal size', () => {
        expect(() => validateQuery({ size: 2.5 })).toThrow('[size]: must be an integer');
        expect(() => validateQuery({ size: 0 })).not.toThrow();
      });

      it('accepts exclude_types as a string or a bounded array of bounded strings', () => {
        expect(validateQuery({ exclude_types: 'faq' })).toEqual(
          expect.objectContaining({ exclude_types: 'faq' })
        );
        expect(validateQuery({ exclude_types: ['faq', 'policy'] })).toEqual(
          expect.objectContaining({ exclude_types: ['faq', 'policy'] })
        );
        const maxTypes = Array.from({ length: MAX_KI_EXCLUDE_TYPES }, (_, i) => `t${i}`);
        expect(() => validateQuery({ exclude_types: maxTypes })).not.toThrow();
        expect(() => validateQuery({ exclude_types: [...maxTypes, 'one-more'] })).toThrow(
          '[exclude_types]'
        );
        expect(() =>
          validateQuery({ exclude_types: 'a'.repeat(MAX_KI_TYPE_FILTER_LENGTH) })
        ).not.toThrow();
        expect(() =>
          validateQuery({ exclude_types: 'a'.repeat(MAX_KI_TYPE_FILTER_LENGTH + 1) })
        ).toThrow('[exclude_types]');
        expect(() => validateQuery({ exclude_types: '' })).toThrow('[exclude_types]');
      });

      it('accepts untyped as a boolean', () => {
        expect(validateQuery({ untyped: 'true' })).toEqual(
          expect.objectContaining({ untyped: true })
        );
        expect(() => validateQuery({ untyped: 'maybe' })).toThrow('[untyped]');
      });
    });

    it('passes exclude_types to Elasticsearch as params, a single value as a list', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery
        .mockResolvedValueOnce(probe)
        .mockResolvedValueOnce(rows([]))
        .mockResolvedValueOnce({
          columns: [{ name: 'total' }, { name: 'filtered' }],
          values: [[5, 2]],
        })
        .mockResolvedValueOnce(buckets([]));

      await callRoute('GET', AI_INDEX_KI_LIST_PATH, {
        params: { aiIndexId: 'customer_support' },
        query: { size: 25, exclude_types: 'faq' },
      });

      expect(esEsqlQuery.mock.calls[1][0]).toEqual({
        query: expect.stringContaining('| WHERE (type IS NULL OR type NOT IN (?excludeType0))'),
        params: [{ excludeType0: 'faq' }],
      });
      expect(response.ok).toHaveBeenCalledWith({
        body: expect.objectContaining({ total: 2, summary: { total: 5, counts_by_type: [] } }),
      });
    });

    it('lists only KIs without a filterable type when untyped is true', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery
        .mockResolvedValueOnce(probe)
        .mockResolvedValueOnce(rows([]))
        .mockResolvedValueOnce({
          columns: [{ name: 'total' }, { name: 'filtered' }],
          values: [[5, 1]],
        })
        .mockResolvedValueOnce(buckets([]));

      await callRoute('GET', AI_INDEX_KI_LIST_PATH, {
        params: { aiIndexId: 'customer_support' },
        query: { size: 25, untyped: true },
      });

      expect(esEsqlQuery.mock.calls[1][0].query).toContain(
        `| WHERE (type IS NULL OR BYTE_LENGTH(type) > ${MAX_KI_TYPE_FILTER_LENGTH})`
      );
      expect(response.ok).toHaveBeenCalledWith({
        body: expect.objectContaining({ total: 1 }),
      });
    });

    it('returns 404 when the AI Index does not exist', async () => {
      aiIndexService.get.mockRejectedValue(new AiIndexNotFoundError('missing'));

      await callRoute('GET', AI_INDEX_KI_LIST_PATH, {
        params: { aiIndexId: 'missing' },
      });

      expect(response.notFound).toHaveBeenCalled();
    });

    it('returns an empty list when the backing store does not exist yet', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery.mockRejectedValueOnce(
        new errors.ResponseError({
          statusCode: 400,
          body: { error: { type: 'verification_exception', reason: 'Unknown index [x]' } },
          warnings: [],
          meta: {} as never,
        })
      );

      await callRoute('GET', AI_INDEX_KI_LIST_PATH, {
        params: { aiIndexId: 'customer_support' },
        query: { size: 25 },
      });

      expect(esEsqlQuery).toHaveBeenCalledTimes(1);
      expect(response.ok).toHaveBeenCalledWith({
        body: {
          total: 0,
          summary: {
            total: 0,
            counts_by_type: [],
          },
          kis: [],
        },
      });
    });
  });

  describe('GET /internal/context_engine/ai_index/{aiIndexId}/kis/_type_counts', () => {
    const probe = {
      columns: [
        'id',
        '@timestamp',
        'updated_at',
        'type',
        'title',
        'governance.lifecycle.status',
      ].map((name) => ({ name })),
      values: [],
    };
    const typeCounts = (rows: Array<[string, number]>) => {
      const total = rows.reduce((sum, [, count]) => sum + count, 0);
      return {
        columns: [{ name: 'count' }, { name: 'group_type' }, { name: 'total' }],
        values: rows.map(([type, count]) => [count, type, total]),
      };
    };

    const validateQuery = (query: unknown) =>
      getQuerySchema('GET', AI_INDEX_KI_TYPE_COUNTS_PATH).validate(query);

    const validateResponse = (body: unknown) => listKiTypeCountsResponseSchema().validate(body);

    it('accepts types as a string or a bounded array of bounded strings', () => {
      expect(validateQuery({ types: 'fact.*' })).toEqual(
        expect.objectContaining({ types: 'fact.*' })
      );
      expect(validateQuery({ types: ['fact.*', 'entity.*'] })).toEqual(
        expect.objectContaining({ types: ['fact.*', 'entity.*'] })
      );
      const maxPatterns = Array.from({ length: MAX_KI_TYPE_COUNTS_PATTERNS }, (_, i) => `t${i}.*`);
      expect(() => validateQuery({ types: maxPatterns })).not.toThrow();
      expect(() => validateQuery({ types: [...maxPatterns, 'one-more'] })).toThrow('[types]');
      expect(() => validateQuery({ types: 'a'.repeat(MAX_KI_TYPE_FILTER_LENGTH) })).not.toThrow();
      expect(() => validateQuery({ types: 'a'.repeat(MAX_KI_TYPE_FILTER_LENGTH + 1) })).toThrow(
        '[types]'
      );
      expect(() => validateQuery({ types: '' })).toThrow('[types]');
    });

    it('passes types to Elasticsearch as params, a single value as a list', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery.mockResolvedValueOnce(probe).mockResolvedValueOnce(typeCounts([['faq', 2]]));

      await callRoute('GET', AI_INDEX_KI_TYPE_COUNTS_PATH, {
        params: { aiIndexId: 'customer_support' },
        query: { types: 'fact.*' },
      });

      expect(esEsqlQuery.mock.calls[1][0]).toEqual({
        query: expect.stringContaining('WHERE type LIKE (?typePattern0)'),
        params: [{ typePattern0: 'fact.*' }],
        allow_partial_results: false,
      });
      expect(response.ok).toHaveBeenCalledWith({
        body: { types: [{ type: 'faq', count: 2 }], truncated: false, total: 2, untyped: 0 },
      });
    });

    it('passes types to Elasticsearch as params when types is an array', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery.mockResolvedValueOnce(probe).mockResolvedValueOnce(typeCounts([['faq', 2]]));

      await callRoute('GET', AI_INDEX_KI_TYPE_COUNTS_PATH, {
        params: { aiIndexId: 'customer_support' },
        query: { types: ['fact.*', 'entity.*'] },
      });

      expect(esEsqlQuery.mock.calls[1][0]).toEqual({
        query: expect.stringContaining('WHERE type LIKE (?typePattern0, ?typePattern1)'),
        params: [{ typePattern0: 'fact.*' }, { typePattern1: 'entity.*' }],
        allow_partial_results: false,
      });
    });

    it('counts all types without params when types is omitted', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery.mockResolvedValueOnce(probe).mockResolvedValueOnce(
        typeCounts([
          ['faq', 2],
          ['policy', 1],
        ])
      );

      await callRoute('GET', AI_INDEX_KI_TYPE_COUNTS_PATH, {
        params: { aiIndexId: 'customer_support' },
      });

      expect(esEsqlQuery.mock.calls[1][0]).toEqual({
        query: expect.not.stringContaining('type LIKE'),
        allow_partial_results: false,
      });
      expect(esEsqlQuery.mock.calls[1][0].params).toBeUndefined();
      expect(response.ok).toHaveBeenCalledWith({
        body: {
          types: [
            { type: 'faq', count: 2 },
            { type: 'policy', count: 1 },
          ],
          truncated: false,
          total: 3,
          untyped: 0,
        },
      });
    });

    it('returns type counts, reads as the current user and audits the read', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery.mockResolvedValueOnce(probe).mockResolvedValueOnce(typeCounts([['faq', 2]]));

      await callRoute('GET', AI_INDEX_KI_TYPE_COUNTS_PATH, {
        params: { aiIndexId: 'customer_support' },
      });

      expect(aiIndexService.get).toHaveBeenCalledWith('customer_support', 'default');
      const expectedBody = {
        types: [{ type: 'faq', count: 2 }],
        truncated: false,
        total: 2,
        untyped: 0,
      };
      expect(response.ok).toHaveBeenCalledWith({ body: expectedBody });
      expect(validateResponse(expectedBody)).toEqual(expectedBody);
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_list', outcome: 'success' }),
        })
      );
    });

    it('returns 404 and audits the failure when the AI Index does not exist', async () => {
      aiIndexService.get.mockRejectedValue(new AiIndexNotFoundError('missing'));

      await callRoute('GET', AI_INDEX_KI_TYPE_COUNTS_PATH, { params: { aiIndexId: 'missing' } });

      expect(response.notFound).toHaveBeenCalled();
      expect(esEsqlQuery).not.toHaveBeenCalled();
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_list', outcome: 'failure' }),
        })
      );
    });

    it('returns 403 and audits the failure when the AI Index is not readable', async () => {
      aiIndexService.get.mockRejectedValue(new AiIndexNotReadableError('customer_support'));

      await callRoute('GET', AI_INDEX_KI_TYPE_COUNTS_PATH, {
        params: { aiIndexId: 'customer_support' },
      });

      expect(response.forbidden).toHaveBeenCalledWith({
        body: { message: expect.stringContaining("AI index 'customer_support' is not readable") },
      });
      expect(esEsqlQuery).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_list', outcome: 'failure' }),
        })
      );
    });

    it('forwards Elasticsearch 4xx status codes from the type counts query', async () => {
      const esError = createEsError(400, 'verification_exception');
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery.mockResolvedValueOnce(probe).mockRejectedValueOnce(esError);

      await callRoute('GET', AI_INDEX_KI_TYPE_COUNTS_PATH, {
        params: { aiIndexId: 'customer_support' },
      });

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 400,
        body: { message: 'verification_exception: verification_exception' },
      });
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_list', outcome: 'failure' }),
        })
      );
    });

    it('returns 500 and audits the failure when the type counts query fails unexpectedly', async () => {
      const boom = new Error('boom');
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery.mockResolvedValueOnce(probe).mockRejectedValueOnce(boom);

      await callRoute('GET', AI_INDEX_KI_TYPE_COUNTS_PATH, {
        params: { aiIndexId: 'customer_support' },
      });

      expect(logger.error).toHaveBeenCalledWith(boom.stack);
      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 500,
        body: { message: 'boom' },
      });
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_list', outcome: 'failure' }),
        })
      );
    });

    it('rejects more than MAX_KI_TYPE_COUNTS types in the response schema', () => {
      const types = Array.from({ length: MAX_KI_TYPE_COUNTS + 1 }, (_, i) => ({
        type: `type-${i}`,
        count: 1,
      }));

      expect(() => validateResponse({ types, truncated: true, total: 1001, untyped: 0 })).toThrow();
    });

    it('rejects an empty type string in the response schema', () => {
      expect(() =>
        validateResponse({
          types: [{ type: '', count: 1 }],
          truncated: false,
          total: 1,
          untyped: 0,
        })
      ).toThrow();
    });

    it('rejects a response without truncated in the response schema', () => {
      expect(() => validateResponse({ types: [{ type: 'faq', count: 1 }] })).toThrow();
    });

    it('accepts the status and search filters of the list', () => {
      expect(validateQuery({ status: 'active', query: 'cluster' })).toEqual(
        expect.objectContaining({ status: 'active', query: 'cluster' })
      );
      expect(validateQuery({ status: ['active', 'expired'] })).toEqual(
        expect.objectContaining({ status: ['active', 'expired'] })
      );
      expect(() => validateQuery({ status: 'unknown' })).toThrow('[status]');
      expect(() => validateQuery({ query: '' })).toThrow('[query]');
      expect(() => validateQuery({ query: 'a'.repeat(MAX_KI_SEARCH_QUERY_LENGTH + 1) })).toThrow(
        '[query]'
      );
    });

    it('counts only the KIs that match the status and search filters', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery
        .mockResolvedValueOnce(probe)
        .mockResolvedValueOnce(typeCounts([['fact.glossary', 1]]));

      await callRoute('GET', AI_INDEX_KI_TYPE_COUNTS_PATH, {
        params: { aiIndexId: 'customer_support' },
        query: { status: 'expired', query: 'cluster' },
      });

      expect(esEsqlQuery.mock.calls[1][0]).toEqual({
        query: expect.stringContaining('WHERE ki_status IN ("expired")'),
        params: [{ searchQuery: 'cluster' }],
        allow_partial_results: false,
      });
      expect(response.ok).toHaveBeenCalledWith({
        body: {
          types: [{ type: 'fact.glossary', count: 1 }],
          truncated: false,
          total: 1,
          untyped: 0,
        },
      });
    });
  });

  describe('GET /internal/context_engine/ai_index/{aiIndexId}/kis/_histogram', () => {
    const probe = {
      columns: ['id', '@timestamp', 'updated_at', 'type', 'title'].map((name) => ({ name })),
      values: [],
    };

    it('returns 30 daily buckets for the AI Index dest and audits the read', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esEsqlQuery.mockResolvedValueOnce(probe).mockResolvedValueOnce({
        columns: [{ name: 'count' }, { name: 'day' }],
        values: [],
      });

      await callRoute('GET', AI_INDEX_KI_HISTOGRAM_PATH, {
        params: { aiIndexId: 'customer_support' },
      });

      expect(aiIndexService.get).toHaveBeenCalledWith('customer_support', 'default');
      expect(esEsqlQuery.mock.calls[1][0].query).toContain(
        'FROM "ai-index-ds-customer_support" METADATA _id, _index'
      );
      expect(response.ok).toHaveBeenCalledWith({
        body: { buckets: expect.objectContaining({ length: 30 }) },
      });
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_list', outcome: 'success' }),
        })
      );
    });

    it('returns 404 and audits the failure when the AI Index does not exist', async () => {
      aiIndexService.get.mockRejectedValue(new AiIndexNotFoundError('missing'));

      await callRoute('GET', AI_INDEX_KI_HISTOGRAM_PATH, { params: { aiIndexId: 'missing' } });

      expect(response.notFound).toHaveBeenCalled();
      expect(esEsqlQuery).not.toHaveBeenCalled();
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_list', outcome: 'failure' }),
        })
      );
    });
  });

  describe('GET /internal/context_engine/ai_index/{aiIndexId}/kis/{kiId}', () => {
    const validateGetKiQuery = (query: unknown) =>
      getQuerySchema('GET', AI_INDEX_KI_BY_ID_PATH).validate(query);

    it('rejects expired lifecycle_status', () => {
      expect(() =>
        validateGetKiQuery({ index: kiBackingIndex, lifecycle_status: 'expired' })
      ).toThrow();
    });

    it('accepts scalar lifecycle_status as sent by ?lifecycle_status=deleted', () => {
      expect(() =>
        validateGetKiQuery({ index: kiBackingIndex, lifecycle_status: 'deleted' })
      ).not.toThrow();
    });

    it('returns a deleted KI when lifecycle_status is a single query value', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esSearch.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'generated-es-id',
              _index: kiBackingIndex,
              _source: {
                id: 'ki-1',
                type: 'playbook',
                governance: { lifecycle: { status: 'deleted' } },
              },
            },
          ],
        },
      });

      await callRoute('GET', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'ki-1' },
        query: { index: kiBackingIndex, lifecycle_status: 'deleted' },
      });

      expect(response.ok).toHaveBeenCalledWith({
        body: {
          id: 'ki-1',
          document: {
            id: 'ki-1',
            type: 'playbook',
            governance: { lifecycle: { status: 'deleted' } },
          },
          resolved_references: [],
        },
      });
    });

    it('returns the stored Knowledge Indicator document', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esSearch.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'ki-1',
              _index: kiBackingIndex,
              _source: {
                type: 'playbook',
                title: 'Refund playbook',
                content: 'Verify the order first.',
              },
            },
          ],
        },
      });

      await callRoute('GET', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'ki-1' },
        query: { index: kiBackingIndex },
      });

      expect(esSearch).toHaveBeenCalledWith(
        expect.objectContaining({
          index: aiIndexItem.dest.value,
          query: kiIdQuery('ki-1'),
          // A data stream dest fetches the tie window of newest revisions.
          size: 10,
          seq_no_primary_term: true,
          _source: true,
        }),
        { signal: undefined }
      );
      expect(response.ok).toHaveBeenCalledWith({
        body: {
          id: 'ki-1',
          document: {
            type: 'playbook',
            title: 'Refund playbook',
            content: 'Verify the order first.',
          },
          resolved_references: [],
        },
      });
    });

    it('returns its references labelled from the KIs they point at, as seen in the space', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esSearch
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'generated-es-id',
                _index: kiBackingIndex,
                _source: {
                  id: 'relationship-1',
                  type: 'memory.relationship',
                  references: [
                    { uri: 'ki://entity-a', relation: 'relates_to', description: 'from' },
                    { uri: 'session://conversation-1/turn-1', relation: 'derived_from' },
                  ],
                },
              },
            ],
          },
        })
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'collapsed',
                _index: 'other-backing-index',
                inner_hits: {
                  revisions: {
                    hits: {
                      hits: [
                        {
                          _id: 'revision-1',
                          _index: 'other-backing-index',
                          sort: [1],
                          _source: {
                            id: 'entity-a',
                            title: 'Team Search',
                            permissions: { kibana: { privileges: [{ space: defaultSpaceId }] } },
                          },
                        },
                      ],
                    },
                  },
                },
              },
            ],
          },
        });

      await callRoute('GET', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'relationship-1' },
        query: { index: kiBackingIndex },
      });

      expect(esSearch).toHaveBeenLastCalledWith(
        expect.objectContaining({ query: { terms: { id: ['entity-a'] } } }),
        { signal: undefined }
      );
      expect(response.ok).toHaveBeenCalledWith({
        body: expect.objectContaining({
          resolved_references: [
            {
              uri: 'ki://entity-a',
              relation: 'relates_to',
              kind: 'ki',
              id: 'entity-a',
              label: 'Team Search',
              target: { index: 'other-backing-index', status: 'active' },
            },
            { uri: 'session://conversation-1/turn-1', relation: 'derived_from', kind: 'other' },
          ],
        }),
      });
    });

    it('still returns the KI when its data stream cannot collapse on id', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esSearch
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'generated-es-id',
                _index: kiBackingIndex,
                _source: {
                  id: 'relationship-1',
                  type: 'memory.relationship',
                  references: [{ uri: 'ki://entity-a', relation: 'relates_to' }],
                },
              },
            ],
          },
        })
        .mockRejectedValueOnce(
          new errors.ResponseError(
            elasticsearchClientMock.createApiResponse({
              statusCode: 400,
              body: { error: { type: 'search_phase_execution_exception' } },
            })
          )
        );
      esMsearch.mockResolvedValue({
        responses: [
          {
            hits: {
              hits: [
                {
                  _id: 'revision-1',
                  _index: kiBackingIndex,
                  sort: [1],
                  _source: { id: 'entity-a', title: 'Team Search' },
                },
              ],
            },
          },
        ],
      });

      await callRoute('GET', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'relationship-1' },
        query: { index: kiBackingIndex },
      });

      expect(response.ok).toHaveBeenCalledWith({
        body: expect.objectContaining({
          id: 'relationship-1',
          resolved_references: [
            {
              uri: 'ki://entity-a',
              relation: 'relates_to',
              kind: 'ki',
              id: 'entity-a',
              label: 'Team Search',
              target: { index: kiBackingIndex, status: 'active' },
            },
          ],
        }),
      });
    });

    it('returns the KI with its references as stored when looking them up fails', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esSearch
        .mockResolvedValueOnce({
          hits: {
            hits: [
              {
                _id: 'generated-es-id',
                _index: kiBackingIndex,
                _source: {
                  id: 'relationship-1',
                  type: 'memory.relationship',
                  references: [
                    { uri: 'ki://entity-a', relation: 'relates_to', description: 'Team Search' },
                  ],
                },
              },
            ],
          },
        })
        .mockRejectedValueOnce(
          new errors.ResponseError(
            elasticsearchClientMock.createApiResponse({
              statusCode: 500,
              body: { error: { type: 'search_phase_execution_exception' } },
            })
          )
        );

      await callRoute('GET', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'relationship-1' },
        query: { index: kiBackingIndex },
      });

      expect(response.ok).toHaveBeenCalledWith({
        body: expect.objectContaining({
          id: 'relationship-1',
          resolved_references: [
            {
              uri: 'ki://entity-a',
              relation: 'relates_to',
              kind: 'ki',
              id: 'entity-a',
              label: 'Team Search',
            },
          ],
        }),
      });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining("Could not look up the references of KI 'relationship-1'")
      );
    });

    it('passes lifecycle_status to getKi', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esSearch.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'generated-es-id',
              _index: kiBackingIndex,
              _source: {
                id: 'ki-1',
                type: 'playbook',
                governance: { lifecycle: { status: 'deleted' } },
              },
            },
          ],
        },
      });

      await callRoute('GET', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'ki-1' },
        query: { index: kiBackingIndex, lifecycle_status: ['deleted'] },
      });

      expect(response.ok).toHaveBeenCalledWith({
        body: {
          id: 'ki-1',
          document: {
            id: 'ki-1',
            type: 'playbook',
            governance: { lifecycle: { status: 'deleted' } },
          },
          resolved_references: [],
        },
      });
    });

    it('returns 404 when lifecycle_status excludes the stored KI', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esSearch.mockResolvedValue({
        hits: {
          hits: [
            {
              _id: 'ki-1',
              _index: kiBackingIndex,
              _source: { type: 'playbook', title: 'Still active' },
            },
          ],
        },
      });

      await callRoute('GET', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'ki-1' },
        query: { index: kiBackingIndex, lifecycle_status: ['deleted'] },
      });

      expect(response.notFound).toHaveBeenCalledWith({
        body: { message: new KiNotFoundError('customer_support', 'ki-1').message },
      });
    });

    it('returns 404 when the KI does not exist', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esSearch.mockResolvedValue({
        hits: {
          hits: [],
        },
      });

      await callRoute('GET', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'missing' },
        query: { index: kiBackingIndex },
      });

      expect(response.notFound).toHaveBeenCalledWith({
        body: { message: new KiNotFoundError('customer_support', 'missing').message },
      });
    });

    it('returns 404 when the index is outside the AI Index dest', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esSearch.mockResolvedValue({
        hits: {
          hits: [],
        },
      });

      await callRoute('GET', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'ki-1' },
        query: { index: 'logs-*' },
      });

      expect(response.notFound).toHaveBeenCalledWith({
        body: { message: new KiNotFoundError('customer_support', 'ki-1').message },
      });
    });

    it('returns 404 when the AI Index does not exist', async () => {
      aiIndexService.get.mockRejectedValue(new AiIndexNotFoundError('missing'));

      await callRoute('GET', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'missing', kiId: 'ki-1' },
        query: { index: kiBackingIndex },
      });

      expect(response.notFound).toHaveBeenCalled();
    });
  });

  describe('GET /internal/context_engine/ai_index/{aiIndexId}/kis/{kiId}/_connections', () => {
    const validateQuery = (query: unknown) =>
      getQuerySchema('GET', AI_INDEX_KI_CONNECTIONS_PATH).validate(query);

    const relationshipHit = {
      _id: 'collapsed-relationship-1',
      _index: kiBackingIndex,
      inner_hits: {
        revisions: {
          hits: {
            hits: [
              {
                _id: 'relationship-1-rev',
                _index: kiBackingIndex,
                sort: [1],
                _source: {
                  id: 'relationship-1',
                  title: 'Team Search hosts Kibana',
                  attributes: {
                    'relationship.relation': 'hosts',
                    'memory.key': 'entity-a|hosts|entity-b',
                  },
                  references: [
                    { uri: 'ki://entity-a', relation: 'relates_to' },
                    { uri: 'ki://entity-b', relation: 'relates_to' },
                  ],
                },
              },
            ],
          },
        },
      },
    };

    it('requires the backing index', () => {
      expect(() => validateQuery({})).toThrow();
      expect(() => validateQuery({ index: '' })).toThrow();
      expect(() => validateQuery({ index: kiBackingIndex })).not.toThrow();
    });

    it('returns the connections of the KI with their ends as seen in the space', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esSearch.mockResolvedValueOnce({ hits: { hits: [relationshipHit] } }).mockResolvedValueOnce({
        hits: {
          hits: [
            {
              _id: 'collapsed-entity-b',
              _index: 'other-backing-index',
              inner_hits: {
                revisions: {
                  hits: {
                    hits: [
                      {
                        _id: 'entity-b-rev',
                        _index: 'other-backing-index',
                        sort: [1],
                        _source: { id: 'entity-b', title: 'Kibana', type: 'entity.product' },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      });

      await callRoute('GET', AI_INDEX_KI_CONNECTIONS_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'entity-a' },
        query: { index: kiBackingIndex },
      });

      expect(aiIndexService.get).toHaveBeenCalledWith('customer_support', defaultSpaceId);
      expect(esSearch).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          index: aiIndexItem.dest.value,
          query: {
            bool: {
              filter: [
                { term: { type: 'memory.relationship' } },
                { term: { 'references.uri': 'ki://entity-a' } },
              ],
            },
          },
          collapse: expect.objectContaining({ field: 'id' }),
        }),
        { signal: undefined }
      );
      expect(esSearch).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ query: { terms: { id: ['entity-b'] } } }),
        { signal: undefined }
      );
      expect(response.ok).toHaveBeenCalledWith({
        body: {
          connections: [
            {
              relationship: {
                id: 'relationship-1',
                index: kiBackingIndex,
                title: 'Team Search hosts Kibana',
              },
              relation: 'hosts',
              direction: 'outgoing',
              ki: {
                id: 'entity-b',
                index: 'other-backing-index',
                status: 'active',
                title: 'Kibana',
                type: 'entity.product',
              },
            },
          ],
          truncated: false,
        },
      });
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_get', outcome: 'success' }),
        })
      );
    });

    it('returns no connections for a KI nothing links', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esSearch.mockResolvedValue({ hits: { hits: [] } });

      await callRoute('GET', AI_INDEX_KI_CONNECTIONS_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'entity-a' },
        query: { index: kiBackingIndex },
      });

      expect(esSearch).toHaveBeenCalledTimes(1);
      expect(response.ok).toHaveBeenCalledWith({ body: { connections: [], truncated: false } });
    });

    it('returns 404 and audits the failure when the AI Index does not exist', async () => {
      aiIndexService.get.mockRejectedValue(new AiIndexNotFoundError('missing'));

      await callRoute('GET', AI_INDEX_KI_CONNECTIONS_PATH, {
        params: { aiIndexId: 'missing', kiId: 'entity-a' },
        query: { index: kiBackingIndex },
      });

      expect(response.notFound).toHaveBeenCalled();
      expect(esSearch).not.toHaveBeenCalled();
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ action: 'ai_index_get', outcome: 'failure' }),
        })
      );
    });

    it('returns the connections with bare ends when looking the ends up fails', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      esSearch.mockResolvedValueOnce({ hits: { hits: [relationshipHit] } }).mockRejectedValueOnce(
        new errors.ResponseError(
          elasticsearchClientMock.createApiResponse({
            statusCode: 500,
            body: { error: { type: 'search_phase_execution_exception' } },
          })
        )
      );

      await callRoute('GET', AI_INDEX_KI_CONNECTIONS_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'entity-a' },
        query: { index: kiBackingIndex },
      });

      expect(response.ok).toHaveBeenCalledWith({
        body: {
          connections: [
            expect.objectContaining({
              relation: 'hosts',
              direction: 'outgoing',
              ki: { id: 'entity-b' },
            }),
          ],
          truncated: false,
        },
      });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining("Could not look up the connected KIs of KI 'entity-a'")
      );
    });
  });

  describe('PATCH /internal/context_engine/ai_index/{aiIndexId}/kis/{kiId}', () => {
    it('updates a Knowledge Indicator', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      jest.mocked(updateKi).mockResolvedValue({ id: 'ki-1', result: 'updated' });

      await callRoute('PATCH', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'ki-1' },
        body: { ki: { content: 'Updated content' } },
      });

      expect(aiIndexService.get).toHaveBeenCalledWith('customer_support', defaultSpaceId);
      expect(buildKiApiWriter).toHaveBeenCalledWith('update', defaultSpaceId);
      expect(updateKi).toHaveBeenCalledWith(
        expect.objectContaining({ search: esSearch }),
        expect.objectContaining({
          aiIndexId: 'customer_support',
          dest: aiIndexItem.dest,
          kiId: 'ki-1',
          ki: { content: 'Updated content' },
          personEdit: true,
        })
      );
      expect(analyticsService.reportKiWrite).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'update',
          aiIndexId: 'customer_support',
          outcome: 'success',
        })
      );
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'ki_update',
            outcome: 'success',
          }),
          kibana: { saved_object: { type: 'ki', id: 'ki-1' } },
        })
      );
      expect(response.ok).toHaveBeenCalledWith({
        body: { id: 'ki-1', status: 'updated' },
      });
    });

    it('rejects a body that updates fields other than content', () => {
      const { validate } = getRoute('PATCH', AI_INDEX_KI_BY_ID_PATH);
      if (validate === false || !validate.request?.body) {
        throw new Error('expected a body schema');
      }
      const bodySchema = validate.request.body;
      expect(() => bodySchema.validate({ ki: { title: 'Updated title' } })).toThrow();
      expect(() =>
        bodySchema.validate({ ki: { content: 'Updated content', title: 'Updated title' } })
      ).toThrow();
      expect(() =>
        bodySchema.validate({ ki: { content: 'Updated content', user_id: 'alice' } })
      ).toThrow(/user_id/);
    });

    it('passes the index query param as backingIndex to updateKi', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      jest.mocked(updateKi).mockResolvedValue({ id: 'ki-1', result: 'updated' });

      await callRoute('PATCH', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'ki-1' },
        query: { index: kiBackingIndex },
        body: { ki: { content: 'Updated content' } },
      });

      expect(updateKi).toHaveBeenCalledWith(
        expect.objectContaining({ search: esSearch }),
        expect.objectContaining({
          aiIndexId: 'customer_support',
          dest: aiIndexItem.dest,
          kiId: 'ki-1',
          backingIndex: kiBackingIndex,
        })
      );
    });

    it('returns 404 when the KI does not exist', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      jest.mocked(updateKi).mockRejectedValue(new KiNotFoundError('customer_support', 'missing'));

      await callRoute('PATCH', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'missing' },
        body: { ki: { content: 'Updated content' } },
      });

      expect(response.notFound).toHaveBeenCalledWith({
        body: { message: new KiNotFoundError('customer_support', 'missing').message },
      });
      expect(analyticsService.reportKiWrite).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'failure', errorType: 'NotFoundError' })
      );
    });

    it('returns 409 when the KI is soft-deleted', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      jest.mocked(updateKi).mockRejectedValue(new KiDeletedError('customer_support', 'ki-1'));

      await callRoute('PATCH', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'ki-1' },
        body: { ki: { content: 'Updated content' } },
      });

      expect(response.conflict).toHaveBeenCalledWith({
        body: { message: new KiDeletedError('customer_support', 'ki-1').message },
      });
      expect(analyticsService.reportKiWrite).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'failure', errorType: 'ConflictError' })
      );
    });
  });

  describe('DELETE /internal/context_engine/ai_index/{aiIndexId}/kis/{kiId}', () => {
    it('leaves linked relationships alone while memory is off', async () => {
      memoryFlagEnabled = false;
      aiIndexService.get.mockResolvedValue(aiIndexItem);

      await callRoute('DELETE', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'ki-1' },
      });

      expect(softDeleteKi).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ deleteLinkedRelationships: false })
      );
    });

    it('soft-deletes a Knowledge Indicator', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      jest.mocked(softDeleteKi).mockResolvedValue({ id: 'ki-1', deletedRelationshipIds: [] });
      jest.mocked(buildKiApiWriter).mockReturnValue({
        uri: 'api://context_engine.ki.delete',
        metadata: { space_id: defaultSpaceId },
      });

      await callRoute('DELETE', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'ki-1' },
      });

      expect(aiIndexService.get).toHaveBeenCalledWith('customer_support', defaultSpaceId);
      expect(buildKiApiWriter).toHaveBeenCalledWith('delete', defaultSpaceId);
      expect(softDeleteKi).toHaveBeenCalledWith(
        expect.objectContaining({ search: esSearch }),
        expect.objectContaining({
          aiIndexId: 'customer_support',
          dest: aiIndexItem.dest,
          kiId: 'ki-1',
          deleteLinkedRelationships: true,
        })
      );
      expect(analyticsService.reportKiWrite).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'delete',
          aiIndexId: 'customer_support',
          outcome: 'success',
        })
      );
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'ki_delete',
            outcome: 'success',
          }),
          kibana: { saved_object: { type: 'ki', id: 'ki-1' } },
        })
      );
      expect(response.ok).toHaveBeenCalledWith({ body: { id: 'ki-1' } });
    });

    it('audits each relationship deleted along with the KI', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      jest
        .mocked(softDeleteKi)
        .mockResolvedValue({ id: 'ki-1', deletedRelationshipIds: ['rel-1', 'rel-2'] });

      await callRoute('DELETE', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'ki-1' },
      });

      expect(
        auditLogger.log.mock.calls.map(([event]) => [
          event?.event?.action,
          event?.kibana?.saved_object?.id,
        ])
      ).toEqual([
        ['ki_delete', 'ki-1'],
        ['ki_delete', 'rel-1'],
        ['ki_delete', 'rel-2'],
      ]);
      expect(response.ok).toHaveBeenCalledWith({ body: { id: 'ki-1' } });
    });

    it('passes the index query param as backingIndex to softDeleteKi', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      jest.mocked(softDeleteKi).mockResolvedValue({ id: 'ki-1', deletedRelationshipIds: [] });

      await callRoute('DELETE', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'ki-1' },
        query: { index: kiBackingIndex },
      });

      expect(softDeleteKi).toHaveBeenCalledWith(
        expect.objectContaining({ search: esSearch }),
        expect.objectContaining({
          aiIndexId: 'customer_support',
          dest: aiIndexItem.dest,
          kiId: 'ki-1',
          backingIndex: kiBackingIndex,
        })
      );
    });

    it('returns 404 when the KI does not exist', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      jest
        .mocked(softDeleteKi)
        .mockRejectedValue(new KiNotFoundError('customer_support', 'missing'));

      await callRoute('DELETE', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'missing' },
      });

      expect(response.notFound).toHaveBeenCalledWith({
        body: { message: new KiNotFoundError('customer_support', 'missing').message },
      });
    });

    it('returns 409 on concurrent modification', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      jest.mocked(softDeleteKi).mockRejectedValue(new KiConflictError('customer_support', 'ki-1'));

      await callRoute('DELETE', AI_INDEX_KI_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'ki-1' },
      });

      expect(response.conflict).toHaveBeenCalledWith({
        body: { message: new KiConflictError('customer_support', 'ki-1').message },
      });
    });
  });

  describe('POST /internal/context_engine/ai_index/{aiIndexId}/kis/{kiId}/_restore', () => {
    it('restores a Knowledge Indicator', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      jest.mocked(restoreKi).mockResolvedValue({ id: 'ki-1' });
      jest.mocked(buildKiApiWriter).mockReturnValue({
        uri: 'api://context_engine.ki.restore',
        metadata: { space_id: defaultSpaceId },
      });

      await callRoute('POST', AI_INDEX_KI_RESTORE_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'ki-1' },
      });

      expect(aiIndexService.get).toHaveBeenCalledWith('customer_support', defaultSpaceId);
      expect(buildKiApiWriter).toHaveBeenCalledWith('restore', defaultSpaceId);
      expect(restoreKi).toHaveBeenCalledWith(
        expect.objectContaining({ search: esSearch }),
        expect.objectContaining({
          aiIndexId: 'customer_support',
          dest: aiIndexItem.dest,
          kiId: 'ki-1',
        })
      );
      expect(analyticsService.reportKiWrite).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'restore',
          aiIndexId: 'customer_support',
          outcome: 'success',
        })
      );
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'ki_restore',
            outcome: 'success',
          }),
          kibana: { saved_object: { type: 'ki', id: 'ki-1' } },
        })
      );
      expect(response.ok).toHaveBeenCalledWith({ body: { id: 'ki-1' } });
    });

    it('passes the index query param as backingIndex to restoreKi', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      jest.mocked(restoreKi).mockResolvedValue({ id: 'ki-1' });

      await callRoute('POST', AI_INDEX_KI_RESTORE_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'ki-1' },
        query: { index: kiBackingIndex },
      });

      expect(restoreKi).toHaveBeenCalledWith(
        expect.objectContaining({ search: esSearch }),
        expect.objectContaining({
          aiIndexId: 'customer_support',
          dest: aiIndexItem.dest,
          kiId: 'ki-1',
          backingIndex: kiBackingIndex,
        })
      );
    });

    it('returns 404 when the KI does not exist', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      jest.mocked(restoreKi).mockRejectedValue(new KiNotFoundError('customer_support', 'missing'));

      await callRoute('POST', AI_INDEX_KI_RESTORE_PATH, {
        params: { aiIndexId: 'customer_support', kiId: 'missing' },
      });

      expect(response.notFound).toHaveBeenCalledWith({
        body: { message: new KiNotFoundError('customer_support', 'missing').message },
      });
    });
  });

  describe('GET /api/context_engine/ai_index', () => {
    it('lists the AI Indices readable by the current user through the read service', async () => {
      const readable = [{ id: 'a' }];
      readService.list.mockResolvedValue(readable as never);
      const request = httpServerMock.createKibanaRequest();

      await getRoute('GET', AI_INDEX_PATH).handler(createContext(), request, response);

      expect(readServiceParams).toHaveLength(1);
      expect(readServiceParams[0].request).toBe(request);
      expect(readServiceParams[0].esClient).toMatchObject({ search: esSearch, get: esGet });
      expect(aiIndexService.list).not.toHaveBeenCalled();
      expect(response.ok).toHaveBeenCalledWith({ body: { ai_indices: readable } });
    });

    it('passes Elasticsearch 4xx errors through with their status', async () => {
      readService.list.mockRejectedValue(createEsError(403, 'security_exception'));

      await callRoute('GET', AI_INDEX_PATH, {});

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 403,
        body: { message: expect.stringContaining('security_exception') },
      });
    });
  });

  describe('DELETE /api/context_engine/ai_index/{aiIndexId}', () => {
    it('returns acknowledged when the AI Index is deleted', async () => {
      aiIndexService.delete.mockResolvedValue(undefined);

      await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support' },
      });

      expect(aiIndexService.delete).toHaveBeenCalledWith('customer_support', defaultSpaceId);
      expect(response.ok).toHaveBeenCalledWith({ body: { acknowledged: true, errors: [] } });
    });

    it('returns 409 when the AI index is managed and does not delete related resources', async () => {
      aiIndexService.get.mockResolvedValue({ ...aiIndexItem, managed: true });

      await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support' },
        query: { delete_knowledge_indicators: true, delete_automations: true },
      });

      expect(aiIndexService.delete).not.toHaveBeenCalled();
      expect(esDeleteDataStream).not.toHaveBeenCalled();
      expect(esDeleteIndex).not.toHaveBeenCalled();
      expect(workflowsManagementApi.deleteWorkflows).not.toHaveBeenCalled();
      expect(response.conflict).toHaveBeenCalledWith({
        body: { message: expect.stringContaining('managed') },
      });
    });

    it('clears the improvements for the AI Index, so they cannot resurface under a reused id', async () => {
      aiIndexService.delete.mockResolvedValue(undefined);

      await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support' },
      });

      expect(improvementsService.deleteByAiIndex).toHaveBeenCalledWith('customer_support');
      expect(improvementsSpaceIds).toEqual([defaultSpaceId]);
    });

    it('audits the deletion even when the improvements cleanup fails afterwards', async () => {
      aiIndexService.delete.mockResolvedValue(undefined);
      improvementsService.deleteByAiIndex.mockRejectedValue(new Error('security_exception'));

      await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support' },
      });

      // The index is gone either way, so the audit record is owed and the caller is not sent to
      // retry a delete that would now 404.
      expect(auditLogger.log).toHaveBeenCalledWith(
        expect.objectContaining({ event: expect.objectContaining({ outcome: 'success' }) })
      );
      expect(response.ok).toHaveBeenCalledWith({ body: { acknowledged: true, errors: [] } });
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('security_exception'));
    });

    it("deletes the improvements as the request's user, since the store is a user index", async () => {
      aiIndexService.delete.mockResolvedValue(undefined);

      await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support' },
      });

      expect(improvementsClients).toEqual([expect.objectContaining({ search: esSearch })]);
    });

    it('leaves the improvements alone when the AI Index cannot be deleted', async () => {
      aiIndexService.delete.mockRejectedValue(new AiIndexNotFoundError('missing'));

      await callRoute('DELETE', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'missing' } });

      expect(improvementsService.deleteByAiIndex).not.toHaveBeenCalled();
    });

    it('returns 404 when the AI Index does not exist', async () => {
      aiIndexService.delete.mockRejectedValue(new AiIndexNotFoundError('missing'));

      await callRoute('DELETE', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'missing' } });

      expect(response.notFound).toHaveBeenCalledWith({
        body: { message: "AI index 'missing' not found" },
      });
    });

    describe('delete_knowledge_indicators=true', () => {
      it('deletes the backing data stream and returns no errors on success', async () => {
        aiIndexService.delete.mockResolvedValue(undefined);

        await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
          params: { aiIndexId: 'customer_support' },
          query: { delete_knowledge_indicators: true },
        });

        expect(esInternalSearch).toHaveBeenCalledWith({
          index: aiIndicesIndexName,
          size: MAX_AI_INDICES,
          track_total_hits: false,
          query: {
            bool: {
              filter: [{ term: { 'dest.value': aiIndexItem.dest.value } }],
              must_not: [createAiIndexIdentityDslFilter('customer_support', defaultSpaceId)],
            },
          },
        });
        expect(esDeleteDataStream).toHaveBeenCalledWith({ name: aiIndexItem.dest.value });
        expect(response.ok).toHaveBeenCalledWith({ body: { acknowledged: true, errors: [] } });
      });

      it('excludes the deleted entry from the request space, not always default', async () => {
        aiIndexService.delete.mockResolvedValue(undefined);

        await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
          spaceId: asSpaceId('marketing'),
          params: { aiIndexId: 'customer_support' },
          query: { delete_knowledge_indicators: true },
        });

        expect(esInternalSearch).toHaveBeenCalledWith(
          expect.objectContaining({
            query: {
              bool: {
                filter: [{ term: { 'dest.value': aiIndexItem.dest.value } }],
                must_not: [createAiIndexIdentityDslFilter('customer_support', 'marketing')],
              },
            },
          })
        );
      });

      it('deletes the backing index when dest type is index', async () => {
        aiIndexService.get.mockResolvedValue({
          ...aiIndexItem,
          dest: { type: 'index', value: 'my-index' },
        });
        aiIndexService.delete.mockResolvedValue(undefined);

        await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
          params: { aiIndexId: 'customer_support' },
          query: { delete_knowledge_indicators: true },
        });

        expect(esDeleteIndex).toHaveBeenCalledWith({ index: 'my-index' });
        expect(response.ok).toHaveBeenCalledWith({ body: { acknowledged: true, errors: [] } });
      });

      it('skips dest delete and warns when another AI index still uses the dest', async () => {
        aiIndexService.delete.mockResolvedValue(undefined);
        esInternalSearch.mockResolvedValue({
          hits: { hits: [{ _id: 'other_space_index' }] },
        });

        await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
          params: { aiIndexId: 'customer_support' },
          query: { delete_knowledge_indicators: true },
        });

        expect(esDeleteDataStream).not.toHaveBeenCalled();
        expect(esDeleteIndex).not.toHaveBeenCalled();
        expect(response.ok).toHaveBeenCalledWith({
          body: {
            acknowledged: true,
            errors: [expect.stringContaining('other_space_index')],
          },
        });
      });

      it('returns a partial-failure error when the backing store deletion fails', async () => {
        aiIndexService.delete.mockResolvedValue(undefined);
        esDeleteDataStream.mockRejectedValue(new Error('cluster_block_exception'));

        await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
          params: { aiIndexId: 'customer_support' },
          query: { delete_knowledge_indicators: true },
        });

        expect(response.ok).toHaveBeenCalledWith({
          body: {
            acknowledged: true,
            errors: [expect.stringContaining('cluster_block_exception')],
          },
        });
      });

      it('does not call deleteDataStream when delete_knowledge_indicators is false', async () => {
        aiIndexService.delete.mockResolvedValue(undefined);

        await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
          params: { aiIndexId: 'customer_support' },
          query: { delete_knowledge_indicators: false },
        });

        expect(esDeleteDataStream).not.toHaveBeenCalled();
        expect(esInternalSearch).not.toHaveBeenCalled();
      });

      it('does not delete a dest that is an index pattern', async () => {
        aiIndexService.get.mockResolvedValue({
          ...aiIndexItem,
          dest: { type: 'data_stream', value: 'ai-index-ds-*' },
        });
        aiIndexService.delete.mockResolvedValue(undefined);

        await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
          params: { aiIndexId: 'customer_support' },
          query: { delete_knowledge_indicators: true },
        });

        expect(esDeleteDataStream).not.toHaveBeenCalled();
        expect(esDeleteIndex).not.toHaveBeenCalled();
        expect(response.ok).toHaveBeenCalledWith({
          body: {
            acknowledged: true,
            errors: [expect.stringContaining('index pattern')],
          },
        });
      });
    });

    describe('delete_automations=true', () => {
      it('deletes workflow automations and returns no errors on success', async () => {
        aiIndexService.delete.mockResolvedValue(undefined);

        await callRoute(
          'DELETE',
          AI_INDEX_BY_ID_PATH,
          {
            params: { aiIndexId: 'customer_support' },
            query: { delete_automations: true },
          },
          withWorkflowDeletePrivilege
        );

        expect(workflowsManagementApi.deleteWorkflows).toHaveBeenCalledWith(
          ['nightly-refresh'],
          'default',
          expect.anything(),
          { force: true }
        );
        expect(response.ok).toHaveBeenCalledWith({ body: { acknowledged: true, errors: [] } });
      });

      it('returns partial-failure errors for each failed workflow deletion', async () => {
        aiIndexService.delete.mockResolvedValue(undefined);
        workflowsManagementApi.deleteWorkflows.mockResolvedValue({
          failures: [{ id: 'nightly-refresh', error: 'not_found' }],
        });

        await callRoute(
          'DELETE',
          AI_INDEX_BY_ID_PATH,
          {
            params: { aiIndexId: 'customer_support' },
            query: { delete_automations: true },
          },
          withWorkflowDeletePrivilege
        );

        expect(response.ok).toHaveBeenCalledWith({
          body: {
            acknowledged: true,
            errors: [expect.stringContaining('nightly-refresh')],
          },
        });
      });

      it('returns a partial-failure error when workflowsManagementApi is unavailable', async () => {
        registerAiIndexRoutes({
          router: {
            versioned: {
              get: jest.fn(() => ({ addVersion: jest.fn() })),
              post: jest.fn(() => ({ addVersion: jest.fn() })),
              put: jest.fn(() => ({ addVersion: jest.fn() })),
              patch: jest.fn(() => ({ addVersion: jest.fn() })),
              delete: jest.fn((config) => ({
                addVersion: (
                  versionConfig: RegisteredRoute['validate'],
                  handler: RequestHandler
                ) => {
                  routes[`DELETE:${config.path}`] = { config, handler, validate: versionConfig };
                },
              })),
            },
          } as unknown as IRouter,
          logger,
          analyticsService: analyticsService as unknown as ContextEngineAnalyticsService,
          getAiIndexService: () => aiIndexService as unknown as AiIndexService,
          getAiIndexDataReadService: () => readService,
          getImprovementsService: () => improvementsService as unknown as ImprovementsServiceApi,
          aiIndexChanges: createAiIndexChanges(),
          isMemoryEnabled: async () => memoryFlagEnabled,
          getActions: async () => actions,
          getAgentBuilder,
          getWorkflowsManagementApi: async () => undefined,
          getDreamingScheduleService: () => dreamingScheduleService,
        });
        aiIndexService.delete.mockResolvedValue(undefined);

        await callRoute(
          'DELETE',
          AI_INDEX_BY_ID_PATH,
          {
            params: { aiIndexId: 'customer_support' },
            query: { delete_automations: true },
          },
          withWorkflowDeletePrivilege
        );

        expect(response.ok).toHaveBeenCalledWith({
          body: {
            acknowledged: true,
            errors: [expect.stringContaining('unavailable')],
          },
        });
      });

      it('skips workflow deletion when the AI index has no automations', async () => {
        aiIndexService.get.mockResolvedValue({ ...aiIndexItem, automations: [] });
        aiIndexService.delete.mockResolvedValue(undefined);

        await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
          params: { aiIndexId: 'customer_support' },
          query: { delete_automations: true },
        });

        expect(workflowsManagementApi.deleteWorkflows).not.toHaveBeenCalled();
        expect(response.ok).toHaveBeenCalledWith({ body: { acknowledged: true, errors: [] } });
      });

      it('does not call deleteWorkflows when delete_automations is false', async () => {
        aiIndexService.delete.mockResolvedValue(undefined);

        await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
          params: { aiIndexId: 'customer_support' },
          query: { delete_automations: false },
        });

        expect(workflowsManagementApi.deleteWorkflows).not.toHaveBeenCalled();
      });

      it('does not delete workflows when the caller lacks workflow delete privilege', async () => {
        aiIndexService.delete.mockResolvedValue(undefined);

        await callRoute(
          'DELETE',
          AI_INDEX_BY_ID_PATH,
          {
            params: { aiIndexId: 'customer_support' },
            query: { delete_automations: true },
          },
          { [WorkflowsManagementApiActions.delete]: false }
        );

        expect(aiIndexService.delete).toHaveBeenCalledWith('customer_support', defaultSpaceId);
        expect(workflowsManagementApi.deleteWorkflows).not.toHaveBeenCalled();
        expect(response.ok).toHaveBeenCalledWith({
          body: {
            acknowledged: true,
            errors: [expect.stringContaining('Missing privilege to delete workflow automations')],
          },
        });
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            message: expect.stringContaining('related resources'),
            event: expect.objectContaining({
              action: 'ai_index_delete_resources',
              outcome: 'failure',
            }),
          })
        );
      });
    });

    it('collects errors from both backing store and automations when both flags are true', async () => {
      aiIndexService.delete.mockResolvedValue(undefined);
      esDeleteDataStream.mockRejectedValue(new Error('es_error'));
      workflowsManagementApi.deleteWorkflows.mockResolvedValue({
        failures: [{ id: 'nightly-refresh', error: 'wf_error' }],
      });

      await callRoute(
        'DELETE',
        AI_INDEX_BY_ID_PATH,
        {
          params: { aiIndexId: 'customer_support' },
          query: { delete_knowledge_indicators: true, delete_automations: true },
        },
        withWorkflowDeletePrivilege
      );

      expect(response.ok).toHaveBeenCalledWith({
        body: {
          acknowledged: true,
          errors: [expect.stringContaining('es_error'), expect.stringContaining('nightly-refresh')],
        },
      });
    });
  });

  describe('space scoping', () => {
    it('resolves the space id from the request and threads it through to the service', async () => {
      aiIndexService.get.mockResolvedValue(aiIndexItem);
      aiIndexService.delete.mockResolvedValue(undefined);

      const marketingRequest = {
        spaceId: asSpaceId('marketing'),
        params: { aiIndexId: 'customer_support' },
      };
      await callRoute('GET', AI_INDEX_BY_ID_PATH, marketingRequest);
      await callRoute('DELETE', AI_INDEX_BY_ID_PATH, marketingRequest);

      expect(aiIndexService.get).toHaveBeenCalledWith('customer_support', 'marketing');
      expect(aiIndexService.delete).toHaveBeenCalledWith('customer_support', 'marketing');
    });
  });

  describe('PUT /internal/context_engine/ai_index/{aiIndexId}/feedback_analysis', () => {
    const feedbackAnalysis = {
      enabled: true,
      agent_id: 'my-analysis-agent',
      schedule: { interval: '24h' },
      signal_time_range: { type: 'relative' as const, from: 'now-30d' },
    };

    it('stores the configuration and returns what was stored', async () => {
      aiIndexService.setFeedbackAnalysis.mockResolvedValue(feedbackAnalysis);

      await callRoute('PUT', AI_INDEX_FEEDBACK_ANALYSIS_PATH, {
        params: { aiIndexId: 'customer_support' },
        body: feedbackAnalysis,
      });

      expect(aiIndexService.setFeedbackAnalysis).toHaveBeenCalledWith(
        'customer_support',
        defaultSpaceId,
        feedbackAnalysis
      );
      expect(response.ok).toHaveBeenCalledWith({
        body: { feedback_analysis: feedbackAnalysis },
      });
    });

    it('returns 404 when the AI Index does not exist', async () => {
      aiIndexService.setFeedbackAnalysis.mockRejectedValue(new AiIndexNotFoundError('missing'));

      await callRoute('PUT', AI_INDEX_FEEDBACK_ANALYSIS_PATH, {
        params: { aiIndexId: 'missing' },
        body: feedbackAnalysis,
      });

      expect(response.notFound).toHaveBeenCalled();
    });

    it('returns 409 when a concurrent write wins', async () => {
      aiIndexService.setFeedbackAnalysis.mockRejectedValue(
        new AiIndexConflictError('customer_support')
      );

      await callRoute('PUT', AI_INDEX_FEEDBACK_ANALYSIS_PATH, {
        params: { aiIndexId: 'customer_support' },
        body: feedbackAnalysis,
      });

      expect(response.conflict).toHaveBeenCalled();
    });
  });

  describe('feedback analysis scheduling', () => {
    const feedbackAnalysis = { enabled: true, schedule: { interval: '24h' } };

    it('schedules analysis when it is turned on', async () => {
      aiIndexService.setFeedbackAnalysis.mockResolvedValue(feedbackAnalysis);
      aiIndexService.get.mockResolvedValue({ ...aiIndexItem, feedback_analysis: feedbackAnalysis });

      await callRoute('PUT', AI_INDEX_FEEDBACK_ANALYSIS_PATH, {
        params: { aiIndexId: 'customer_support' },
        body: feedbackAnalysis,
      });

      expect(scheduleService.reconcile).toHaveBeenCalledWith(
        expect.objectContaining({
          aiIndexId: 'customer_support',
          spaceId: defaultSpaceId,
          feedbackAnalysis,
          request: expect.anything(),
        })
      );
    });

    it('reconciles with the caller, whose credentials the scheduled runs use', async () => {
      aiIndexService.setFeedbackAnalysis.mockResolvedValue(feedbackAnalysis);
      aiIndexService.get.mockResolvedValue({ ...aiIndexItem, feedback_analysis: feedbackAnalysis });

      await callRoute('PUT', AI_INDEX_FEEDBACK_ANALYSIS_PATH, {
        params: { aiIndexId: 'customer_support' },
        body: feedbackAnalysis,
        headers: { authorization: 'Basic whoever-turned-it-on' },
      });

      const [{ request }] = scheduleService.reconcile.mock.calls[0];
      expect(request.headers.authorization).toBe('Basic whoever-turned-it-on');
    });

    it('reconciles against the stored document, not the request body', async () => {
      const stored = { enabled: false };
      aiIndexService.setFeedbackAnalysis.mockResolvedValue(feedbackAnalysis);
      aiIndexService.get.mockResolvedValue({ ...aiIndexItem, feedback_analysis: stored });

      await callRoute('PUT', AI_INDEX_FEEDBACK_ANALYSIS_PATH, {
        params: { aiIndexId: 'customer_support' },
        body: feedbackAnalysis,
      });

      expect(scheduleService.reconcile).toHaveBeenCalledWith(
        expect.objectContaining({ feedbackAnalysis: stored, spaceId: defaultSpaceId })
      );
    });

    it('schedules analysis for an index created with it enabled', async () => {
      aiIndexService.create.mockResolvedValue(undefined);
      aiIndexService.get.mockResolvedValue({ ...aiIndexItem, feedback_analysis: feedbackAnalysis });

      await callRoute('POST', AI_INDEX_PATH, {
        body: {
          id: 'customer_support',
          dest: { type: 'data_stream', value: 'ai-index-ds-customer_support' },
          automations: [],
          sources: [],
          traces: [],
          feedback_analysis: feedbackAnalysis,
        },
      });

      expect(scheduleService.reconcile).toHaveBeenCalledWith(
        expect.objectContaining({
          aiIndexId: 'customer_support',
          spaceId: defaultSpaceId,
          feedbackAnalysis,
          request: expect.anything(),
        })
      );
    });

    it('reconciles after a full update, which can drop the block entirely', async () => {
      aiIndexService.put.mockResolvedValue('updated');
      aiIndexService.get
        .mockResolvedValueOnce({ ...aiIndexItem, feedback_analysis: feedbackAnalysis })
        .mockResolvedValue(aiIndexItem);

      await callRoute('PUT', AI_INDEX_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support' },
        body: {
          dest: { type: 'data_stream', value: 'ai-index-ds-customer_support' },
          automations: [],
          sources: [],
          traces: [],
        },
      });

      expect(scheduleService.reconcile).toHaveBeenCalledWith(
        expect.objectContaining({
          aiIndexId: 'customer_support',
          spaceId: defaultSpaceId,
          request: expect.anything(),
        })
      );
    });

    it('keeps the configuration when the schedule cannot be reconciled', async () => {
      aiIndexService.setFeedbackAnalysis.mockResolvedValue(feedbackAnalysis);
      aiIndexService.get.mockResolvedValue({ ...aiIndexItem, feedback_analysis: feedbackAnalysis });
      scheduleService.reconcile.mockRejectedValue(new Error('workflows unavailable'));

      await callRoute('PUT', AI_INDEX_FEEDBACK_ANALYSIS_PATH, {
        params: { aiIndexId: 'customer_support' },
        body: feedbackAnalysis,
      });

      expect(response.ok).toHaveBeenCalledWith({ body: { feedback_analysis: feedbackAnalysis } });
      expect(logger.warn).toHaveBeenCalled();
    });

    it('tears the schedule down when the AI index is deleted', async () => {
      await callRoute('DELETE', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'customer_support' } });

      expect(scheduleService.remove).toHaveBeenCalledWith({
        aiIndexId: 'customer_support',
        spaceId: defaultSpaceId,
      });
    });

    it('still deletes the AI index when tearing down its schedule fails', async () => {
      scheduleService.remove.mockRejectedValue(new Error('workflows unavailable'));

      await callRoute('DELETE', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'customer_support' } });

      expect(aiIndexService.delete).toHaveBeenCalledWith('customer_support', defaultSpaceId);
      expect(response.ok).toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalled();
    });

    it('reconciles the schedule into the request space, not always default', async () => {
      aiIndexService.setFeedbackAnalysis.mockResolvedValue(feedbackAnalysis);
      aiIndexService.get.mockResolvedValue({ ...aiIndexItem, feedback_analysis: feedbackAnalysis });
      aiIndexService.create.mockResolvedValue(undefined);
      aiIndexService.put.mockResolvedValue('updated');

      const marketingSpace = { spaceId: asSpaceId('marketing') };
      await callRoute('PUT', AI_INDEX_FEEDBACK_ANALYSIS_PATH, {
        ...marketingSpace,
        params: { aiIndexId: 'customer_support' },
        body: feedbackAnalysis,
      });
      await callRoute('POST', AI_INDEX_PATH, {
        ...marketingSpace,
        body: {
          id: 'customer_support',
          dest: { type: 'data_stream', value: 'ai-index-ds-customer_support' },
          automations: [],
          sources: [],
          traces: [],
          feedback_analysis: feedbackAnalysis,
        },
      });
      aiIndexService.get.mockResolvedValueOnce(aiIndexItem);
      await callRoute('PUT', AI_INDEX_BY_ID_PATH, {
        ...marketingSpace,
        params: { aiIndexId: 'customer_support' },
        body: {
          dest: { type: 'data_stream', value: 'ai-index-ds-customer_support' },
          automations: [],
          sources: [],
          traces: [],
          feedback_analysis: feedbackAnalysis,
        },
      });

      expect(scheduleService.reconcile).toHaveBeenCalledTimes(3);
      expect(scheduleService.reconcile).toHaveBeenCalledWith(
        expect.objectContaining({
          aiIndexId: 'customer_support',
          spaceId: 'marketing',
          feedbackAnalysis,
          request: expect.anything(),
        })
      );
    });

    it('removes the schedule and improvements from the request space', async () => {
      aiIndexService.delete.mockResolvedValue(undefined);

      await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
        spaceId: asSpaceId('marketing'),
        params: { aiIndexId: 'customer_support' },
      });

      expect(scheduleService.remove).toHaveBeenCalledWith({
        aiIndexId: 'customer_support',
        spaceId: 'marketing',
      });
      expect(improvementsSpaceIds).toEqual(['marketing']);
    });
  });

  describe('AI index change notifications', () => {
    const body = {
      dest: { type: 'data_stream', value: 'ai-index-ds-customer_support' },
      automations: [],
      sources: [],
      traces: [],
    };

    it('passes no previous AI index when one is created', async () => {
      aiIndexService.create.mockResolvedValue(undefined);

      await callRoute('POST', AI_INDEX_PATH, { body: { id: 'customer_support', ...body } });

      expect(onAiIndexChange).toHaveBeenCalledTimes(1);
      const [event] = onAiIndexChange.mock.calls[0];
      expect(event.previous).toBeUndefined();
      expect(event.current).toEqual(aiIndexItem);
      expect(event.saved).toBeUndefined();
    });

    it('passes the AI index before and after a full update, and what changed', async () => {
      const updated = { ...aiIndexItem, description: 'Support cases' };
      aiIndexService.get.mockResolvedValueOnce(aiIndexItem).mockResolvedValueOnce(updated);
      aiIndexService.put.mockResolvedValue('updated');

      await callRoute('PUT', AI_INDEX_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support' },
        body: { ...body, description: 'Support cases' },
      });

      expect(onAiIndexChange).toHaveBeenCalledWith(
        expect.objectContaining({
          aiIndexId: 'customer_support',
          spaceId: defaultSpaceId,
          previous: aiIndexItem,
          current: updated,
          changed: new Set(['description']),
        })
      );
    });

    it('passes no previous AI index when a full update creates it', async () => {
      aiIndexService.get
        .mockRejectedValueOnce(new AiIndexNotFoundError('customer_support'))
        .mockResolvedValueOnce(aiIndexItem);
      aiIndexService.put.mockResolvedValue('created');

      await callRoute('PUT', AI_INDEX_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support' },
        body,
      });

      expect(response.created).toHaveBeenCalled();
      const [event] = onAiIndexChange.mock.calls[0];
      expect(event.previous).toBeUndefined();
      expect(event.current).toEqual(aiIndexItem);
    });

    it('names feedback_analysis as the only field the feedback analysis save wrote', async () => {
      aiIndexService.setFeedbackAnalysis.mockResolvedValue({ enabled: false });

      await callRoute('PUT', AI_INDEX_FEEDBACK_ANALYSIS_PATH, {
        params: { aiIndexId: 'customer_support' },
        body: { enabled: false },
      });

      const [event] = onAiIndexChange.mock.calls[0];
      expect(event.saved).toEqual(new Set(['feedback_analysis']));
    });

    it('passes no current AI index when one is deleted', async () => {
      aiIndexService.delete.mockResolvedValue(undefined);

      await callRoute('DELETE', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'customer_support' } });

      const [event] = onAiIndexChange.mock.calls[0];
      expect(event.previous).toEqual(aiIndexItem);
      expect(event.current).toBeUndefined();
    });

    it('does not notify when the save fails', async () => {
      aiIndexService.put.mockRejectedValue(new AiIndexConflictError('customer_support'));

      await callRoute('PUT', AI_INDEX_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support' },
        body,
      });

      expect(response.conflict).toHaveBeenCalled();
      expect(onAiIndexChange).not.toHaveBeenCalled();
    });

    describe('warnings', () => {
      const warning: AiIndexSaveWarning = {
        source: { type: 'esql', value: 'FROM logs-*' },
        message: 'No index matching logs-* was found, or you do not have read access to it.',
      };

      it('returns what the handlers warn about when an AI index is created', async () => {
        aiIndexService.create.mockResolvedValue(undefined);
        onAiIndexChange.mockResolvedValueOnce([warning]);

        await callRoute('POST', AI_INDEX_PATH, { body: { id: 'customer_support', ...body } });

        expect(response.created).toHaveBeenCalledWith({
          body: { status: 'created', warnings: [warning] },
        });
      });

      it('returns what the handlers warn about when an AI index is replaced', async () => {
        aiIndexService.put.mockResolvedValue('updated');
        onAiIndexChange.mockResolvedValueOnce([warning]);

        await callRoute('PUT', AI_INDEX_BY_ID_PATH, {
          params: { aiIndexId: 'customer_support' },
          body,
        });

        expect(response.ok).toHaveBeenCalledWith({
          body: { status: 'updated', warnings: [warning] },
        });
      });

      it('leaves warnings out of the response when there are none', async () => {
        aiIndexService.put.mockResolvedValue('updated');
        onAiIndexChange.mockResolvedValueOnce([]);

        await callRoute('PUT', AI_INDEX_BY_ID_PATH, {
          params: { aiIndexId: 'customer_support' },
          body,
        });

        expect(response.ok).toHaveBeenCalledWith({ body: { status: 'updated' } });
      });
    });

    it('keeps the save and logs when the AI index cannot be read back', async () => {
      aiIndexService.get
        .mockResolvedValueOnce(aiIndexItem)
        .mockRejectedValueOnce(new Error('cluster unavailable'));
      aiIndexService.put.mockResolvedValue('updated');

      await callRoute('PUT', AI_INDEX_BY_ID_PATH, {
        params: { aiIndexId: 'customer_support' },
        body,
      });

      expect(response.ok).toHaveBeenCalledWith({ body: { status: 'updated' } });
      expect(onAiIndexChange).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('could not read it back to apply the change: cluster unavailable')
      );
    });
  });

  describe('dreaming', () => {
    const dreaming = {
      enabled: true,
      instructions: 'Remember what customers prefer.',
      facts: [{ type: 'preference' }],
    };

    it('registers internal routes', () => {
      expect(getRoute('GET', DREAMING_TEMPLATES_PATH).config.access).toBe('internal');
      expect(getRoute('GET', DREAMING_TEMPLATES_PATH).config.security).toEqual({
        authz: { requiredPrivileges: [apiPrivileges.readContextEngine] },
      });
      expect(getRoute('GET', AI_INDEX_DREAMING_PATH).config.access).toBe('internal');
      expect(getRoute('PUT', AI_INDEX_DREAMING_PATH).config.access).toBe('internal');
      expect(getRoute('POST', AI_INDEX_DREAMING_RUN_PATH).config.access).toBe('internal');
    });

    it('returns 404 while the global memory setting is off', async () => {
      memoryFlagEnabled = false;

      await callRoute('GET', DREAMING_TEMPLATES_PATH, {});
      await callRoute('GET', AI_INDEX_DREAMING_PATH, {
        params: { aiIndexId: 'customer_support' },
      });
      await callRoute('PUT', AI_INDEX_DREAMING_PATH, {
        params: { aiIndexId: 'customer_support' },
        body: dreaming,
      });
      await callRoute('POST', AI_INDEX_DREAMING_RUN_PATH, {
        params: { aiIndexId: 'customer_support' },
      });

      expect(response.notFound.mock.calls).toEqual(
        Array(4).fill([{ body: { message: 'Context Engine memory is turned off.' } }])
      );
      expect(aiIndexService.get).not.toHaveBeenCalled();
      expect(aiIndexService.setDreaming).not.toHaveBeenCalled();
      expect(dreamingScheduleService.run).not.toHaveBeenCalled();
    });

    describe('GET /internal/context_engine/dreaming_templates', () => {
      it('returns the built-in example dreaming configs', async () => {
        await callRoute('GET', DREAMING_TEMPLATES_PATH, {});

        expect(response.ok).toHaveBeenCalledWith({
          body: {
            templates: expect.arrayContaining([
              expect.objectContaining({
                id: 'customer_support',
                name: 'Customer support',
                dreaming: expect.objectContaining({
                  facts: expect.any(Array),
                }),
              }),
            ]),
          },
        });
      });
    });

    it('leaves the config out of the public AI index', async () => {
      aiIndexService.get.mockResolvedValue({ ...aiIndexItem, dreaming });
      readService.list.mockResolvedValue([{ ...aiIndexItem, dreaming }]);

      await callRoute('GET', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'customer_support' } });
      await callRoute('GET', AI_INDEX_PATH, {});

      expect(response.ok.mock.calls).toEqual([
        [{ body: aiIndexItem }],
        [{ body: { ai_indices: [aiIndexItem] } }],
      ]);
    });

    describe('GET /internal/context_engine/ai_index/{aiIndexId}/dreaming', () => {
      it('returns the stored config', async () => {
        aiIndexService.get.mockResolvedValue({ ...aiIndexItem, dreaming });

        await callRoute('GET', AI_INDEX_DREAMING_PATH, {
          params: { aiIndexId: 'customer_support' },
        });

        expect(response.ok).toHaveBeenCalledWith({ body: { dreaming, workflow_ids: [] } });
        expect(dreamingScheduleService.getWorkflowIds).toHaveBeenCalled();
      });

      it('includes workflow ids from the schedule service', async () => {
        const workflowIds = [
          'system-context-engine-dreaming-customer_support',
          'system-context-engine-trace-dreaming-customer_support',
        ];
        aiIndexService.get.mockResolvedValue({ ...aiIndexItem, dreaming });
        dreamingScheduleService.getWorkflowIds.mockReturnValue(workflowIds);

        await callRoute('GET', AI_INDEX_DREAMING_PATH, {
          params: { aiIndexId: 'customer_support' },
        });

        expect(response.ok).toHaveBeenCalledWith({ body: { dreaming, workflow_ids: workflowIds } });
      });

      it('returns dreaming switched off when it was never configured', async () => {
        await callRoute('GET', AI_INDEX_DREAMING_PATH, {
          params: { aiIndexId: 'customer_support' },
        });

        expect(response.ok).toHaveBeenCalledWith({
          body: { dreaming: { enabled: false }, workflow_ids: [] },
        });
      });

      it('returns 404 when the AI index does not exist', async () => {
        aiIndexService.get.mockRejectedValue(new AiIndexNotFoundError('missing'));

        await callRoute('GET', AI_INDEX_DREAMING_PATH, { params: { aiIndexId: 'missing' } });

        expect(response.notFound).toHaveBeenCalled();
      });
    });

    describe('PUT /internal/context_engine/ai_index/{aiIndexId}/dreaming', () => {
      it('stores the config in the request space and returns it', async () => {
        aiIndexService.setDreaming.mockResolvedValue(dreaming);

        await callRoute('PUT', AI_INDEX_DREAMING_PATH, {
          params: { aiIndexId: 'customer_support' },
          body: dreaming,
          spaceId: asSpaceId('marketing'),
        });

        expect(aiIndexService.setDreaming).toHaveBeenCalledWith(
          'customer_support',
          'marketing',
          dreaming
        );
        expect(response.ok).toHaveBeenCalledWith({ body: { dreaming, workflow_ids: [] } });
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({ action: 'ai_index_update', outcome: 'success' }),
          })
        );
      });

      it('includes workflow ids from the schedule service', async () => {
        const workflowIds = [
          'system-context-engine-dreaming-customer_support',
          'system-context-engine-trace-dreaming-customer_support',
        ];
        aiIndexService.setDreaming.mockResolvedValue(dreaming);
        dreamingScheduleService.getWorkflowIds.mockReturnValue(workflowIds);

        await callRoute('PUT', AI_INDEX_DREAMING_PATH, {
          params: { aiIndexId: 'customer_support' },
          body: dreaming,
        });

        expect(response.ok).toHaveBeenCalledWith({ body: { dreaming, workflow_ids: workflowIds } });
        expect(dreamingScheduleService.getWorkflowIds).toHaveBeenCalledWith({
          aiIndex: expect.objectContaining({ dreaming }),
          spaceId: defaultSpaceId,
        });
      });

      it('derives the workflow ids from the Link relationships intent the first setup wrote', async () => {
        const light = {
          ...aiIndexItem,
          run_automations: { budget: 'light' as const, link_relationships: false },
        };
        aiIndexService.get.mockResolvedValue(light);
        const written = {
          ...light,
          dreaming,
          run_automations: { budget: 'light' as const, link_relationships: true },
        };
        aiIndexService.updateRunSettings.mockResolvedValue(written);

        await callRoute('PUT', AI_INDEX_DREAMING_PATH, {
          params: { aiIndexId: 'customer_support' },
          body: dreaming,
        });

        expect(dreamingScheduleService.getWorkflowIds).toHaveBeenCalledWith({
          aiIndex: expect.objectContaining({
            run_automations: { budget: 'light', link_relationships: true },
          }),
          spaceId: defaultSpaceId,
        });
      });

      it('works out what the first setup writes from the document the write sees, keeping a pause saved since the read', async () => {
        const light = { ...aiIndexItem, run_automations: { budget: 'light' as const } };
        const paused = {
          ...light,
          run_automations: {
            budget: 'light' as const,
            paused: true,
            snapshot: { 'wf-1': true },
          },
        };
        aiIndexService.get.mockResolvedValue(light);
        let written: Record<string, unknown> | undefined;
        aiIndexService.updateRunSettings.mockImplementation(
          async (_id: string, _space: string, update: (current: typeof paused) => any) => {
            written = update(paused);
            return { ...paused, ...written };
          }
        );

        await callRoute('PUT', AI_INDEX_DREAMING_PATH, {
          params: { aiIndexId: 'customer_support' },
          body: dreaming,
        });

        expect(written?.run_automations).toEqual({
          budget: 'light',
          paused: true,
          snapshot: { 'wf-1': true },
          link_relationships: true,
        });
      });

      it('tells change handlers what changed, naming dreaming as the field it saved', async () => {
        const updated = { ...aiIndexItem, dreaming };
        aiIndexService.get.mockResolvedValueOnce(aiIndexItem).mockResolvedValueOnce(updated);
        aiIndexService.setDreaming.mockResolvedValue(dreaming);

        await callRoute('PUT', AI_INDEX_DREAMING_PATH, {
          params: { aiIndexId: 'customer_support' },
          body: dreaming,
        });

        expect(onAiIndexChange).toHaveBeenCalledWith(
          expect.objectContaining({
            previous: aiIndexItem,
            current: updated,
            changed: new Set(['dreaming']),
            saved: new Set(['dreaming']),
          })
        );
      });

      it('does not reconcile the feedback analysis schedule', async () => {
        aiIndexService.setDreaming.mockResolvedValue(dreaming);

        await callRoute('PUT', AI_INDEX_DREAMING_PATH, {
          params: { aiIndexId: 'customer_support' },
          body: dreaming,
        });

        expect(scheduleService.reconcile).not.toHaveBeenCalled();
      });

      it('returns 404 when the AI index does not exist', async () => {
        aiIndexService.get.mockRejectedValue(new AiIndexNotFoundError('missing'));
        aiIndexService.setDreaming.mockRejectedValue(new AiIndexNotFoundError('missing'));

        await callRoute('PUT', AI_INDEX_DREAMING_PATH, {
          params: { aiIndexId: 'missing' },
          body: dreaming,
        });

        expect(response.notFound).toHaveBeenCalled();
      });

      it('validates the body with the dreaming config schema', () => {
        const { validate } = getRoute('PUT', AI_INDEX_DREAMING_PATH);
        if (validate === false || !validate.request?.body) {
          throw new Error('Expected a body schema');
        }
        const body = validate.request.body as Type<unknown>;

        expect(() => body.validate({ enabled: true, facts: [{ type: 'Not Valid' }] })).toThrow();
        expect(body.validate(dreaming)).toEqual(dreaming);
      });
    });

    describe('POST /internal/context_engine/ai_index/{aiIndexId}/dreaming/run', () => {
      const runBody = {
        executions: [{ workflow_id: 'wf-dreaming', execution_id: 'exec-dreaming' }],
        failed: [],
        skipped: [],
      };
      const withWorkflowExecutePrivilege = {
        [WorkflowsManagementApiActions.execute]: true,
      };
      const runRoute = (aiIndexId: string) =>
        callRoute(
          'POST',
          AI_INDEX_DREAMING_RUN_PATH,
          { params: { aiIndexId } },
          withWorkflowExecutePrivilege
        );

      it('requires the context engine write and workflow execute and readManagedExecution privileges', () => {
        expect(getRoute('POST', AI_INDEX_DREAMING_RUN_PATH).config.security).toEqual({
          authz: {
            requiredPrivileges: [
              apiPrivileges.writeContextEngine,
              ...WorkflowsManagementOperationPrivileges.execute,
              ...WorkflowsManagementOperationPrivileges.readManagedExecution,
            ],
          },
        });
      });

      it('starts dreaming workflows and returns execution ids', async () => {
        aiIndexService.get.mockResolvedValue({ ...aiIndexItem, dreaming });
        dreamingScheduleService.run.mockResolvedValue(runBody);

        await runRoute('customer_support');

        expect(dreamingScheduleService.run).toHaveBeenCalled();
        expect(response.ok).toHaveBeenCalledWith({ body: runBody });
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({ action: 'ai_index_update', outcome: 'success' }),
          })
        );
      });

      it('returns 409 when dreaming is not set up', async () => {
        aiIndexService.get.mockResolvedValue(aiIndexItem);
        dreamingScheduleService.run.mockRejectedValue(
          new DreamingNotSetUpError('customer_support')
        );

        await runRoute('customer_support');

        expect(response.conflict).toHaveBeenCalled();
      });

      it('returns 409 when no dreaming workflow could be started', async () => {
        aiIndexService.get.mockResolvedValue({ ...aiIndexItem, dreaming });
        dreamingScheduleService.run.mockRejectedValue(
          new DreamingRunNothingStartedError('customer_support')
        );

        await callRoute(
          'POST',
          AI_INDEX_DREAMING_RUN_PATH,
          { params: { aiIndexId: 'customer_support' } },
          withWorkflowExecutePrivilege
        );

        expect(response.conflict).toHaveBeenCalled();
      });

      it('returns 404 when the AI index does not exist', async () => {
        aiIndexService.get.mockRejectedValue(new AiIndexNotFoundError('missing'));

        await callRoute(
          'POST',
          AI_INDEX_DREAMING_RUN_PATH,
          { params: { aiIndexId: 'missing' } },
          withWorkflowExecutePrivilege
        );

        expect(response.notFound).toHaveBeenCalled();
      });
    });
  });

  describe('feedback analysis body validation', () => {
    const validateBody = (body: unknown) => {
      const { validate } = getRoute('PUT', AI_INDEX_FEEDBACK_ANALYSIS_PATH);
      if (validate === false || !validate.request?.body) {
        throw new Error('Expected a body schema');
      }
      return validate.request.body.validate(body);
    };

    it('defaults the schedule, the signal time range, and the allowed actions', () => {
      expect(validateBody({ enabled: true })).toEqual({
        enabled: true,
        schedule: { interval: '24h' },
        signal_time_range: { type: 'relative', from: 'now-30d' },
        allowed_actions: [...IMPROVEMENT_ACTIONS],
      });
    });

    it('requires enabled', () => {
      expect(() => validateBody({})).toThrow(/enabled/);
    });

    it('rejects an interval below the floor', () => {
      expect(() => validateBody({ enabled: true, schedule: { interval: '5m' } })).toThrow(
        /at least 15 minutes/
      );
    });

    it('rejects a malformed interval', () => {
      expect(() => validateBody({ enabled: true, schedule: { interval: 'hourly' } })).toThrow(
        /positive number followed by/
      );
    });

    it('accepts an interval at the floor', () => {
      expect(
        validateBody({
          enabled: true,
          schedule: { interval: '15m' },
          signal_time_range: { type: 'relative', from: 'now-1d' },
        })
      ).toMatchObject({ schedule: { interval: '15m' } });
    });

    it('rejects a relative window shorter than the schedule interval', () => {
      expect(() =>
        validateBody({
          enabled: true,
          schedule: { interval: '24h' },
          signal_time_range: { type: 'relative', from: 'now-1h' },
        })
      ).toThrow(/must cover at least one schedule interval/);
    });

    it('accepts an absolute window regardless of the interval, being open-ended', () => {
      expect(
        validateBody({
          enabled: true,
          schedule: { interval: '24h' },
          signal_time_range: { type: 'absolute', from: '2026-01-31T00:00:00.000Z' },
        })
      ).toMatchObject({ signal_time_range: { type: 'absolute' } });
    });

    it('rejects a malformed absolute window', () => {
      expect(() =>
        validateBody({
          enabled: true,
          signal_time_range: { type: 'absolute', from: 'last tuesday' },
        })
      ).toThrow();
    });

    it('rejects a malformed relative window', () => {
      expect(() =>
        validateBody({ enabled: true, signal_time_range: { type: 'relative', from: '30d' } })
      ).toThrow();
    });

    it('accepts a KQL signal filter', () => {
      expect(
        validateBody({ enabled: true, signal_filter: 'tags: query_error and data.tool: "search"' })
      ).toMatchObject({ signal_filter: 'tags: query_error and data.tool: "search"' });
    });

    it('rejects a signal filter that is not valid KQL', () => {
      expect(() => validateBody({ enabled: true, signal_filter: 'tags: (query_error' })).toThrow(
        /valid KQL query/
      );
    });

    it('accepts a subset of the improvement actions', () => {
      expect(validateBody({ enabled: true, allowed_actions: ['add_ki', 'edit_ki'] })).toMatchObject(
        { allowed_actions: ['add_ki', 'edit_ki'] }
      );
    });

    it('accepts an empty allowed action list as observe-only', () => {
      expect(validateBody({ enabled: true, allowed_actions: [] })).toMatchObject({
        allowed_actions: [],
      });
    });

    it('rejects an action outside the taxonomy', () => {
      expect(() => validateBody({ enabled: true, allowed_actions: ['delete_index'] })).toThrow();
    });
  });

  describe('POST body validation', () => {
    const validBody = {
      id: 'customer_support',
      dest: { type: 'data_stream', value: 'ai-index-ds-customer_support' },
      automations: [{ type: 'workflow', value: 'nightly-refresh' }],
      sources: [{ type: 'esql', value: 'FROM ai-index-ds-customer_support | LIMIT 10' }],
      traces: [],
    };

    const validateBody = (body: Record<string, unknown>) => {
      const { validate } = getRoute('POST', AI_INDEX_PATH);
      if (!validate || !validate.request?.body) {
        throw new Error('expected a POST body schema');
      }
      return validate.request.body.validate(body);
    };

    it('accepts a valid body', () => {
      expect(() => validateBody(validBody)).not.toThrow();
    });

    it('rejects memory_enabled', () => {
      expect(() => validateBody({ ...validBody, memory_enabled: true })).toThrow(
        "'memory_enabled' was unexpected"
      );
    });

    it('rejects a missing id', () => {
      const { id, ...bodyWithoutId } = validBody;
      expect(() => validateBody(bodyWithoutId)).toThrow();
    });

    it('rejects an id with disallowed characters', () => {
      expect(() => validateBody({ ...validBody, id: 'Customer_Support' })).toThrow(
        /lowercase letters, numbers, hyphens/
      );
    });

    it('rejects a disallowed dest type', () => {
      expect(() =>
        validateBody({ ...validBody, dest: { type: 'view', value: 'ai-index-idx-foo' } })
      ).toThrow();
    });

    it('accepts a connector source', () => {
      expect(() =>
        validateBody({ ...validBody, sources: [{ type: 'connector', value: 'connector-1' }] })
      ).not.toThrow();
    });

    it('accepts a mix of ES|QL and connector sources', () => {
      expect(() =>
        validateBody({
          ...validBody,
          sources: [
            { type: 'esql', value: 'FROM ai-index-ds-customer_support | LIMIT 10' },
            { type: 'connector', value: 'connector-1' },
          ],
        })
      ).not.toThrow();
    });

    it('rejects a connector source with an empty value', () => {
      expect(() =>
        validateBody({ ...validBody, sources: [{ type: 'connector', value: '' }] })
      ).toThrow();
    });

    it('rejects a source with a disallowed type', () => {
      expect(() =>
        validateBody({ ...validBody, sources: [{ type: 'sql', value: 'SELECT 1' }] })
      ).toThrow();
    });

    it('rejects a connector source exceeding the max value length', () => {
      const value = 'x'.repeat(MAX_AI_INDEX_SOURCE_VALUE_LENGTH + 1);
      expect(() =>
        validateBody({ ...validBody, sources: [{ type: 'connector', value }] })
      ).toThrow();
    });

    it('rejects an ES|QL source with an empty value', () => {
      expect(() =>
        validateBody({ ...validBody, sources: [{ type: 'esql', value: '' }] })
      ).toThrow();
    });

    it('rejects sources exceeding the max size', () => {
      const sources = Array.from({ length: MAX_AI_INDEX_SOURCES + 1 }, (_, i) => ({
        type: 'connector',
        value: `connector-${i}`,
      }));
      expect(() => validateBody({ ...validBody, sources })).toThrow();
    });

    it('defaults traces to an empty array when omitted', () => {
      const { traces, ...bodyWithoutTraces } = validBody;
      expect(validateBody(bodyWithoutTraces)).toMatchObject({ traces: [] });
    });

    it('defaults sources to an empty array when omitted', () => {
      const { sources, ...bodyWithoutSources } = validBody;
      expect(validateBody(bodyWithoutSources)).toMatchObject({ sources: [] });
    });

    it('accepts each traces type', () => {
      expect(() =>
        validateBody({
          ...validBody,
          traces: [
            { type: 'elastic_agent', value: 'my-agent' },
            { type: 'index', value: 'logs-*' },
            { type: 'esql', value: 'FROM traces-* | LIMIT 10' },
          ],
        })
      ).not.toThrow();
    });

    it('rejects traces exceeding the max size', () => {
      const traces = Array.from({ length: MAX_AI_INDEX_TRACES + 1 }, (_, i) => ({
        type: 'index',
        value: `logs-${i}`,
      }));
      expect(() => validateBody({ ...validBody, traces })).toThrow();
    });

    it('rejects an index trace value with more than 50 comma-separated expressions', () => {
      const value = Array.from(
        { length: MAX_AI_INDEX_TRACE_INDEX_EXPRESSIONS + 1 },
        (_, i) => `logs-${i}`
      ).join(',');
      expect(() => validateBody({ ...validBody, traces: [{ type: 'index', value }] })).toThrow();
    });

    it('accepts an index trace value with exactly 50 comma-separated expressions', () => {
      const value = Array.from(
        { length: MAX_AI_INDEX_TRACE_INDEX_EXPRESSIONS },
        (_, i) => `logs-${i}`
      ).join(',');
      expect(() =>
        validateBody({ ...validBody, traces: [{ type: 'index', value }] })
      ).not.toThrow();
    });
  });

  describe('PUT body validation', () => {
    const validBody = {
      dest: { type: 'data_stream', value: 'ai-index-ds-customer_support' },
      automations: [{ type: 'workflow', value: 'nightly-refresh' }],
      sources: [{ type: 'esql', value: 'FROM ai-index-ds-customer_support | LIMIT 10' }],
      traces: [],
    };

    const validateBody = (body: Record<string, unknown>) => {
      const { validate } = getRoute('PUT', AI_INDEX_BY_ID_PATH);
      if (!validate || !validate.request?.body) {
        throw new Error('expected a PUT body schema');
      }
      return validate.request.body.validate(body);
    };

    it('accepts a valid body', () => {
      expect(() => validateBody(validBody)).not.toThrow();
    });

    it('rejects memory_enabled', () => {
      expect(() => validateBody({ ...validBody, memory_enabled: true })).toThrow(
        "'memory_enabled' was unexpected"
      );
    });

    it('accepts empty automations and sources arrays', () => {
      expect(() => validateBody({ ...validBody, automations: [], sources: [] })).not.toThrow();
    });

    it('rejects an automation with an empty value', () => {
      expect(() =>
        validateBody({ ...validBody, automations: [{ type: 'workflow', value: '' }] })
      ).toThrow();
    });

    it('rejects an ES|QL source with an empty value', () => {
      expect(() =>
        validateBody({ ...validBody, sources: [{ type: 'esql', value: '' }] })
      ).toThrow();
    });

    it('rejects an id in the update body', () => {
      expect(() => validateBody({ ...validBody, id: 'customer_support' })).toThrow();
    });

    it('rejects a disallowed dest type', () => {
      expect(() =>
        validateBody({ ...validBody, dest: { type: 'view', value: 'ai-index-idx-foo' } })
      ).toThrow();
    });

    it('rejects a source with a disallowed type', () => {
      expect(() =>
        validateBody({ ...validBody, sources: [{ type: 'sql', value: 'SELECT 1' }] })
      ).toThrow();
    });

    it('accepts a connector source', () => {
      expect(() =>
        validateBody({ ...validBody, sources: [{ type: 'connector', value: 'connector-1' }] })
      ).not.toThrow();
    });

    it('accepts a mix of ES|QL and connector sources', () => {
      expect(() =>
        validateBody({
          ...validBody,
          sources: [
            { type: 'esql', value: 'FROM ai-index-ds-customer_support | LIMIT 10' },
            { type: 'connector', value: 'connector-1' },
          ],
        })
      ).not.toThrow();
    });

    it('rejects a connector source with an empty value', () => {
      expect(() =>
        validateBody({ ...validBody, sources: [{ type: 'connector', value: '' }] })
      ).toThrow();
    });

    it('rejects an automation with a disallowed type', () => {
      expect(() =>
        validateBody({ ...validBody, automations: [{ type: 'cron', value: 'nightly-refresh' }] })
      ).toThrow();
    });

    it('defaults automations to an empty array when omitted', () => {
      const { automations, ...bodyWithoutAutomations } = validBody;
      expect(validateBody(bodyWithoutAutomations)).toMatchObject({ automations: [] });
    });

    it('rejects automations exceeding the max size', () => {
      const automations = Array.from({ length: 101 }, (_, i) => ({
        type: 'workflow',
        value: `workflow-${i}`,
      }));
      expect(() => validateBody({ ...validBody, automations })).toThrow();
    });

    it('rejects sources exceeding the max size', () => {
      const sources = Array.from({ length: 101 }, (_, i) => ({
        type: 'esql',
        value: `FROM index-${i}`,
      }));
      expect(() => validateBody({ ...validBody, sources })).toThrow();
    });

    it('defaults traces to an empty array when omitted', () => {
      const { traces, ...bodyWithoutTraces } = validBody;
      expect(validateBody(bodyWithoutTraces)).toMatchObject({ traces: [] });
    });

    it('defaults sources to an empty array when omitted', () => {
      const { sources, ...bodyWithoutSources } = validBody;
      expect(validateBody(bodyWithoutSources)).toMatchObject({ sources: [] });
    });

    it('rejects an index trace value with more than 50 comma-separated expressions', () => {
      const value = Array.from(
        { length: MAX_AI_INDEX_TRACE_INDEX_EXPRESSIONS + 1 },
        (_, i) => `logs-${i}`
      ).join(',');
      expect(() => validateBody({ ...validBody, traces: [{ type: 'index', value }] })).toThrow();
    });

    it('accepts an index trace value with exactly 50 comma-separated expressions', () => {
      const value = Array.from(
        { length: MAX_AI_INDEX_TRACE_INDEX_EXPRESSIONS },
        (_, i) => `logs-${i}`
      ).join(',');
      expect(() =>
        validateBody({ ...validBody, traces: [{ type: 'index', value }] })
      ).not.toThrow();
    });
  });

  describe('audit logging', () => {
    const postRequest = {
      body: {
        id: 'customer_support',
        dest: { type: 'data_stream', value: 'ai-index-ds-customer_support*' },
        automations: [],
        sources: [],
        traces: [],
      },
    };

    const putRequest = {
      params: { aiIndexId: 'customer_support' },
      body: {
        dest: { type: 'data_stream', value: 'ai-index-ds-customer_support*' },
        automations: [],
        sources: [],
        traces: [],
      },
    };

    describe('POST /api/context_engine/ai_index', () => {
      it('logs outcome:success after the create succeeds', async () => {
        aiIndexService.create.mockResolvedValue(undefined);

        await callRoute('POST', AI_INDEX_PATH, postRequest);

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({
              action: 'ai_index_create',
              type: ['creation'],
              outcome: 'success',
            }),
            kibana: { saved_object: { type: 'ai_index', id: 'customer_support' } },
          })
        );
      });

      it('logs outcome:failure on error', async () => {
        aiIndexService.create.mockRejectedValue(new AiIndexAlreadyExistsError('customer_support'));

        await callRoute('POST', AI_INDEX_PATH, postRequest);

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({
              action: 'ai_index_create',
              type: ['creation'],
              outcome: 'failure',
            }),
            kibana: { saved_object: { type: 'ai_index', id: 'customer_support' } },
          })
        );
      });

      it('logs outcome:failure when connector validation fails', async () => {
        actionsClient.getBulk.mockResolvedValue([buildConnector('slack-1', '.slack')]);

        await callRoute('POST', AI_INDEX_PATH, {
          ...postRequest,
          body: { ...postRequest.body, sources: [{ type: 'connector', value: 'slack-1' }] },
        });

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({
              action: 'ai_index_create',
              outcome: 'failure',
            }),
            kibana: { saved_object: { type: 'ai_index', id: 'customer_support' } },
          })
        );
      });
    });

    describe('PUT /api/context_engine/ai_index/{aiIndexId}', () => {
      it('logs action:ai_index_create when the index is created', async () => {
        aiIndexService.put.mockResolvedValue('created');

        await callRoute('PUT', AI_INDEX_BY_ID_PATH, putRequest);

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({
              action: 'ai_index_create',
              type: ['creation'],
              outcome: 'success',
            }),
            kibana: { saved_object: { type: 'ai_index', id: 'customer_support' } },
          })
        );
      });

      it('logs action:ai_index_update when the index is updated', async () => {
        aiIndexService.put.mockResolvedValue('updated');

        await callRoute('PUT', AI_INDEX_BY_ID_PATH, putRequest);

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({
              action: 'ai_index_update',
              type: ['change'],
              outcome: 'success',
            }),
            kibana: { saved_object: { type: 'ai_index', id: 'customer_support' } },
          })
        );
      });

      it('logs outcome:failure on error', async () => {
        aiIndexService.put.mockRejectedValue(new InvalidAiIndexDestError('bad dest'));

        await callRoute('PUT', AI_INDEX_BY_ID_PATH, putRequest);

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({
              action: 'ai_index_create_or_update',
              outcome: 'failure',
            }),
          })
        );
      });

      it('logs outcome:failure when connector validation fails', async () => {
        actionsClient.getBulk.mockResolvedValue([buildConnector('slack-1', '.slack')]);

        await callRoute('PUT', AI_INDEX_BY_ID_PATH, {
          ...putRequest,
          body: { ...putRequest.body, sources: [{ type: 'connector', value: 'slack-1' }] },
        });

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({
              action: 'ai_index_create_or_update',
              outcome: 'failure',
            }),
            kibana: { saved_object: { type: 'ai_index', id: 'customer_support' } },
          })
        );
      });
    });

    describe('GET /api/context_engine/ai_index/{aiIndexId}', () => {
      it('logs outcome:success after successful retrieval', async () => {
        aiIndexService.get.mockResolvedValue({
          id: 'customer_support',
          managed: false,
          dest: { type: 'data_stream' as const, value: 'ai-index-ds-customer_support*' },
          automations: [],
          sources: [],
          traces: [],
          date_created: '2026-07-01T00:00:00.000Z',
          date_modified: '2026-07-01T00:00:00.000Z',
        });

        await callRoute('GET', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'customer_support' } });

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({
              action: 'ai_index_get',
              type: ['access'],
              outcome: 'success',
            }),
            kibana: { saved_object: { type: 'ai_index', id: 'customer_support' } },
          })
        );
      });

      it('logs outcome:failure on error', async () => {
        aiIndexService.get.mockRejectedValue(new AiIndexNotFoundError('missing'));

        await callRoute('GET', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'missing' } });

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({ action: 'ai_index_get', outcome: 'failure' }),
            kibana: { saved_object: { type: 'ai_index', id: 'missing' } },
          })
        );
      });
    });

    describe('DELETE /api/context_engine/ai_index/{aiIndexId}', () => {
      it('logs outcome:success after the delete succeeds', async () => {
        aiIndexService.delete.mockResolvedValue(undefined);

        await callRoute('DELETE', AI_INDEX_BY_ID_PATH, {
          params: { aiIndexId: 'customer_support' },
        });

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({
              action: 'ai_index_delete',
              type: ['deletion'],
              outcome: 'success',
            }),
            kibana: { saved_object: { type: 'ai_index', id: 'customer_support' } },
          })
        );
      });

      it('logs outcome:failure on error', async () => {
        aiIndexService.delete.mockRejectedValue(new AiIndexNotFoundError('missing'));

        await callRoute('DELETE', AI_INDEX_BY_ID_PATH, { params: { aiIndexId: 'missing' } });

        expect(auditLogger.log).toHaveBeenCalledTimes(1);
        expect(auditLogger.log).toHaveBeenCalledWith(
          expect.objectContaining({
            event: expect.objectContaining({ action: 'ai_index_delete', outcome: 'failure' }),
          })
        );
      });
    });
  });

  describe('aiIndexId param validation', () => {
    const validateParams = (params: Record<string, unknown>) => {
      const { validate } = getRoute('PUT', AI_INDEX_BY_ID_PATH);
      if (!validate || !validate.request?.params) {
        throw new Error('expected a PUT params schema');
      }
      return validate.request.params.validate(params);
    };

    const validIds = ['customer_support', 'logs-app', 'index-123', 'a', '1', 'a_b-c'] as const;
    validIds.forEach((aiIndexId) => {
      it(`accepts a valid id ${aiIndexId}`, () => {
        expect(() => validateParams({ aiIndexId })).not.toThrow();
      });
    });

    const invalidIds = [
      'Customer_Support',
      'has space',
      'has.dot',
      'emoji😀',
      'slash/id',
      'tilde~',
      '_leading_underscore',
      '-leading-hyphen',
    ] as const;
    invalidIds.forEach((aiIndexId) => {
      it(`rejects an id with disallowed characters ${aiIndexId}`, () => {
        expect(() => validateParams({ aiIndexId })).toThrow(/lowercase letters, numbers, hyphens/);
      });
    });

    it('rejects an empty id', () => {
      expect(() => validateParams({ aiIndexId: '' })).toThrow();
    });
  });
});
