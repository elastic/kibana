/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { Logger } from '@kbn/core/server';
import { httpServerMock } from '@kbn/core/server/mocks';
import { KQLSyntaxError } from '@kbn/es-query';
import { WorkflowsManagementApiActions } from '@kbn/workflows';
import { WorkflowNotFoundError } from '@kbn/workflows/common/errors';
import type { SearchTriggerEventLogResult } from '@kbn/workflows-ui';
import { WorkflowConflictError } from '@kbn/workflows-yaml';
import { registerInternalRoutes } from '.';
import { workflowHistoryQuerySchema } from './get_workflow_history';
import {
  WORKFLOW_CHANGE_HISTORY_UNAVAILABLE_MESSAGE,
  WorkflowChangeHistoryDisabledError,
} from '../../../lib/workflow_change_history_disabled_error';
import { WorkflowHistoryEventNotFoundError } from '../../../lib/workflow_history_event_not_found_error';
import {
  WORKFLOW_HISTORY_PAGINATION_EXCEEDED_MESSAGE,
  WorkflowHistoryPaginationError,
} from '../../../lib/workflow_history_pagination_error';
import { ManagedWorkflowUpdateForbiddenError } from '../../managed_workflow_errors';
import type { RouteDependencies } from '../types';
import {
  WORKFLOW_EXECUTION_READ_WITH_MANAGED_SECURITY,
  WORKFLOW_READ_WITH_MANAGED_SECURITY,
} from '../utils/route_security';

