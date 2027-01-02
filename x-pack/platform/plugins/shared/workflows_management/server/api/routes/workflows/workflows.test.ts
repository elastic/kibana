/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IRouter } from '@kbn/core/server';
import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { asSpaceId } from '@kbn/core-spaces-common';
import { WorkflowsManagementApiActions } from '@kbn/workflows';
import { WorkflowNotFoundError } from '@kbn/workflows/common/errors';
import {
  getManagedWorkflowSelectorVisibilityContext,
  getManagedWorkflowSolutionVisibilityContext,
} from '@kbn/workflows/managed';
import { registerWorkflowRoutes } from '.';
import { triggerQuotaUsageRequest } from './get_trigger_quota_usage';
import { ManagedWorkflowExecutionReadForbiddenError } from '../../managed_workflow_execution_read_error';
import { ManagedWorkflowReadForbiddenError } from '../../managed_workflow_read_error';
import type { RouteDependencies } from '../types';
import { handleRouteError } from '../utils/route_error_handlers';
import {
  WORKFLOW_CLONE_SECURITY,
  WORKFLOW_CREATE_SECURITY,
  WORKFLOW_READ_WITH_EXECUTION_EXTENDED_SECURITY,
  WORKFLOW_READ_WITH_MANAGED_SECURITY,
  WORKFLOW_UPDATE_SECURITY,
} from '../utils/route_security';
import { createWorkflowManagementAuditLogMock } from '../utils/workflow_audit_logging.mock';

jest.mock('../utils/route_error_handlers', () => ({
  handleRouteError: jest.fn((response: { customError: jest.Mock }, error: Error) =>
    response.customError({ statusCode: 500, body: { message: String(error) } })
  ),
}));

const createLicensingContext = () => ({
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
    security: {
      audit: {
        logger: {
          enabled: false,
          log: jest.fn(),
          includeSavedObjectNames: false,
        },
      },
    },
  }),
});

const createRequest: typeof httpServerMock.createKibanaRequest = (options = {}) =>
  httpServerMock.createKibanaRequest({ spaceId: asSpaceId('default-space'), ...options });