describe('Internal Routes', () => {
  type MockRouteHandler = (
    context: typeof mockContext,
    request: ReturnType<typeof httpServerMock.createKibanaRequest>,
    response: ReturnType<typeof httpServerMock.createResponseFactory>
  ) => Promise<unknown>;

  /** Matches {@link registerTriggerEventsLogRoutes} → execution engine `searchTriggerEventLog`. */
  interface TriggerEventLogSearchCall {
    spaceId: string;
    kql?: string;
    from?: string;
    to?: string;
    page?: number;
    size?: number;
  }

  let routeHandlers: Record<string, { handler: MockRouteHandler }>;
  let routeSecurity: Record<string, unknown>;
  let mockApi: {
    disableAllWorkflows: jest.MockedFunction<
      (spaceId: string, request: unknown) => Promise<unknown>
    >;
    getHistoryForWorkflow: jest.Mock;
    getReadableWorkflowIds: jest.Mock;
    getWorkflowDependentsImpact: jest.Mock;
    getWorkflowExecution: jest.Mock;
    getWorkflowExecutionTree: jest.Mock;
    getWorkflowRemovalImpact: jest.Mock;
    hasWorkflowExecutionRelatives: jest.Mock;
    restoreWorkflowVersion: jest.Mock;
  };
  let mockAudit: {
    logWorkflowAccessed: jest.Mock;
    logWorkflowMget: jest.Mock;
    logWorkflowUpdated: jest.Mock;
    logWorkflowRestored: jest.Mock;
  };
  let mockTriggerEventsIsEnabled: boolean;
  let mockSearch: jest.Mock;
  const mockSearchTriggerEventLog = jest.fn<
    Promise<SearchTriggerEventLogResult>,
    [TriggerEventLogSearchCall]
  >();
  const mockRulesFind = jest.fn();
  const mockSavedObjectsFind = jest.fn();
  const mockGetSavedObjectsClient = jest.fn().mockReturnValue({ find: mockSavedObjectsFind });
  const mockGetGlobalSetting = jest.fn();

  const mockContext = {
    alerting: Promise.resolve({
      getRulesClient: jest.fn().mockResolvedValue({ find: mockRulesFind }),
    }),
    workflows: Promise.resolve({
      isWorkflowsAvailable: true,
      emitEvent: jest.fn(),
      managedWorkflows: {
        install: jest.fn(),
        uninstall: jest.fn(),
        getWorkflowStatus: jest.fn(),
        execute: jest.fn(),
      },
    }),
    licensing: Promise.resolve({
      license: {
        isAvailable: true,
        isActive: true,
        hasAtLeast: jest.fn().mockReturnValue(true),
        type: 'enterprise',
      },
    }),
    core: Promise.resolve({
      elasticsearch: { client: { asInternalUser: {} } },
      uiSettings: { client: {}, globalClient: { get: mockGetGlobalSetting } },
      savedObjects: { getClient: mockGetSavedObjectsClient },
    }),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    routeHandlers = {};
    routeSecurity = {};
    mockTriggerEventsIsEnabled = true;
    mockSearchTriggerEventLog.mockResolvedValue({
      hits: [],
      total: 0,
      page: 1,
      size: 10,
    });
    mockGetGlobalSetting.mockResolvedValue(true);
    mockApi = {
      disableAllWorkflows: jest.fn(),
      getHistoryForWorkflow: jest.fn(),
      getReadableWorkflowIds: jest.fn(),
      getWorkflowDependentsImpact: jest.fn(),
      getWorkflowExecution: jest.fn(),
      getWorkflowExecutionTree: jest.fn(),
      getWorkflowRemovalImpact: jest.fn(),
      hasWorkflowExecutionRelatives: jest.fn(),
      restoreWorkflowVersion: jest.fn(),
    };
    mockAudit = {
      logWorkflowAccessed: jest.fn(),
      logWorkflowMget: jest.fn(),
      logWorkflowUpdated: jest.fn(),
      logWorkflowRestored: jest.fn(),
    };
    mockSearch = jest.fn().mockResolvedValue({
      hits: { hits: [], total: { value: 0, relation: 'eq' } },
    });

    const mockWorkflowsService = {
      getWorkflowsExecutionEngine: jest.fn().mockImplementation(async () => ({
        triggerEvents: {
          isEnabled: mockTriggerEventsIsEnabled,
          searchTriggerEventLog: mockSearchTriggerEventLog,
        },
      })),
      getCoreStart: jest.fn().mockResolvedValue({
        elasticsearch: {
          client: {
            asInternalUser: {
              search: mockSearch,
            },
          },
        },
      }),
    };

    const createVersionedRoute = (method: string, path: string) => ({
      addVersion: jest.fn().mockImplementation((_config: unknown, handler: MockRouteHandler) => {
        routeHandlers[`${method}:${path}`] = { handler };
        return { addVersion: jest.fn() };
      }),
    });

    const mockRouter = {
      versioned: {
        get: jest.fn().mockImplementation((config: { path: string; security?: unknown }) => {
          routeSecurity[`GET:${config.path}`] = config.security;
          return createVersionedRoute('GET', config.path);
        }),
        post: jest
          .fn()
          .mockImplementation((config: { path: string }) =>
            createVersionedRoute('POST', config.path)
          ),
      },
    };

    const logger: Logger = {
      error: jest.fn(),
      warn: jest.fn(),
      info: jest.fn(),
      debug: jest.fn(),
    } as unknown as Logger;

    const routeDependencies: RouteDependencies = {
      router: mockRouter,
      api: mockApi,
      workflowsService: mockWorkflowsService,
      logger,
      spaces: { getSpaceId: jest.fn().mockReturnValue('default') },
      audit: mockAudit,
    } as unknown as RouteDependencies;

    registerInternalRoutes(routeDependencies);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should register the config route handler', () => {
    expect(routeHandlers[`GET:/internal/workflows/config`]).toBeDefined();
    expect(routeHandlers[`GET:/internal/workflows/config`].handler).toEqual(expect.any(Function));
  });

  it('should return eventDrivenExecutionEnabled true when engine returns true', async () => {
    mockTriggerEventsIsEnabled = true;

    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest();

    await routeHandlers[`GET:/internal/workflows/config`].handler(mockContext, request, response);

    expect(response.ok).toHaveBeenCalledWith({
      body: { eventDrivenExecutionEnabled: true },
    });
  });

  it('should return eventDrivenExecutionEnabled false when engine returns false', async () => {
    mockTriggerEventsIsEnabled = false;

    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest();

    await routeHandlers[`GET:/internal/workflows/config`].handler(mockContext, request, response);

    expect(response.ok).toHaveBeenCalledWith({
      body: { eventDrivenExecutionEnabled: false },
    });
  });

  it('returns the workflow ids readable in the request space', async () => {
    mockApi.getReadableWorkflowIds.mockResolvedValue(['a', 'b']);

    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest();

    await routeHandlers['GET:/internal/workflows/readable_workflow_ids'].handler(
      mockContext,
      request,
      response
    );

    expect(mockApi.getReadableWorkflowIds).toHaveBeenCalledWith('default', request, {
      includeManaged: false,
    });
    expect(response.ok).toHaveBeenCalledWith({ body: { workflowIds: ['a', 'b'] } });
  });

  it('includes managed workflows for callers who can read managed executions', async () => {
    mockApi.getReadableWorkflowIds.mockResolvedValue(['a']);

    const response = httpServerMock.createResponseFactory();
    const request = Object.assign(httpServerMock.createKibanaRequest(), {
      authzResult: {
        [WorkflowsManagementApiActions.readExecution]: true,
        [WorkflowsManagementApiActions.readManagedExecution]: true,
      },
    });

    await routeHandlers['GET:/internal/workflows/readable_workflow_ids'].handler(
      mockContext,
      request,
      response
    );

    expect(mockApi.getReadableWorkflowIds).toHaveBeenCalledWith('default', request, {
      includeManaged: true,
    });
  });

  it('should register the disable route handler', () => {
    expect(routeHandlers[`POST:/internal/workflows/disable`]).toBeDefined();
    expect(routeHandlers[`POST:/internal/workflows/disable`].handler).toEqual(expect.any(Function));
  });

  it('should register trigger event log search routes', () => {
    expect(routeHandlers[`POST:/internal/workflows/trigger_events/_search`]).toBeDefined();
  });

  it('should register the workflow history route handler', () => {
    expect(routeHandlers[`GET:/internal/workflows/workflow/{id}/history`]).toBeDefined();
  });

  it('should surface managed workflow read on the workflow history route security', () => {
    expect(routeSecurity[`GET:/internal/workflows/workflow/{id}/history`]).toEqual(
      WORKFLOW_READ_WITH_MANAGED_SECURITY
    );
  });

  it('should register the workflow restore route handler', () => {
    expect(
      routeHandlers[`POST:/internal/workflows/workflow/{id}/history/{eventId}/restore`]
    ).toBeDefined();
  });

  const createHistoryRequest = (
    options: Parameters<typeof httpServerMock.createKibanaRequest>[0],
    authzResult: Record<string, boolean> = { [WorkflowsManagementApiActions.read]: true }
  ) => Object.assign(httpServerMock.createKibanaRequest(options), { authzResult });

  it('should call api.getHistoryForWorkflow with page/per_page defaults', async () => {
    const history = { page: 1, perPage: 20, total: 1, items: [{ id: 'event-1' }] };
    mockApi.getHistoryForWorkflow.mockResolvedValue(history);

    const response = httpServerMock.createResponseFactory();
    const request = createHistoryRequest({ params: { id: 'wf-1' } });

    await routeHandlers[`GET:/internal/workflows/workflow/{id}/history`].handler(
      mockContext,
      request,
      response
    );

    expect(mockApi.getHistoryForWorkflow).toHaveBeenCalledWith('wf-1', 'default', {
      page: 1,
      perPage: 20,
      request,
      allowManagedWorkflowRead: false,
    });
    expect(response.ok).toHaveBeenCalledWith({ body: history });
  });

  it('should pass through page and per_page query params', async () => {
    mockApi.getHistoryForWorkflow.mockResolvedValue({ page: 2, perPage: 5, total: 0, items: [] });

    const response = httpServerMock.createResponseFactory();
    const request = createHistoryRequest({
      params: { id: 'wf-1' },
      query: { page: 2, per_page: 5 },
    });

    await routeHandlers[`GET:/internal/workflows/workflow/{id}/history`].handler(
      mockContext,
      request,
      response
    );

    expect(mockApi.getHistoryForWorkflow).toHaveBeenCalledWith('wf-1', 'default', {
      page: 2,
      perPage: 5,
      request,
      allowManagedWorkflowRead: false,
    });
  });

  it('allows managed workflow history for callers who can read managed workflows', async () => {
    mockApi.getHistoryForWorkflow.mockResolvedValue({ page: 1, perPage: 20, total: 0, items: [] });

    const response = httpServerMock.createResponseFactory();
    const request = createHistoryRequest(
      { params: { id: 'wf-1' } },
      {
        [WorkflowsManagementApiActions.read]: true,
        [WorkflowsManagementApiActions.readManaged]: true,
      }
    );

    await routeHandlers[`GET:/internal/workflows/workflow/{id}/history`].handler(
      mockContext,
      request,
      response
    );

    expect(mockApi.getHistoryForWorkflow).toHaveBeenCalledWith('wf-1', 'default', {
      page: 1,
      perPage: 20,
      request,
      allowManagedWorkflowRead: true,
    });
  });

  it('returns forbidden for workflow history without workflow read privilege', async () => {
    const response = httpServerMock.createResponseFactory();
    const request = createHistoryRequest(
      { params: { id: 'wf-1' } },
      { [WorkflowsManagementApiActions.readManaged]: true }
    );

    await routeHandlers[`GET:/internal/workflows/workflow/{id}/history`].handler(
      mockContext,
      request,
      response
    );

    expect(response.forbidden).toHaveBeenCalled();
    expect(mockApi.getHistoryForWorkflow).not.toHaveBeenCalled();
  });

  it('returns bad request when change history is not initialized', async () => {
    mockApi.getHistoryForWorkflow.mockRejectedValue(new WorkflowChangeHistoryDisabledError());

    const response = httpServerMock.createResponseFactory();
    const request = createHistoryRequest({ params: { id: 'wf-1' } });

    await routeHandlers[`GET:/internal/workflows/workflow/{id}/history`].handler(
      mockContext,
      request,
      response
    );

    expect(response.badRequest).toHaveBeenCalledWith({
      body: {
        message: WORKFLOW_CHANGE_HISTORY_UNAVAILABLE_MESSAGE,
        attributes: {
          code: 'HISTORY_DISABLED',
        },
      },
    });
    expect(mockAudit.logWorkflowAccessed).toHaveBeenCalledWith(request, {
      id: 'wf-1',
      error: expect.any(WorkflowChangeHistoryDisabledError),
    });
  });

  it('returns bad request when history pagination exceeds the result window', async () => {
    mockApi.getHistoryForWorkflow.mockRejectedValue(new WorkflowHistoryPaginationError());

    const response = httpServerMock.createResponseFactory();
    const request = createHistoryRequest({
      params: { id: 'wf-1' },
      query: { page: 101, per_page: 100 },
    });

    await routeHandlers[`GET:/internal/workflows/workflow/{id}/history`].handler(
      mockContext,
      request,
      response
    );

    expect(mockApi.getHistoryForWorkflow).toHaveBeenCalledWith('wf-1', 'default', {
      page: 101,
      perPage: 100,
      request,
      allowManagedWorkflowRead: false,
    });
    expect(response.badRequest).toHaveBeenCalledWith({
      body: {
        message: WORKFLOW_HISTORY_PAGINATION_EXCEEDED_MESSAGE,
      },
    });
    expect(mockAudit.logWorkflowAccessed).toHaveBeenCalledWith(request, {
      id: 'wf-1',
      error: expect.any(WorkflowHistoryPaginationError),
    });
  });

  it('should call api.restoreWorkflowVersion and return the restored workflow', async () => {
    const restored = {
      id: 'wf-1',
      version: 8,
      lastUpdatedAt: '2026-01-02T00:00:00.000Z',
      lastUpdatedBy: 'alice',
      enabled: true,
      valid: true,
      validationErrors: [],
    };
    mockApi.restoreWorkflowVersion.mockResolvedValue(restored);

    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({
      params: { id: 'wf-1', eventId: 'event-v3' },
    });

    await routeHandlers[`POST:/internal/workflows/workflow/{id}/history/{eventId}/restore`].handler(
      mockContext,
      request,
      response
    );

    expect(mockApi.restoreWorkflowVersion).toHaveBeenCalledWith(
      'wf-1',
      'event-v3',
      'default',
      request
    );
    expect(response.ok).toHaveBeenCalledWith({ body: restored });
    expect(mockAudit.logWorkflowRestored).toHaveBeenCalledWith(request, {
      id: 'wf-1',
      eventId: 'event-v3',
      version: 8,
    });
    expect(mockAudit.logWorkflowUpdated).not.toHaveBeenCalled();
  });

  it('returns bad request when restore is requested before change history is initialized', async () => {
    mockApi.restoreWorkflowVersion.mockRejectedValue(new WorkflowChangeHistoryDisabledError());

    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({
      params: { id: 'wf-1', eventId: 'event-v3' },
    });

    await routeHandlers[`POST:/internal/workflows/workflow/{id}/history/{eventId}/restore`].handler(
      mockContext,
      request,
      response
    );

    expect(response.badRequest).toHaveBeenCalledWith({
      body: {
        message: WORKFLOW_CHANGE_HISTORY_UNAVAILABLE_MESSAGE,
        attributes: {
          code: 'HISTORY_DISABLED',
        },
      },
    });
    expect(mockAudit.logWorkflowRestored).toHaveBeenCalledWith(request, {
      id: 'wf-1',
      eventId: 'event-v3',
      error: expect.any(WorkflowChangeHistoryDisabledError),
    });
  });

  it('returns not found when the history event does not exist', async () => {
    mockApi.restoreWorkflowVersion.mockRejectedValue(
      new WorkflowHistoryEventNotFoundError('wf-1', 'missing-event')
    );

    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({
      params: { id: 'wf-1', eventId: 'missing-event' },
    });

    await routeHandlers[`POST:/internal/workflows/workflow/{id}/history/{eventId}/restore`].handler(
      mockContext,
      request,
      response
    );

    expect(response.notFound).toHaveBeenCalledWith({
      body: {
        message: "Change history event 'missing-event' not found for workflow 'wf-1'.",
      },
    });
    expect(mockAudit.logWorkflowRestored).toHaveBeenCalledWith(request, {
      id: 'wf-1',
      eventId: 'missing-event',
      error: expect.any(WorkflowHistoryEventNotFoundError),
    });
  });

  it('returns forbidden when restoring a managed workflow', async () => {
    mockApi.restoreWorkflowVersion.mockRejectedValue(new ManagedWorkflowUpdateForbiddenError());

    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({
      params: { id: 'managed-wf', eventId: 'event-v3' },
    });

    await routeHandlers[`POST:/internal/workflows/workflow/{id}/history/{eventId}/restore`].handler(
      mockContext,
      request,
      response
    );

    expect(response.forbidden).toHaveBeenCalledWith({
      body: {
        message: 'Managed workflows cannot be edited. You can only enable or disable them.',
      },
    });
  });

  it('returns conflict when restore hits an OCC write conflict', async () => {
    mockApi.restoreWorkflowVersion.mockRejectedValue(
      new WorkflowConflictError('Workflow was updated by another user.', 'wf-1')
    );

    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({
      params: { id: 'wf-1', eventId: 'event-v3' },
    });

    await routeHandlers[`POST:/internal/workflows/workflow/{id}/history/{eventId}/restore`].handler(
      mockContext,
      request,
      response
    );

    expect(response.conflict).toHaveBeenCalledWith({
      body: {
        error: 'Conflict',
        message: 'Workflow was updated by another user.',
        statusCode: 409,
        workflowId: 'wf-1',
      },
    });
  });

  it('returns not found when the workflow does not exist', async () => {
    mockApi.restoreWorkflowVersion.mockRejectedValue(new WorkflowNotFoundError('missing'));

    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({
      params: { id: 'missing', eventId: 'event-v3' },
    });

    await routeHandlers[`POST:/internal/workflows/workflow/{id}/history/{eventId}/restore`].handler(
      mockContext,
      request,
      response
    );

    expect(response.notFound).toHaveBeenCalledWith({
      body: {
        message: 'Workflow with id "missing" not found.',
      },
    });
  });

  it('forwards trigger event log search params to the execution engine', async () => {
    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({
      body: { kql: 'triggerId : x', page: 2, size: 25 },
    });

    await routeHandlers[`POST:/internal/workflows/trigger_events/_search`].handler(
      mockContext,
      request,
      response
    );

    expect(mockSearchTriggerEventLog).toHaveBeenCalledWith({
      spaceId: 'default',
      kql: 'triggerId : x',
      from: undefined,
      to: undefined,
      page: 2,
      size: 25,
    });
    expect(response.ok).toHaveBeenCalledWith({
      body: { hits: [], total: 0, page: 1, size: 10 },
    });
  });

  it('forwards payload.* KQL to the execution engine unchanged', async () => {
    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({
      body: { kql: 'payload.workflow.status : failed', page: 1, size: 10 },
    });

    await routeHandlers[`POST:/internal/workflows/trigger_events/_search`].handler(
      mockContext,
      request,
      response
    );

    expect(mockSearchTriggerEventLog).toHaveBeenCalledWith({
      spaceId: 'default',
      kql: 'payload.workflow.status : failed',
      from: undefined,
      to: undefined,
      page: 1,
      size: 10,
    });
  });

  it('returns 400 when trigger event log search throws KQLSyntaxError', async () => {
    const kqlError = new KQLSyntaxError(
      {
        message: 'Expected',
        expected: null,
        found: '',
        location: { start: { offset: 0 } },
      } as ConstructorParameters<typeof KQLSyntaxError>[0],
      'bad:'
    );
    mockSearchTriggerEventLog.mockRejectedValueOnce(kqlError);

    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({ body: {} });

    await routeHandlers[`POST:/internal/workflows/trigger_events/_search`].handler(
      mockContext,
      request,
      response
    );

    expect(response.badRequest).toHaveBeenCalledWith({
      body: { message: kqlError.shortMessage },
    });
  });

  it('should call api.disableAllWorkflows scoped to the request space', async () => {
    mockApi.disableAllWorkflows.mockResolvedValue({ total: 3, disabled: 3, failures: [] });

    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest();

    await routeHandlers[`POST:/internal/workflows/disable`].handler(mockContext, request, response);

    expect(mockApi.disableAllWorkflows).toHaveBeenCalledWith('default', request);
    expect(response.ok).toHaveBeenCalledWith({
      body: { total: 3, disabled: 3, failures: [] },
    });
  });

  it('should return the rules that run the given workflows', async () => {
    const filter =
      'alert.attributes.actions:{ actionRef: "system_action:system-connector-.workflows" and params.subActionParams.workflowId: ("wf-1" or "wf-\\"2") }';
    mockRulesFind.mockResolvedValue({
      total: 12,
      data: [{ id: 'rule-1', name: 'Rule 1', alertTypeId: 'siem.queryRule' }],
    });
    mockSavedObjectsFind.mockResolvedValue({ total: 14, saved_objects: [] });

    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({ body: { ids: ['wf-1', 'wf-"2'] } });

    await routeHandlers[`POST:/internal/workflows/_linked_rules`].handler(
      mockContext,
      request,
      response
    );

    expect(mockRulesFind).toHaveBeenCalledWith({
      options: { filter, page: 1, perPage: 10, sortField: 'name', sortOrder: 'asc' },
    });
    expect(mockGetSavedObjectsClient).toHaveBeenCalledWith({
      includedHiddenTypes: ['alert'],
      excludedExtensions: ['security'],
    });
    expect(mockSavedObjectsFind).toHaveBeenCalledWith({ type: 'alert', filter, perPage: 0 });
    expect(response.ok).toHaveBeenCalledWith({
      body: {
        total: 12,
        hiddenTotal: 2,
        rules: [{ id: 'rule-1', name: 'Rule 1', ruleTypeId: 'siem.queryRule' }],
      },
    });
  });

  it('should count linked rules that the user cannot read', async () => {
    mockRulesFind.mockResolvedValue({ total: 0, data: [] });
    mockSavedObjectsFind.mockResolvedValue({ total: 2, saved_objects: [] });

    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({ body: { ids: ['wf-1'] } });

    await routeHandlers[`POST:/internal/workflows/_linked_rules`].handler(
      mockContext,
      request,
      response
    );

    expect(response.ok).toHaveBeenCalledWith({ body: { total: 0, hiddenTotal: 2, rules: [] } });
  });

  it('should return forbidden when the user cannot read any rule types', async () => {
    mockRulesFind.mockRejectedValue(
      Boom.forbidden('Unauthorized to find rules for any rule types.')
    );

    const response = httpServerMock.createResponseFactory();
    const request = httpServerMock.createKibanaRequest({ body: { ids: ['wf-1'] } });

    await routeHandlers[`POST:/internal/workflows/_linked_rules`].handler(
      mockContext,
      request,
      response
    );

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 403,
      body: { message: 'Unauthorized to find rules for any rule types.' },
    });
  });

  const createImpactRequest = (
    options: Parameters<typeof httpServerMock.createKibanaRequest>[0],
    authzResult: Record<string, boolean> = { [WorkflowsManagementApiActions.read]: true }
  ) => Object.assign(httpServerMock.createKibanaRequest(options), { authzResult });

  it('analyzes the draft YAML against the workflows connected to it', async () => {
    const impact = { analysis: { dependents: [] }, calledWorkflows: [] };
    mockApi.getWorkflowDependentsImpact.mockResolvedValue(impact);

    const response = httpServerMock.createResponseFactory();
    const request = createImpactRequest({
      params: { id: 'wf-1' },
      body: { yaml: 'name: draft' },
    });

    await routeHandlers[`POST:/internal/workflows/workflow/{id}/_dependents_impact`].handler(
      mockContext,
      request,
      response
    );

    expect(mockApi.getWorkflowDependentsImpact).toHaveBeenCalledWith(
      'wf-1',
      'default',
      request,
      'name: draft',
      { allowManagedWorkflowRead: false }
    );
    expect(response.ok).toHaveBeenCalledWith({ body: impact });
    expect(mockAudit.logWorkflowAccessed).toHaveBeenCalledWith(request, { id: 'wf-1' });
  });

  it('lets the analysis read managed workflows only with the managed read privilege', async () => {
    mockApi.getWorkflowDependentsImpact.mockResolvedValue({});
    mockApi.getWorkflowRemovalImpact.mockResolvedValue({ callers: [], indirect: 0 });
    const authzResult = {
      [WorkflowsManagementApiActions.read]: true,
      [WorkflowsManagementApiActions.readManaged]: true,
    };

    await routeHandlers[`POST:/internal/workflows/workflow/{id}/_dependents_impact`].handler(
      mockContext,
      createImpactRequest({ params: { id: 'wf-1' }, body: {} }, authzResult),
      httpServerMock.createResponseFactory()
    );
    await routeHandlers[`POST:/internal/workflows/_removal_impact`].handler(
      mockContext,
      createImpactRequest({ body: { ids: ['wf-1'] } }, authzResult),
      httpServerMock.createResponseFactory()
    );

    expect(mockApi.getWorkflowDependentsImpact.mock.calls[0][4]).toEqual({
      allowManagedWorkflowRead: true,
    });
    expect(mockApi.getWorkflowRemovalImpact.mock.calls[0][3]).toEqual({
      allowManagedWorkflowRead: true,
    });
  });

  it('rejects impact requests without the base read privilege', async () => {
    const authzResult = { [WorkflowsManagementApiActions.readManaged]: true };
    const dependentsResponse = httpServerMock.createResponseFactory();
    const removalResponse = httpServerMock.createResponseFactory();

    await routeHandlers[`POST:/internal/workflows/workflow/{id}/_dependents_impact`].handler(
      mockContext,
      createImpactRequest({ params: { id: 'wf-1' }, body: {} }, authzResult),
      dependentsResponse
    );
    await routeHandlers[`POST:/internal/workflows/_removal_impact`].handler(
      mockContext,
      createImpactRequest({ body: { ids: ['wf-1'] } }, authzResult),
      removalResponse
    );

    expect(dependentsResponse.forbidden).toHaveBeenCalled();
    expect(removalResponse.forbidden).toHaveBeenCalled();
    expect(mockApi.getWorkflowDependentsImpact).not.toHaveBeenCalled();
    expect(mockApi.getWorkflowRemovalImpact).not.toHaveBeenCalled();
  });

  it('returns not found when analyzing a workflow that does not exist', async () => {
    mockApi.getWorkflowDependentsImpact.mockRejectedValue(new WorkflowNotFoundError('wf-1'));

    const response = httpServerMock.createResponseFactory();
    const request = createImpactRequest({ params: { id: 'wf-1' }, body: {} });

    await routeHandlers[`POST:/internal/workflows/workflow/{id}/_dependents_impact`].handler(
      mockContext,
      request,
      response
    );

    expect(response.notFound).toHaveBeenCalled();
  });

  it('lists the workflows that fail when the given workflows stop running', async () => {
    const impact = { callers: [{ id: 'parent', name: 'Parent' }], indirect: 1 };
    mockApi.getWorkflowRemovalImpact.mockResolvedValue(impact);

    const response = httpServerMock.createResponseFactory();
    const request = createImpactRequest({ body: { ids: ['wf-1', 'wf-2'] } });

    await routeHandlers[`POST:/internal/workflows/_removal_impact`].handler(
      mockContext,
      request,
      response
    );

    expect(mockApi.getWorkflowRemovalImpact).toHaveBeenCalledWith(
      ['wf-1', 'wf-2'],
      'default',
      request,
      { allowManagedWorkflowRead: false }
    );
    expect(response.ok).toHaveBeenCalledWith({ body: impact });
    expect(mockAudit.logWorkflowMget).toHaveBeenCalledWith(request, {
      requestedCount: 2,
      returnedCount: impact.callers.length,
    });
  });

  it('rejects non-integer workflow history page values at route validation', () => {
    expect(() => workflowHistoryQuerySchema.validate({ page: 1.5 })).toThrow(
      'page must be an integer'
    );
  });

  describe('execution tree routes', () => {
    const TREE_ROUTE = 'GET:/internal/workflows/executions/{executionId}/tree';
    const CHECK_ROUTE = 'GET:/internal/workflows/executions/{executionId}/tree/_check';

    const createExecutionRequest = (authzResult: Record<string, boolean> = {}) =>
      Object.assign(httpServerMock.createKibanaRequest({ params: { executionId: 'exec-1' } }), {
        authzResult: { [WorkflowsManagementApiActions.readExecution]: true, ...authzResult },
      });

    beforeEach(() => {
      mockApi.getWorkflowExecution.mockResolvedValue({ id: 'exec-1', managed: false });
    });

    it.each([TREE_ROUTE, CHECK_ROUTE])(
      'should register %s with the execution read security',
      (route) => {
        expect(routeHandlers[route]).toBeDefined();
        expect(routeSecurity[route]).toEqual(WORKFLOW_EXECUTION_READ_WITH_MANAGED_SECURITY);
      }
    );

    it.each([TREE_ROUTE, CHECK_ROUTE])(
      'should return not found from %s when the execution tree setting is off',
      async (route) => {
        mockGetGlobalSetting.mockResolvedValue(false);
        const response = httpServerMock.createResponseFactory();

        await routeHandlers[route].handler(mockContext, createExecutionRequest(), response);

        expect(response.notFound).toHaveBeenCalled();
        expect(mockApi.getWorkflowExecution).not.toHaveBeenCalled();
      }
    );

    it.each([TREE_ROUTE, CHECK_ROUTE])(
      'should return not found from %s when the caller cannot read the execution',
      async (route) => {
        mockApi.getWorkflowExecution.mockResolvedValue(null);
        const response = httpServerMock.createResponseFactory();

        await routeHandlers[route].handler(mockContext, createExecutionRequest(), response);

        expect(response.notFound).toHaveBeenCalled();
        expect(mockApi.getWorkflowExecutionTree).not.toHaveBeenCalled();
        expect(mockApi.hasWorkflowExecutionRelatives).not.toHaveBeenCalled();
      }
    );

    it.each([TREE_ROUTE, CHECK_ROUTE])(
      'should return forbidden from %s when the execution is managed and the caller cannot read managed executions',
      async (route) => {
        mockApi.getWorkflowExecution.mockResolvedValue({ id: 'exec-1', managed: true });
        const response = httpServerMock.createResponseFactory();

        await routeHandlers[route].handler(mockContext, createExecutionRequest(), response);

        expect(response.forbidden).toHaveBeenCalled();
      }
    );

    it('should return the tree without managed runs when the caller cannot read managed executions', async () => {
      const tree = { rootExecutionId: 'exec-1', nodes: [], truncated: false };
      mockApi.getWorkflowExecutionTree.mockResolvedValue(tree);
      const response = httpServerMock.createResponseFactory();
      const request = createExecutionRequest();

      await routeHandlers[TREE_ROUTE].handler(mockContext, request, response);

      expect(mockApi.getWorkflowExecutionTree).toHaveBeenCalledWith('exec-1', 'default', {
        includeManaged: false,
        request,
      });
      expect(response.ok).toHaveBeenCalledWith({ body: tree });
    });

    it('should include managed runs in the tree when the caller can read managed executions', async () => {
      mockApi.getWorkflowExecutionTree.mockResolvedValue({});
      const request = createExecutionRequest({
        [WorkflowsManagementApiActions.readManagedExecution]: true,
      });

      await routeHandlers[TREE_ROUTE].handler(
        mockContext,
        request,
        httpServerMock.createResponseFactory()
      );

      expect(mockApi.getWorkflowExecutionTree).toHaveBeenCalledWith('exec-1', 'default', {
        includeManaged: true,
        request,
      });
    });

    it('should return whether the execution has relatives', async () => {
      mockApi.hasWorkflowExecutionRelatives.mockResolvedValue(true);
      const response = httpServerMock.createResponseFactory();
      const request = createExecutionRequest();

      await routeHandlers[CHECK_ROUTE].handler(mockContext, request, response);

      expect(mockApi.hasWorkflowExecutionRelatives).toHaveBeenCalledWith(
        'exec-1',
        'default',
        request
      );
      expect(response.ok).toHaveBeenCalledWith({ body: { hasRelatives: true } });
    });
  });
});