describe('Workflow routes', () => {
  let routeHandlers: Record<string, { config?: any; handler: (...args: any[]) => Promise<any> }>;
  let routeSecurity: Record<string, unknown>;
  let mockApi: Record<string, jest.Mock>;
  const getTriggerQuotaUsage = jest.fn();
  let mockBulkGetProfiles: jest.Mock;
  const mockSuggestProfiles = jest.fn();
  let mockAudit: ReturnType<typeof createWorkflowManagementAuditLogMock>;
  let mockLogger: ReturnType<typeof loggingSystemMock.createLogger>;

  const mockResponse = () => httpServerMock.createResponseFactory();
  const defaultAuthzResult = {
    [WorkflowsManagementApiActions.read]: true,
    [WorkflowsManagementApiActions.readManaged]: true,
    [WorkflowsManagementApiActions.readExecution]: true,
    [WorkflowsManagementApiActions.readManagedExecution]: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    routeHandlers = {};
    routeSecurity = {};
    mockLogger = loggingSystemMock.createLogger();
    mockAudit = createWorkflowManagementAuditLogMock();
    jest.spyOn(mockAudit, 'logWorkflowUpdated');

    mockBulkGetProfiles = jest.fn();
    mockApi = {
      getWorkflows: jest.fn(),
      getWorkflow: jest.fn(),
      getWorkflowsByIds: jest.fn(),
      getWorkflowsSourceByIds: jest.fn(),
      findExistingWorkflowIds: jest.fn(),
      createWorkflow: jest.fn(),
      updateWorkflow: jest.fn(),
      updateAccessControl: jest.fn(),
      assertWorkflowAccess: jest.fn(),
      deleteWorkflows: jest.fn(),
      bulkCreateWorkflows: jest.fn(),
      cloneWorkflow: jest.fn(),
      validateWorkflow: jest.fn(),
      getWorkflowStats: jest.fn(),
      getWorkflowAggs: jest.fn(),
      getAvailableConnectors: jest.fn(),
      getWorkflowJsonSchema: jest.fn(),
    };

    const createVersionedRoute = (method: string, path: string) => ({
      addVersion: jest
        .fn()
        .mockImplementation((config: unknown, handler: (...args: any[]) => Promise<any>) => {
          routeHandlers[`${method}:${path}`] = {
            config,
            handler: async (context, request, response) => {
              request.authzResult ??= defaultAuthzResult;
              return handler(context, request, response);
            },
          };
          return { addVersion: jest.fn() };
        }),
    });

    const mockRouter = {
      get: jest
        .fn()
        .mockImplementation(
          (
            config: Parameters<IRouter['get']>[0],
            handler: (typeof routeHandlers)[string]['handler']
          ) => {
            routeSecurity[`GET:${config.path}`] = config.security;
            routeHandlers[`GET:${config.path}`] = { handler };
          }
        ),
      put: jest
        .fn()
        .mockImplementation(
          (
            config: Parameters<IRouter['put']>[0],
            handler: (typeof routeHandlers)[string]['handler']
          ) => {
            routeSecurity[`PUT:${config.path}`] = config.security;
            routeHandlers[`PUT:${config.path}`] = { handler };
          }
        ),
      post: jest.fn(
        (
          config: Parameters<IRouter['post']>[0],
          handler: (typeof routeHandlers)[string]['handler']
        ) => {
          routeSecurity[`POST:${config.path}`] = config.security;
          routeHandlers[`POST:${config.path}`] = { handler };
        }
      ),
      versioned: {
        get: jest.fn().mockImplementation((config: { path: string; security?: unknown }) => {
          routeSecurity[`GET:${config.path}`] = config.security;
          return createVersionedRoute('GET', config.path);
        }),
        post: jest.fn().mockImplementation((config: { path: string; security?: unknown }) => {
          routeSecurity[`POST:${config.path}`] = config.security;
          return createVersionedRoute('POST', config.path);
        }),
        put: jest.fn().mockImplementation((config: { path: string; security?: unknown }) => {
          routeSecurity[`PUT:${config.path}`] = config.security;
          return createVersionedRoute('PUT', config.path);
        }),
        delete: jest.fn().mockImplementation((config: { path: string; security?: unknown }) => {
          routeSecurity[`DELETE:${config.path}`] = config.security;
          return createVersionedRoute('DELETE', config.path);
        }),
      },
    } as unknown as jest.Mocked<IRouter>;

    registerWorkflowRoutes({
      router: mockRouter,
      api: mockApi as any,
      workflowsService: {
        getWorkflowsExecutionEngine: jest.fn().mockResolvedValue({ getTriggerQuotaUsage }),
        getCoreStart: jest.fn().mockResolvedValue({
          userProfile: { bulkGet: mockBulkGetProfiles, suggest: mockSuggestProfiles },
        }),
        getPluginsStart: jest.fn().mockResolvedValue({
          security: { authz: { actions: { api: { get: (action: string) => `api:${action}` } } } },
        }),
      },
      config: { import: {}, runAsModes: { enabled: true } },
      logger: mockLogger,
      audit: mockAudit,
    } as unknown as RouteDependencies);
  });

  it('requires create access and suggests only Workflows readers in the draft space', async () => {
    const key = 'POST:/internal/workflows/_suggest_user_profiles';
    const body = { name: 'bob', size: 20, dataPath: 'avatar' };
    const profiles = [{ uid: 'bob-uid' }];
    mockSuggestProfiles.mockResolvedValueOnce(profiles);
    const response = mockResponse();
    expect(routeSecurity[key]).toEqual(WORKFLOW_CREATE_SECURITY);
    await routeHandlers[key].handler(createLicensingContext(), createRequest({ body }), response);
    expect(mockSuggestProfiles).toHaveBeenCalledWith({
      ...body,
      requiredPrivileges: {
        spaceId: 'default-space',
        privileges: { kibana: [`api:${WorkflowsManagementApiActions.read}`] },
      },
    });
    expect(response.ok).toHaveBeenCalledWith({ body: profiles });
    expect(mockApi.getWorkflow).not.toHaveBeenCalled();
    expect(mockApi.createWorkflow).not.toHaveBeenCalled();
  });

  it('still checks manage access before suggesting users on a saved workflow', async () => {
    const key = 'POST:/internal/workflows/{id}/_suggest_user_profiles';
    const request = createRequest({ params: { id: 'saved' }, body: { name: 'bob' } });
    mockApi.assertWorkflowAccess.mockRejectedValueOnce(new Error('denied'));
    expect(routeSecurity[key]).toEqual(WORKFLOW_UPDATE_SECURITY);
    await routeHandlers[key].handler(createLicensingContext(), request, mockResponse());
    expect(mockApi.assertWorkflowAccess).toHaveBeenCalledWith(
      'saved',
      'default-space',
      'manage',
      request,
      { auditOverride: false }
    );
    expect(mockSuggestProfiles).not.toHaveBeenCalled();
  });

  describe('GET:/api/workflows', () => {
    const key = 'GET:/api/workflows';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should call api.getWorkflows with query filters and space id when license is valid', async () => {
      const list = { workflows: [], total: 0 };
      mockApi.getWorkflows.mockResolvedValue(list);
      const request = createRequest({
        query: {
          size: 10,
          page: 2,
          enabled: true,
          createdBy: 'user-1',
          tags: ['a'],
          query: 'search',
        },
      });
      (request as any).authzResult = { [WorkflowsManagementApiActions.read]: true };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflows).toHaveBeenCalledWith(
        {
          size: 10,
          page: 2,
          enabled: [true],
          createdBy: ['user-1'],
          tags: ['a'],
          query: 'search',
          managedFilter: 'unmanaged',
        },
        'default-space',
        { includeExecutionHistory: false, includeManagedExecutionHistory: false, request }
      );
      expect(response.ok).toHaveBeenCalledWith({ body: list });
    });

    it('should pass sortField and sortOrder to api.getWorkflows', async () => {
      mockApi.getWorkflows.mockResolvedValue({ workflows: [], total: 0 });
      const request = createRequest({
        query: { sortField: 'enabled', sortOrder: 'asc' },
      });
      (request as any).authzResult = { [WorkflowsManagementApiActions.read]: true };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflows).toHaveBeenCalledWith(
        expect.objectContaining({
          sortField: 'enabled',
          sortOrder: 'asc',
        }),
        'default-space',
        { includeExecutionHistory: false, includeManagedExecutionHistory: false, request }
      );
    });

    it('should include execution history when user has readExecution privilege', async () => {
      const list = { workflows: [], total: 0 };
      mockApi.getWorkflows.mockResolvedValue(list);
      const request = createRequest({ query: {} });
      (request as any).authzResult = {
        [WorkflowsManagementApiActions.read]: true,
        [WorkflowsManagementApiActions.readExecution]: true,
      };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflows).toHaveBeenCalledWith(expect.any(Object), 'default-space', {
        includeExecutionHistory: true,
        includeManagedExecutionHistory: false,
        request,
      });
    });

    it('should normalize selector visibility context to an array for api.getWorkflows', async () => {
      mockApi.getWorkflows.mockResolvedValue({ workflows: [], total: 0 });
      const request = createRequest({
        query: {
          managed: 'all',
          visibilityContext: getManagedWorkflowSelectorVisibilityContext('rule_action'),
        },
      });
      (request as any).authzResult = {
        [WorkflowsManagementApiActions.read]: true,
        [WorkflowsManagementApiActions.readManaged]: true,
      };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflows).toHaveBeenCalledWith(
        expect.objectContaining({
          managedFilter: 'all',
          visibilityContext: [getManagedWorkflowSelectorVisibilityContext('rule_action')],
        }),
        'default-space',
        { includeExecutionHistory: false, includeManagedExecutionHistory: false, request }
      );
    });

    it('should pass multiple visibility contexts to api.getWorkflows', async () => {
      mockApi.getWorkflows.mockResolvedValue({ workflows: [], total: 0 });
      const visibilityContext = [
        getManagedWorkflowSelectorVisibilityContext('rule_action'),
        getManagedWorkflowSolutionVisibilityContext('security'),
      ];
      const request = createRequest({
        query: {
          managed: 'all',
          visibilityContext,
        },
      });
      (request as any).authzResult = {
        [WorkflowsManagementApiActions.read]: true,
        [WorkflowsManagementApiActions.readManaged]: true,
      };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflows).toHaveBeenCalledWith(
        expect.objectContaining({
          managedFilter: 'all',
          visibilityContext,
        }),
        'default-space',
        { includeExecutionHistory: false, includeManagedExecutionHistory: false, request }
      );
    });

    it('should require read via route security (platform authz), not a handler re-check', () => {
      expect(routeSecurity[key]).toEqual(WORKFLOW_READ_WITH_EXECUTION_EXTENDED_SECURITY);
    });

    it('should reject managed workflow filters without managed workflow read privilege', async () => {
      const request = createRequest({ query: { managed: 'all' } });
      (request as any).authzResult = { [WorkflowsManagementApiActions.read]: true };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(handleRouteError).toHaveBeenCalledWith(
        response,
        expect.any(ManagedWorkflowReadForbiddenError)
      );
      expect(mockApi.getWorkflows).not.toHaveBeenCalled();
    });

    it('should delegate errors to handleRouteError', async () => {
      const err = new Error('boom');
      mockApi.getWorkflows.mockRejectedValue(err);
      const request = createRequest({ query: {} });
      (request as any).authzResult = { [WorkflowsManagementApiActions.read]: true };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(handleRouteError).toHaveBeenCalledWith(response, err);
    });
  });

  describe('GET:/api/workflows/workflow/{id}', () => {
    const key = 'GET:/api/workflows/workflow/{id}';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should call api.getWorkflow with id and space id when workflow exists', async () => {
      const workflow = { id: 'wf-1', name: 'W' };
      mockApi.getWorkflow.mockResolvedValue(workflow);
      const request = createRequest({ params: { id: 'wf-1' } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflow).toHaveBeenCalledWith('wf-1', 'default-space', request, {
        includeRunAsStatus: true,
      });
      expect(response.ok).toHaveBeenCalledWith({ body: workflow });
    });

    it('should return 404 when workflow is not found', async () => {
      mockApi.getWorkflow.mockResolvedValue(null);
      const request = createRequest({ params: { id: 'missing' } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(response.notFound).toHaveBeenCalledWith({ body: { message: 'Workflow not found' } });
    });

    it('should reject managed workflow details without managed workflow read privilege', async () => {
      mockApi.getWorkflow.mockResolvedValue({ id: 'managed-wf', managed: true });
      const request = createRequest({ params: { id: 'managed-wf' } });
      (request as any).authzResult = { [WorkflowsManagementApiActions.read]: true };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(handleRouteError).toHaveBeenCalledWith(
        response,
        expect.any(ManagedWorkflowReadForbiddenError)
      );
      expect(response.ok).not.toHaveBeenCalled();
    });

    it('should delegate errors to handleRouteError', async () => {
      const err = new Error('boom');
      mockApi.getWorkflow.mockRejectedValue(err);
      const request = createRequest({ params: { id: 'wf-1' } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(handleRouteError).toHaveBeenCalledWith(response, err);
    });
  });

  describe('POST:/api/workflows/workflow', () => {
    const key = 'POST:/api/workflows/workflow';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should call api.createWorkflow with body, space id, and request', async () => {
      const created = { id: 'new', name: 'N' };
      mockApi.createWorkflow.mockResolvedValue(created);
      const body = { yaml: 'name: N' };
      const request = createRequest({ body });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.createWorkflow).toHaveBeenCalledWith(body, 'default-space', request);
      expect(response.ok).toHaveBeenCalledWith({ body: created });
    });
  });

  describe('PUT:/api/workflows/workflow/{id}', () => {
    const key = 'PUT:/api/workflows/workflow/{id}';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should call api.updateWorkflow with id, body, space id, and request', async () => {
      const updated = { id: 'wf-1', name: 'U' };
      mockApi.updateWorkflow.mockResolvedValue(updated);
      const body = { name: 'U', enabled: true, tags: [], yaml: 'x' };
      const request = createRequest({ params: { id: 'wf-1' }, body });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.updateWorkflow).toHaveBeenCalledWith('wf-1', body, 'default-space', request, {
        allowManagedWorkflowMutation: false,
      });
      expect(response.ok).toHaveBeenCalledWith({ body: updated });
    });
  });

  describe('PUT:/internal/workflows/{id}/access_control', () => {
    const key = 'PUT:/internal/workflows/{id}/access_control';

    it('returns access metadata to an owner with Update but no Read privilege', async () => {
      const result = {
        owner_id: 'owner',
        access_control: { access_mode: 'private', entries: [] },
        lastUpdatedAt: '2026-09-14T00:00:00.000Z',
        lastUpdatedBy: 'owner',
        version: 7,
      };
      mockApi.updateAccessControl.mockResolvedValue(result);
      const request = createRequest({
        params: { id: 'wf-1' },
        body: { access_mode: 'private' },
      });
      Object.defineProperty(request, 'authzResult', {
        value: {
          [WorkflowsManagementApiActions.update]: true,
          [WorkflowsManagementApiActions.read]: false,
        },
      });
      const response = mockResponse();
      await routeHandlers[key].handler(createLicensingContext(), request, response);
      expect(routeSecurity[key]).toEqual(WORKFLOW_UPDATE_SECURITY);
      expect(mockApi.updateAccessControl).toHaveBeenCalledWith(
        'wf-1',
        'default-space',
        request.body,
        request
      );
      expect(response.ok).toHaveBeenCalledWith({ body: result });
      expect(response.ok.mock.calls[0][0]?.body).not.toHaveProperty('yaml');
      expect(response.ok.mock.calls[0][0]?.body).not.toHaveProperty('definition');
      expect(mockAudit.logWorkflowUpdated).toHaveBeenCalledWith(request, { id: 'wf-1' });
    });

    it('audits a failed access update, including failure after persistence', async () => {
      const error = new Error('SML deletion failed after the ACL was saved');
      mockApi.updateAccessControl.mockRejectedValue(error);
      const request = createRequest({
        params: { id: 'wf-1' },
        body: { access_mode: 'private' },
      });
      const response = mockResponse();
      await routeHandlers[key].handler(createLicensingContext(), request, response);
      expect(mockAudit.logWorkflowUpdated).toHaveBeenCalledTimes(1);
      expect(mockAudit.logWorkflowUpdated).toHaveBeenCalledWith(request, { id: 'wf-1', error });
      expect(handleRouteError).toHaveBeenCalledWith(response, error);
      expect(response.ok).not.toHaveBeenCalled();
    });
  });

  describe('GET:/internal/workflows/{id}/access_control/_profiles', () => {
    const key = 'GET:/internal/workflows/{id}/access_control/_profiles';
    const createProfilesRequest = (authzResult: Record<string, boolean> = defaultAuthzResult) => {
      const request = httpServerMock.createKibanaRequest({
        params: { id: 'wf-1' },
        spaceId: asSpaceId('default-space'),
      });
      Object.defineProperty(request, 'authzResult', { value: authzResult });
      return request;
    };

    it('resolves only the owner and entries of a workflow the caller can read', async () => {
      const profiles = [{ uid: 'owner', user: { username: 'jdoe' } }];
      mockBulkGetProfiles.mockResolvedValue(profiles);
      mockApi.getWorkflow.mockResolvedValue({
        id: 'wf-1',
        owner_id: 'owner',
        access_control: { access_mode: 'private', entries: [{ id: 'entry', role: 'viewer' }] },
      });
      const request = createProfilesRequest();
      const response = mockResponse();

      await routeHandlers[key].handler(createLicensingContext(), request, response);

      expect(routeSecurity[key]).toEqual(WORKFLOW_READ_WITH_MANAGED_SECURITY);
      expect(mockApi.getWorkflow).toHaveBeenCalledWith('wf-1', 'default-space', request);
      expect(mockBulkGetProfiles).toHaveBeenCalledWith({
        uids: new Set(['owner', 'entry']),
        dataPath: 'avatar',
      });
      expect(response.ok).toHaveBeenCalledWith({ body: profiles });
    });

    it('does not resolve entries of a public workflow, which are stored without validation', async () => {
      mockBulkGetProfiles.mockResolvedValue([]);
      mockApi.getWorkflow.mockResolvedValue({
        id: 'wf-1',
        owner_id: 'owner',
        access_control: { access_mode: 'public', entries: [{ id: 'any-uid', role: 'viewer' }] },
      });
      const response = mockResponse();

      await routeHandlers[key].handler(createLicensingContext(), createProfilesRequest(), response);

      expect(mockBulkGetProfiles).toHaveBeenCalledWith({
        uids: new Set(['owner']),
        dataPath: 'avatar',
      });
    });

    it('does not look up profiles when the caller is not shown the owner or entries', async () => {
      // `getWorkflow` strips them for callers who cannot manage the workflow.
      mockApi.getWorkflow.mockResolvedValue({ id: 'wf-1' });
      const response = mockResponse();

      await routeHandlers[key].handler(createLicensingContext(), createProfilesRequest(), response);

      expect(mockBulkGetProfiles).not.toHaveBeenCalled();
      expect(response.ok).toHaveBeenCalledWith({ body: [] });
    });

    it('answers not found for a workflow the caller cannot read', async () => {
      mockApi.getWorkflow.mockResolvedValue(null);
      const response = mockResponse();

      await routeHandlers[key].handler(createLicensingContext(), createProfilesRequest(), response);

      expect(mockBulkGetProfiles).not.toHaveBeenCalled();
      expect(response.notFound).toHaveBeenCalled();
    });

    it('is forbidden without the workflow read privilege', async () => {
      const response = mockResponse();

      await routeHandlers[key].handler(
        createLicensingContext(),
        createProfilesRequest({ [WorkflowsManagementApiActions.read]: false }),
        response
      );

      expect(mockApi.getWorkflow).not.toHaveBeenCalled();
      expect(response.forbidden).toHaveBeenCalled();
    });
  });

  describe('PUT:/api/workflows/managed/workflow/{id}', () => {
    const key = 'PUT:/api/workflows/managed/workflow/{id}';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should omit access_control from the managed update body schema', () => {
      const bodySchema = routeHandlers[key].config.validate.request.body;
      expect(bodySchema.shape).not.toHaveProperty('access_control');
      expect(bodySchema.shape).toHaveProperty('version');
      expect(bodySchema.shape).toHaveProperty('if_last_updated_at');
    });

    it('should call api.updateWorkflow with managed mutation enabled', async () => {
      const updated = { id: 'wf-1', name: 'U' };
      mockApi.updateWorkflow.mockResolvedValue(updated);
      const body = { name: 'U', enabled: true, tags: [], yaml: 'x' };
      const request = createRequest({ params: { id: 'wf-1' }, body });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.updateWorkflow).toHaveBeenCalledWith('wf-1', body, 'default-space', request, {
        allowManagedWorkflowMutation: true,
      });
      expect(response.ok).toHaveBeenCalledWith({ body: updated });
    });
  });

  describe('DELETE:/api/workflows/workflow/{id}', () => {
    const key = 'DELETE:/api/workflows/workflow/{id}';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should call api.deleteWorkflows with a single id, space id, and request (soft delete)', async () => {
      mockApi.deleteWorkflows.mockResolvedValue({ total: 1, deleted: 1, failures: [] });
      const request = createRequest({
        params: { id: 'wf-1' },
        query: { force: false, acknowledgeAclLoss: false },
      });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.deleteWorkflows).toHaveBeenCalledWith(['wf-1'], 'default-space', request, {
        force: false,
        acknowledgeAclLoss: false,
      });
      expect(response.ok).toHaveBeenCalledWith();
    });

    it('should call api.deleteWorkflows with force=true (hard delete)', async () => {
      mockApi.deleteWorkflows.mockResolvedValue({ total: 1, deleted: 1, failures: [] });
      const request = createRequest({
        params: { id: 'wf-1' },
        query: { force: true, acknowledgeAclLoss: true },
      });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.deleteWorkflows).toHaveBeenCalledWith(['wf-1'], 'default-space', request, {
        force: true,
        acknowledgeAclLoss: true,
      });
      expect(response.ok).toHaveBeenCalledWith();
    });

    it('should answer a delete that matched no workflow with a not-found error', async () => {
      mockApi.deleteWorkflows.mockResolvedValue({ total: 1, deleted: 0, failures: [] });
      jest.spyOn(mockAudit, 'logWorkflowDeleted');
      const request = createRequest({
        params: { id: 'wf-1' },
        query: { force: false, acknowledgeAclLoss: false },
      });
      const response = mockResponse();

      await routeHandlers[key].handler(createLicensingContext(), request, response);

      const error = new WorkflowNotFoundError('wf-1');
      expect(handleRouteError).toHaveBeenCalledWith(response, error);
      expect(mockAudit.logWorkflowDeleted).toHaveBeenCalledTimes(1);
      expect(mockAudit.logWorkflowDeleted).toHaveBeenCalledWith(request, {
        id: 'wf-1',
        force: false,
        error,
      });
      expect(response.ok).not.toHaveBeenCalled();
    });
  });

  describe('POST:/api/workflows (bulk create)', () => {
    const key = 'POST:/api/workflows';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should call api.bulkCreateWorkflows when authz allows create', async () => {
      const result = { created: [], failed: [] };
      mockApi.bulkCreateWorkflows.mockResolvedValue(result);
      const workflows = [{ yaml: 'name: A' }];
      const request = createRequest({
        method: 'post',
        path: '/api/workflows',
        query: { overwrite: true },
        body: { workflows },
      });
      (request as any).authzResult = {
        [WorkflowsManagementApiActions.create]: true,
        [WorkflowsManagementApiActions.update]: true,
      };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.bulkCreateWorkflows).toHaveBeenCalledWith(
        workflows,
        'default-space',
        request,
        { overwrite: true }
      );
      expect(response.ok).toHaveBeenCalledWith({ body: result });
    });

    it('should delegate errors to handleRouteError', async () => {
      const err = new Error('bulk failed');
      mockApi.bulkCreateWorkflows.mockRejectedValue(err);
      const request = createRequest({
        method: 'post',
        path: '/api/workflows',
        query: { overwrite: false },
        body: { workflows: [{ yaml: 'name: A' }] },
      });
      (request as any).authzResult = { [WorkflowsManagementApiActions.create]: true };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(handleRouteError).toHaveBeenCalledWith(response, err);
    });

    it('dryRun=true returns existingIds without writing', async () => {
      mockApi.findExistingWorkflowIds.mockResolvedValue(['a']);
      const workflows = [
        { id: 'a', yaml: 'name: A' },
        { id: 'b', yaml: 'name: B' },
      ];
      const request = createRequest({
        method: 'post',
        path: '/api/workflows',
        query: { overwrite: false, dryRun: true },
        body: { workflows },
      });
      (request as any).authzResult = {
        [WorkflowsManagementApiActions.create]: true,
        [WorkflowsManagementApiActions.update]: true,
      };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      // Must call findExistingWorkflowIds with only the IDs derived from the body
      expect(mockApi.findExistingWorkflowIds).toHaveBeenCalledWith(['a', 'b']);
      // Must NOT attempt a real write
      expect(mockApi.bulkCreateWorkflows).not.toHaveBeenCalled();
      expect(response.ok).toHaveBeenCalledWith({ body: { existingIds: ['a'] } });
    });

    it('dryRun=true ignores workflows without an id', async () => {
      mockApi.findExistingWorkflowIds.mockResolvedValue([]);
      const workflows = [
        { yaml: 'name: NoId' }, // no id field — server would generate one on real import
        { id: 'has-id', yaml: 'name: HasId' },
      ];
      const request = createRequest({
        method: 'post',
        path: '/api/workflows',
        query: { overwrite: false, dryRun: true },
        body: { workflows },
      });
      (request as any).authzResult = { [WorkflowsManagementApiActions.create]: true };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      // Only the workflow with an explicit id is checked — auto-IDs cannot conflict
      expect(mockApi.findExistingWorkflowIds).toHaveBeenCalledWith(['has-id']);
      expect(response.ok).toHaveBeenCalledWith({ body: { existingIds: [] } });
    });

    it('dryRun=false still performs a real bulkCreate', async () => {
      const result = { created: [{ id: 'a' }], failed: [] };
      mockApi.bulkCreateWorkflows.mockResolvedValue(result);
      const workflows = [{ id: 'a', yaml: 'name: A' }];
      const request = createRequest({
        method: 'post',
        path: '/api/workflows',
        query: { overwrite: false, dryRun: false },
        body: { workflows },
      });
      (request as any).authzResult = { [WorkflowsManagementApiActions.create]: true };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.bulkCreateWorkflows).toHaveBeenCalledTimes(1);
      expect(mockApi.findExistingWorkflowIds).not.toHaveBeenCalled();
      expect(response.ok).toHaveBeenCalledWith({ body: result });
    });
  });

  describe('DELETE:/api/workflows (bulk delete)', () => {
    const key = 'DELETE:/api/workflows';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should call api.deleteWorkflows with ids, space id, and request (soft delete)', async () => {
      const apiResult = {
        total: 2,
        deleted: 2,
        failures: [] as Array<{ id: string; error: string }>,
        successfulIds: ['a', 'b'],
      };
      mockApi.deleteWorkflows.mockResolvedValue(apiResult);
      const request = createRequest({
        body: { ids: ['a', 'b'] },
        query: { force: false, acknowledgeAclLoss: false },
      });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.deleteWorkflows).toHaveBeenCalledWith(['a', 'b'], 'default-space', request, {
        force: false,
        acknowledgeAclLoss: false,
      });
      expect(response.ok).toHaveBeenCalledWith({
        body: { total: 2, deleted: 2, failures: [] },
      });
    });

    it('should call api.deleteWorkflows with force=true (hard delete)', async () => {
      const apiResult = {
        total: 2,
        deleted: 2,
        failures: [] as Array<{ id: string; error: string }>,
        successfulIds: ['a', 'b'],
      };
      mockApi.deleteWorkflows.mockResolvedValue(apiResult);
      const request = createRequest({
        body: { ids: ['a', 'b'] },
        query: { force: true, acknowledgeAclLoss: true },
      });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.deleteWorkflows).toHaveBeenCalledWith(['a', 'b'], 'default-space', request, {
        force: true,
        acknowledgeAclLoss: true,
      });
      expect(response.ok).toHaveBeenCalledWith({
        body: { total: 2, deleted: 2, failures: [] },
      });
    });
  });

  describe('POST:/api/workflows/mget (get by IDs)', () => {
    const key = 'POST:/api/workflows/mget';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should call api.getWorkflowsSourceByIds with ids, space id, and source', async () => {
      const workflows = [{ id: 'a', name: 'Existing' }];
      mockApi.getWorkflowsByIds.mockResolvedValue([{ id: 'a', name: 'Existing', managed: false }]);
      mockApi.getWorkflowsSourceByIds.mockResolvedValue(workflows);
      const request = createRequest({ body: { ids: ['a'] } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflowsByIds).toHaveBeenCalledWith(['a'], 'default-space', request);
      expect(mockApi.getWorkflowsSourceByIds).toHaveBeenCalledWith(
        ['a'],
        'default-space',
        undefined,
        request
      );
      expect(response.ok).toHaveBeenCalledWith({ body: workflows });
    });
  });

  describe('POST:/internal/workflows/quotas', () => {
    const key = 'POST:/internal/workflows/quotas';

    beforeEach(() => {
      jest.spyOn(mockAudit, 'logWorkflowQuotaRead');
    });

    it('requires definition and execution reads and checks both managed privileges per workflow', () => {
      expect(routeSecurity[key]).toEqual({
        authz: {
          requiredPrivileges: [
            WorkflowsManagementApiActions.read,
            WorkflowsManagementApiActions.readExecution,
          ],
          extendedPrivileges: [
            WorkflowsManagementApiActions.readManaged,
            WorkflowsManagementApiActions.readManagedExecution,
          ],
        },
      });
    });

    it('accepts 1 to 100 workflow IDs', () => {
      const ids = Array.from({ length: 100 }, (_, index) => `workflow-${index}`);
      expect(triggerQuotaUsageRequest.validate({ ids })).toEqual({ ids });
      expect(() => triggerQuotaUsageRequest.validate({ ids: [] })).toThrow();
      expect(() => triggerQuotaUsageRequest.validate({ ids: [...ids, 'extra'] })).toThrow();
    });

    it.each([false, true])(
      'reads a workflow with the required privileges (managed: %s)',
      async (managed) => {
        mockApi.getWorkflowsByIds.mockResolvedValue([{ id: 'a', managed }]);
        getTriggerQuotaUsage.mockResolvedValueOnce({ a: [] });
        const request = Object.assign(createRequest({ body: { ids: ['a'] } }), {
          authzResult: {
            ...defaultAuthzResult,
            [WorkflowsManagementApiActions.readManaged]: managed,
            [WorkflowsManagementApiActions.readManagedExecution]: managed,
          },
        });
        const response = mockResponse();

        await routeHandlers[key].handler(createLicensingContext(), request, response);

        expect(response.ok).toHaveBeenCalledWith({ body: { a: [] } });
      }
    );

    it('checks the authorized workflows in one call in the request space', async () => {
      const ids = ['a', 'b', 'missing'];
      const workflows = [
        {
          id: 'a',
          definition: { triggers: [{ type: 'manual', quota: { max: 2, window: '1d' } }] },
        },
        { id: 'b', managed: true, definition: null },
      ];
      const usage = {
        a: [{ key: 'manual', max: 2, window: '1d', used: 1, resetsAt: '2026-12-18T00:00:00Z' }],
        b: [],
      };
      mockApi.getWorkflowsByIds.mockResolvedValue(workflows);
      getTriggerQuotaUsage.mockResolvedValueOnce(usage);
      const request = createRequest({ body: { ids }, spaceId: asSpaceId('other-space') });
      const response = mockResponse();

      await routeHandlers[key].handler(createLicensingContext(), request, response);

      expect(mockApi.getWorkflowsByIds).toHaveBeenCalledWith(ids, 'other-space', request);
      expect(getTriggerQuotaUsage).toHaveBeenCalledTimes(1);
      expect(getTriggerQuotaUsage).toHaveBeenCalledWith(workflows, 'other-space');
      expect(response.ok).toHaveBeenCalledWith({ body: usage });
      expect(mockAudit.logWorkflowQuotaRead).toHaveBeenCalledWith(request, {
        requestedCount: 3,
        returnedCount: 2,
      });
    });

    it.each([
      {
        privilege: WorkflowsManagementApiActions.readManaged,
        error: ManagedWorkflowReadForbiddenError,
      },
      {
        privilege: WorkflowsManagementApiActions.readManagedExecution,
        error: ManagedWorkflowExecutionReadForbiddenError,
      },
    ])('rejects the whole mixed request without $privilege', async ({ privilege, error }) => {
      mockApi.getWorkflowsByIds.mockResolvedValue([{ id: 'a' }, { id: 'b', managed: true }]);
      const request = Object.assign(createRequest({ body: { ids: ['a', 'b'] } }), {
        authzResult: { ...defaultAuthzResult, [privilege]: false },
      });
      const response = mockResponse();

      await routeHandlers[key].handler(createLicensingContext(), request, response);

      expect(handleRouteError).toHaveBeenCalledWith(response, expect.any(error));
      expect(getTriggerQuotaUsage).not.toHaveBeenCalled();
      expect(mockAudit.logWorkflowQuotaRead).toHaveBeenCalledWith(request, {
        requestedCount: 2,
        error: expect.any(error),
      });
    });
  });

  describe('POST:/api/workflows/workflow/{id}/clone', () => {
    const key = 'POST:/api/workflows/workflow/{id}/clone';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should surface managed workflow read via route security', () => {
      expect(routeSecurity[key]).toEqual(WORKFLOW_CLONE_SECURITY);
    });

    it('should load workflow then call api.cloneWorkflow with workflow, space id, and request', async () => {
      const wf = { id: 'wf-1', name: 'Orig', yaml: 'name: Orig' };
      const cloned = { id: 'wf-2', name: 'Orig copy' };
      mockApi.getWorkflow.mockResolvedValue(wf);
      mockApi.cloneWorkflow.mockResolvedValue(cloned);
      const request = createRequest({ params: { id: 'wf-1' } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflow).toHaveBeenCalledWith('wf-1', 'default-space', request);
      expect(mockApi.cloneWorkflow).toHaveBeenCalledWith(wf, 'default-space', request);
      expect(response.ok).toHaveBeenCalledWith({ body: cloned });
    });

    it('should return 404 when source workflow is not found', async () => {
      mockApi.getWorkflow.mockResolvedValue(null);
      const request = createRequest({ params: { id: 'missing' } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(response.notFound).toHaveBeenCalledWith();
      expect(mockApi.cloneWorkflow).not.toHaveBeenCalled();
    });

    it('should reject cloning a managed workflow without managed workflow read privilege', async () => {
      mockApi.getWorkflow.mockResolvedValue({ id: 'managed-wf', managed: true });
      const request = httpServerMock.createKibanaRequest({
        params: { id: 'managed-wf' },
        spaceId: asSpaceId('default-space'),
      });
      (request as any).authzResult = {
        [WorkflowsManagementApiActions.read]: true,
        [WorkflowsManagementApiActions.create]: true,
      };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(handleRouteError).toHaveBeenCalledWith(
        response,
        expect.any(ManagedWorkflowReadForbiddenError)
      );
      expect(mockApi.cloneWorkflow).not.toHaveBeenCalled();
    });

    it('should clone a managed workflow with managed workflow read privilege', async () => {
      const wf = { id: 'managed-wf', managed: true };
      const cloned = { id: 'wf-2', managed: false };
      mockApi.getWorkflow.mockResolvedValue(wf);
      mockApi.cloneWorkflow.mockResolvedValue(cloned);
      const request = httpServerMock.createKibanaRequest({
        params: { id: 'managed-wf' },
        spaceId: asSpaceId('default-space'),
      });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.cloneWorkflow).toHaveBeenCalledWith(wf, 'default-space', request);
      expect(response.ok).toHaveBeenCalledWith({ body: cloned });
    });
  });

  describe('POST:/api/workflows/validate', () => {
    const key = 'POST:/api/workflows/validate';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should call api.validateWorkflow with yaml, space id, and request', async () => {
      const validation = { valid: true };
      mockApi.validateWorkflow.mockResolvedValue(validation);
      const request = createRequest({ body: { yaml: 'name: X' } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.validateWorkflow).toHaveBeenCalledWith('name: X', 'default-space', request);
      expect(response.ok).toHaveBeenCalledWith({ body: validation });
    });

    it('should return customError when validation throws', async () => {
      const err = new Error('validate failed');
      mockApi.validateWorkflow.mockRejectedValue(err);
      const request = createRequest({ body: { yaml: 'bad' } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 500,
        body: { message: `Internal server error: ${err.message}` },
      });
      expect(handleRouteError).not.toHaveBeenCalled();
    });
  });

  describe('POST:/api/workflows/export', () => {
    const key = 'POST:/api/workflows/export';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should call api.getWorkflowsByIds with ids and space id', async () => {
      mockApi.getWorkflowsByIds.mockResolvedValue([
        { id: 'w1', yaml: 'name: A', definition: null },
      ]);
      const request = createRequest({ body: { ids: ['w1'] } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflowsByIds).toHaveBeenCalledWith(['w1'], 'default-space', request);
      expect(response.ok).toHaveBeenCalled();
    });

    it('should return notFound when no workflows match ids', async () => {
      mockApi.getWorkflowsByIds.mockResolvedValue([]);
      const request = createRequest({ body: { ids: ['missing'] } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(response.notFound).toHaveBeenCalledWith({
        body: { message: 'None of the requested workflows were found' },
      });
    });

    it('should export workflows as JSON with entries and manifest', async () => {
      mockApi.getWorkflowsByIds.mockResolvedValue([
        {
          id: 'w-1',
          name: 'Workflow w-1',
          yaml: 'name: Workflow w-1\nsteps: []',
          definition: null,
        },
        {
          id: 'w-2',
          name: 'Workflow w-2',
          yaml: 'name: Workflow w-2\nsteps: []',
          definition: null,
        },
      ]);

      const request = createRequest({ body: { ids: ['w-1', 'w-2'] } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);
      const { body } = (response.ok as jest.Mock).mock.calls[0][0];

      expect(body.entries).toEqual([
        { id: 'w-1', yaml: 'name: Workflow w-1\nsteps: []' },
        { id: 'w-2', yaml: 'name: Workflow w-2\nsteps: []' },
      ]);
      expect(body.manifest.exportedCount).toBe(2);
      expect(body.manifest.version).toBe('1');
      expect(body.manifest.exportedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    it('should return stored yaml verbatim even when definition is present', async () => {
      // Validates the fix for elastic/security-team#18145 and #18049:
      // the stored yaml (with correct enabled + user comments) must be preferred
      // over re-serialising the parsed definition object.
      const storedYaml = '# user comment\nname: Annotated Workflow\nenabled: true\nsteps: []';
      mockApi.getWorkflowsByIds.mockResolvedValue([
        {
          id: 'w-annotated',
          name: 'Annotated Workflow',
          yaml: storedYaml,
          definition: { name: 'Annotated Workflow', enabled: false, version: '1', steps: [] },
        },
      ]);

      const request = createRequest({ body: { ids: ['w-annotated'] } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);
      const { body } = (response.ok as jest.Mock).mock.calls[0][0];

      // Must return the stored yaml, not a re-serialisation of definition
      // (re-serialising definition would yield enabled: false and drop the comment)
      expect(body.entries).toEqual([{ id: 'w-annotated', yaml: storedYaml }]);
    });

    it('should fall back to stringifyWorkflowDefinition when stored yaml is empty', async () => {
      mockApi.getWorkflowsByIds.mockResolvedValue([
        {
          id: 'w-no-yaml',
          name: 'No Yaml Workflow',
          yaml: '',
          definition: { name: 'No Yaml Workflow', enabled: true, version: '1', steps: [] },
        },
      ]);

      const request = createRequest({ body: { ids: ['w-no-yaml'] } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);
      const { body } = (response.ok as jest.Mock).mock.calls[0][0];

      // Fallback must still produce some YAML string (not empty / not crashing)
      expect(body.entries[0].id).toBe('w-no-yaml');
      expect(typeof body.entries[0].yaml).toBe('string');
      expect(body.entries[0].yaml.length).toBeGreaterThan(0);
    });

    it('should log a warning when some workflow IDs are missing', async () => {
      mockApi.getWorkflowsByIds.mockResolvedValue([
        { id: 'w-1', name: 'Found', yaml: 'name: Found', definition: null },
      ]);
      const request = createRequest({ body: { ids: ['w-missing-1'] } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(response.ok).toHaveBeenCalled();
      expect(mockLogger.warn).toHaveBeenCalledWith(
        'Export skipped 1 missing workflow(s): w-missing-1'
      );
    });
  });

  describe('GET:/api/workflows/stats', () => {
    const key = 'GET:/api/workflows/stats';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should call api.getWorkflowStats with space id', async () => {
      const stats = { total: 3 };
      mockApi.getWorkflowStats.mockResolvedValue(stats);
      const request = createRequest();
      (request as any).authzResult = { [WorkflowsManagementApiActions.read]: true };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflowStats).toHaveBeenCalledWith('default-space', {
        includeExecutionStats: false,
        includeManagedExecutionStats: false,
        request,
      });
      expect(response.ok).toHaveBeenCalledWith({ body: stats });
    });

    it('should require read via route security (platform authz), not a handler re-check', () => {
      expect(routeSecurity[key]).toEqual(WORKFLOW_READ_WITH_EXECUTION_EXTENDED_SECURITY);
    });

    it('should include execution stats when user has readExecution privilege', async () => {
      const stats = { total: 3 };
      mockApi.getWorkflowStats.mockResolvedValue(stats);
      const request = createRequest();
      (request as any).authzResult = {
        [WorkflowsManagementApiActions.read]: true,
        [WorkflowsManagementApiActions.readExecution]: true,
      };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflowStats).toHaveBeenCalledWith('default-space', {
        includeExecutionStats: true,
        includeManagedExecutionStats: false,
        request,
      });
    });

    it('should include managed execution stats when user has managed execution read privilege', async () => {
      const stats = { total: 3 };
      mockApi.getWorkflowStats.mockResolvedValue(stats);
      const request = createRequest();
      (request as any).authzResult = {
        [WorkflowsManagementApiActions.read]: true,
        [WorkflowsManagementApiActions.readExecution]: true,
        [WorkflowsManagementApiActions.readManagedExecution]: true,
      };
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflowStats).toHaveBeenCalledWith('default-space', {
        includeExecutionStats: true,
        includeManagedExecutionStats: true,
        request,
      });
    });
  });

  describe('GET:/api/workflows/aggs', () => {
    const key = 'GET:/api/workflows/aggs';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should call api.getWorkflowAggs with fields from query and space id', async () => {
      const aggs = { tags: {} };
      mockApi.getWorkflowAggs.mockResolvedValue(aggs);
      const request = createRequest({ query: { fields: ['tags'] } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflowAggs).toHaveBeenCalledWith(['tags'], 'default-space', {
        managedFilter: 'unmanaged',
        request,
      });
      expect(response.ok).toHaveBeenCalledWith({ body: aggs });
    });

    it('should normalize a single string field to an array', async () => {
      const aggs = { tags: {} };
      mockApi.getWorkflowAggs.mockResolvedValue(aggs);
      const request = createRequest({ query: { fields: 'tags' } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflowAggs).toHaveBeenCalledWith(['tags'], 'default-space', {
        managedFilter: 'unmanaged',
        request,
      });
      expect(response.ok).toHaveBeenCalledWith({ body: aggs });
    });

    it('should pass the managed filter to api.getWorkflowAggs', async () => {
      const aggs = { tags: {} };
      mockApi.getWorkflowAggs.mockResolvedValue(aggs);
      const request = createRequest({
        query: { fields: ['tags'], managed: 'all' },
      });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflowAggs).toHaveBeenCalledWith(['tags'], 'default-space', {
        managedFilter: 'all',
        request,
      });
      expect(response.ok).toHaveBeenCalledWith({ body: aggs });
    });
  });

  describe('GET:/api/workflows/connectors', () => {
    const key = 'GET:/api/workflows/connectors';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should call api.getAvailableConnectors with space id and request', async () => {
      mockApi.getAvailableConnectors.mockResolvedValue({
        connectorTypes: { slack: {} },
        totalConnectors: 1,
      });
      const request = createRequest();
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getAvailableConnectors).toHaveBeenCalledWith('default-space', request);
      expect(response.ok).toHaveBeenCalledWith({
        body: { connectorTypes: { slack: {} }, totalConnectors: 1 },
      });
    });

    it('should log and delegate errors to handleRouteError', async () => {
      const err = new Error('connector failure');
      mockApi.getAvailableConnectors.mockRejectedValue(err);
      const request = createRequest();
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockLogger.error).toHaveBeenCalled();
      expect(handleRouteError).toHaveBeenCalledWith(response, err);
    });
  });

  describe('GET:/api/workflows/schema', () => {
    const key = 'GET:/api/workflows/schema';

    it('should register route handler', () => {
      expect(routeHandlers[key]).toBeDefined();
    });

    it('should call api.getWorkflowJsonSchema with loose flag, space id, and request', async () => {
      const schemaBody = { type: 'object' };
      mockApi.getWorkflowJsonSchema.mockResolvedValue(schemaBody);
      const request = createRequest({ query: { loose: true } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(mockApi.getWorkflowJsonSchema).toHaveBeenCalledWith(
        { loose: true },
        'default-space',
        request
      );
      expect(response.ok).toHaveBeenCalledWith({ body: schemaBody });
    });

    it('should return customError when schema generation returns null', async () => {
      mockApi.getWorkflowJsonSchema.mockResolvedValue(null);
      const request = createRequest({ query: { loose: false } });
      const response = mockResponse();
      const context = createLicensingContext() as any;

      await routeHandlers[key].handler(context, request, response);

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 500,
        body: { message: 'Error generating JSON schema' },
      });
    });
  });
});
