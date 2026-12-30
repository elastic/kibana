/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import type { Type } from '@kbn/config-schema';
import type { IRouter } from '@kbn/core/server';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { WorkflowsManagementApiActions } from '@kbn/workflows';
import {
  WorkflowExecutionNotFoundError,
  WorkflowNotFoundError,
} from '@kbn/workflows/common/errors';
import { registerExecutionRoutes } from '.';
import { executionStepsQuerySchema } from './get_execution_steps';
import type { WorkflowsManagementConfig } from '../../../config';
import { ExternalResumeError } from '../../external_resume/external_resume_error';
import { ManagedWorkflowExecutionReadForbiddenError } from '../../managed_workflow_execution_read_error';
import { WorkflowRequiresDelegatedIdentityError } from '../../workflow_requires_delegated_identity_error';
import type { RouteDependencies } from '../types';
import { MAX_WORKFLOW_ENTITY_ID_LENGTH } from '../utils/route_constants';
import { executionIdParamSchema } from '../utils/schemas';
import { createWorkflowManagementAuditLogMock } from '../utils/workflow_audit_logging.mock';

type QuerySchema = Type<{ collapse?: string }>;

describe('Execution Routes', () => {
  let routeHandlers: Record<
    string,
    { handler: (...args: any[]) => Promise<any>; querySchema?: QuerySchema }
  >;
  let mockApi: Record<string, jest.Mock>;
  let mockRouter: IRouter;
  let mockLogger: ReturnType<typeof loggingSystemMock.createLogger>;
  let mockBulkGetProfiles: jest.Mock;

  const mockContext = {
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
  };

  const mockResponse = {
    ok: jest.fn((params?: any) => ({ type: 'ok', ...params })),
    notFound: jest.fn((params?: any) => ({ type: 'notFound', ...params })),
    badRequest: jest.fn((params?: any) => ({ type: 'badRequest', ...params })),
    custom: jest.fn(({ statusCode, body, headers, bypassErrorFormat }: any) => ({
      status: statusCode,
      body,
      options: { headers, bypassErrorFormat },
    })),
    customError: jest.fn((params?: any) => ({ type: 'customError', ...params })),
    forbidden: jest.fn((params?: any) => ({ type: 'forbidden', ...params })),
    conflict: jest.fn((params?: any) => ({ type: 'conflict', ...params })),
    redirected: jest.fn((params?: any) => ({ type: 'redirected', ...params })),
    renderAnonymousCoreApp: jest.fn((params?: any) => ({ type: 'anonymousCoreApp', ...params })),
  };
  const defaultAuthzResult = {
    [WorkflowsManagementApiActions.readExecution]: true,
    [WorkflowsManagementApiActions.readManagedExecution]: true,
  };

  const mockWorkflow = {
    id: 'wf-1',
    name: 'Test',
    enabled: true,
    definition: { steps: [] },
    yaml: 'steps: []',
    valid: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    routeHandlers = {};
    mockLogger = loggingSystemMock.createLogger();
    mockBulkGetProfiles = jest.fn().mockResolvedValue([]);
    mockApi = {
      getWorkflow: jest.fn(),
      runWorkflowWithAlertPreprocessing: jest.fn(),
      testWorkflow: jest.fn(),
      testStep: jest.fn(),
      getWorkflowExecutions: jest.fn(),
      searchExecutionsView: jest.fn(),
      searchStepExecutions: jest.fn(),
      getWorkflowExecution: jest.fn(),
      getWorkflowExecutionLogs: jest.fn(),
      cancelWorkflowExecution: jest.fn(),
      cancelAllActiveWorkflowExecutions: jest.fn(),
      getStepExecution: jest.fn(),
      getExecutionStepExecutions: jest.fn(),
      resumeWorkflowExecution: jest.fn(),
      resumeWorkflowExecutionExternally: jest.fn(),
      resumeWorkflowExecutionExternallyViaGet: jest.fn(),
      resumeWorkflowExecutionExternallyWithInput: jest.fn(),
      getExternalResumeFormDefinition: jest.fn(),
      submitExternalResumeForm: jest.fn(),
      getChildWorkflowExecutions: jest.fn(),
    };
    mockApi.getWorkflowExecution.mockResolvedValue({ id: 'ex-1', managed: false });

    const createVersionedRoute = (method: string, path: string) => ({
      addVersion: jest
        .fn()
        .mockImplementation(
          (
            { validate }: { validate?: { request?: { query?: QuerySchema } } },
            handler: (...args: any[]) => Promise<any>
          ) => {
            routeHandlers[`${method}:${path}`] = {
              querySchema: validate?.request?.query,
              handler: async (context, request, response) => {
                request.authzResult ??= defaultAuthzResult;
                request.spaceId ??= 'default';
                return handler(context, request, response);
              },
            };
            return { addVersion: jest.fn() };
          }
        ),
    });

    // An unversioned route or an http resource: the handler gets the request as it is.
    const registerRoute =
      (method: string) => (config: { path: string }, routeHandler: (...args: any[]) => any) => {
        routeHandlers[`${method}:${config.path}`] = {
          querySchema: undefined,
          handler: async (context, request, response) => {
            request.spaceId ??= 'default';
            return routeHandler(context, request, response);
          },
        };
      };

    const router = {
      get: jest.fn().mockImplementation(registerRoute('GET')),
      post: jest.fn().mockImplementation(registerRoute('POST')),
      versioned: {
        get: jest
          .fn()
          .mockImplementation((config: { path: string }) =>
            createVersionedRoute('GET', config.path)
          ),
        post: jest
          .fn()
          .mockImplementation((config: { path: string }) =>
            createVersionedRoute('POST', config.path)
          ),
        put: jest
          .fn()
          .mockImplementation((config: { path: string }) =>
            createVersionedRoute('PUT', config.path)
          ),
        delete: jest
          .fn()
          .mockImplementation((config: { path: string }) =>
            createVersionedRoute('DELETE', config.path)
          ),
      },
    } as unknown as jest.Mocked<IRouter>;
    mockRouter = router;

    registerExecutionRoutes({
      router,
      httpResources: { register: jest.fn().mockImplementation(registerRoute('RESOURCE')) },
      api: mockApi as any,
      workflowsService: {
        getCoreStart: jest
          .fn()
          .mockResolvedValue({ userProfile: { bulkGet: mockBulkGetProfiles } }),
      },
      logger: mockLogger,
      audit: createWorkflowManagementAuditLogMock(),
      config: { hitlExternalResume: { enabled: true } } as WorkflowsManagementConfig,
    } as unknown as RouteDependencies);
  });

  const handler = (method: string, path: string) => routeHandlers[`${method}:${path}`]?.handler;

  it.each([
    '/api/workflows/workflow/executions',
    '/api/workflows/workflow/{workflowId}/executions',
  ])('rejects workflowId as a collapse field on GET %s', (path) => {
    const { querySchema } = routeHandlers[`GET:${path}`];
    expect(() => querySchema?.validate({ collapse: 'workflowId' })).toThrow();
  });

  describe('POST /api/workflows/workflow/{id}/run (run_workflow)', () => {
    const path = '/api/workflows/workflow/{id}/run';

    it('should register the route handler', () => {
      expect(handler('POST', path)).toBeDefined();
    });

    it('should call api methods with correct arguments when workflow is valid', async () => {
      mockApi.getWorkflow.mockResolvedValue(mockWorkflow);
      mockApi.runWorkflowWithAlertPreprocessing.mockResolvedValue({
        workflowExecutionId: 'exec-1',
        inputs: { k: 'v' },
      });
      const h = handler('POST', path)!;
      const request = {
        params: { id: 'wf-1' },
        body: { inputs: { k: 'v' }, metadata: { src: 'ui' } },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.getWorkflow).toHaveBeenCalledWith('wf-1', 'default', request);
      expect(mockApi.runWorkflowWithAlertPreprocessing).toHaveBeenCalledWith({
        workflow: {
          id: 'wf-1',
          name: 'Test',
          enabled: true,
          definition: mockWorkflow.definition,
          yaml: mockWorkflow.yaml,
        },
        spaceId: 'default',
        inputs: { k: 'v' },
        request,
        preprocessingContext: mockContext,
        metadata: { src: 'ui' },
      });
      expect(result).toEqual({ type: 'ok', body: { workflowExecutionId: 'exec-1' } });
    });

    it('should return not found when workflow does not exist', async () => {
      mockApi.getWorkflow.mockResolvedValue(undefined);
      const h = handler('POST', path)!;
      const request = { params: { id: 'missing' }, body: { inputs: {} } };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockResponse.notFound).toHaveBeenCalled();
      expect(result).toMatchObject({ type: 'notFound' });
      expect(mockApi.runWorkflowWithAlertPreprocessing).not.toHaveBeenCalled();
    });

    it('should return bad request when workflow is not valid', async () => {
      mockApi.getWorkflow.mockResolvedValue({ ...mockWorkflow, valid: false });
      const h = handler('POST', path)!;
      const request = { params: { id: 'wf-1' }, body: { inputs: {} } };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockResponse.badRequest).toHaveBeenCalledWith({
        body: { message: 'Workflow is not valid.' },
      });
    });

    it('should return custom error when workflow definition is missing', async () => {
      mockApi.getWorkflow.mockResolvedValue({ ...mockWorkflow, definition: undefined });
      const h = handler('POST', path)!;
      const request = { params: { id: 'wf-1' }, body: { inputs: {} } };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockResponse.customError).toHaveBeenCalledWith({
        statusCode: 500,
        body: { message: 'Workflow definition is missing.' },
      });
    });

    it('should return bad request when workflow is disabled', async () => {
      mockApi.getWorkflow.mockResolvedValue({ ...mockWorkflow, enabled: false });
      const h = handler('POST', path)!;
      const request = { params: { id: 'wf-1' }, body: { inputs: {} } };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockResponse.badRequest).toHaveBeenCalledWith({
        body: { message: 'Workflow is disabled. Enable it to run it.' },
      });
    });

    it('should return 403 when the workflow delegates its execution identity', async () => {
      mockApi.getWorkflow.mockResolvedValue(mockWorkflow);
      mockApi.runWorkflowWithAlertPreprocessing.mockRejectedValue(
        new WorkflowRequiresDelegatedIdentityError(
          "Workflow 'wf-1' delegates its execution identity to a parent workflow and cannot be run standalone."
        )
      );
      const h = handler('POST', path)!;
      const request = { params: { id: 'wf-1' }, body: { inputs: {} } };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockResponse.forbidden).toHaveBeenCalledWith({
        body: {
          message:
            "Workflow 'wf-1' delegates its execution identity to a parent workflow and cannot be run standalone.",
        },
      });
      expect(mockResponse.customError).not.toHaveBeenCalled();
    });

    it('should return custom error when api.runWorkflowWithAlertPreprocessing throws', async () => {
      mockApi.getWorkflow.mockResolvedValue(mockWorkflow);
      mockApi.runWorkflowWithAlertPreprocessing.mockRejectedValue(new Error('engine failed'));
      const h = handler('POST', path)!;
      const request = { params: { id: 'wf-1' }, body: { inputs: {} } };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockLogger.error).toHaveBeenCalledWith(
        'Workflows API request failed',
        expect.objectContaining({
          route: 'POST /api/workflows/workflow/{id}/run',
          workflowId: 'wf-1',
          spaceId: 'default',
          errorMessage: 'engine failed',
        })
      );
      expect(mockResponse.customError).toHaveBeenCalled();
      expect(result).toMatchObject({ type: 'customError', body: expect.objectContaining({}) });
    });
  });

  describe('POST /api/workflows/test (test_workflow)', () => {
    const path = '/api/workflows/test';

    it('should register the route handler', () => {
      expect(handler('POST', path)).toBeDefined();
    });

    it('should call api.testWorkflow with workflow id, inputs, space, and request', async () => {
      mockApi.testWorkflow.mockResolvedValue('test-exec-1');
      const h = handler('POST', path)!;
      const request = {
        body: {
          workflowId: 'wf-1',
          inputs: { a: 1 },
        },
      };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.testWorkflow).toHaveBeenCalledWith({
        workflowId: 'wf-1',
        workflowYaml: undefined,
        inputs: { a: 1 },
        spaceId: 'default',
        request,
      });
    });

    it('should return bad request when neither workflowId nor workflowYaml is provided', async () => {
      const h = handler('POST', path)!;
      const request = { body: { inputs: {} } };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.testWorkflow).not.toHaveBeenCalled();
      expect(mockResponse.badRequest).toHaveBeenCalledWith({
        body: {
          message: "Either 'workflowId' or 'workflowYaml' or both must be provided",
        },
      });
    });
  });

  describe('POST /api/workflows/step/test (test_step)', () => {
    const path = '/api/workflows/step/test';

    it('should register the route handler', () => {
      expect(handler('POST', path)).toBeDefined();
    });

    it('should call api.testStep with yaml, ids, executionContext, contextOverride, space, and request', async () => {
      mockApi.testStep.mockResolvedValue('step-exec-1');
      const h = handler('POST', path)!;
      const request = {
        body: {
          stepId: 'step-1',
          workflowId: 'wf-1',
          workflowYaml: 'steps: []',
          executionContext: { inputs: { foo: 'bar' }, event: { type: 'test' } },
          contextOverride: { x: 1 },
        },
      };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.testStep).toHaveBeenCalledWith(
        'steps: []',
        'step-1',
        'wf-1',
        { inputs: { foo: 'bar' }, event: { type: 'test' } },
        { x: 1 },
        'default',
        request
      );
    });
  });

  describe('GET /api/workflows/workflow/executions (search_executions)', () => {
    const path = '/api/workflows/workflow/executions';

    it('should register the route handler', () => {
      expect(handler('GET', path)).toBeDefined();
    });

    it('should call api.searchExecutionsView with converted kql and structured sort', async () => {
      mockApi.searchExecutionsView.mockResolvedValue({
        results: [],
        page: 1,
        size: 25,
        total: 0,
      });
      const h = handler('GET', path)!;
      const request = {
        query: {
          kql: 'status: completed',
          ranAsProfileUid: 'u_alice',
          runAsMode: 'owner',
          sortField: 'startedAt',
          sortOrder: 'desc',
          page: 2,
          size: 25,
          trackTotalHits: true,
        },
      };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.searchExecutionsView).toHaveBeenCalledWith(
        expect.objectContaining({
          query: expect.objectContaining({ bool: expect.any(Object) }),
          ranAsProfileUid: 'u_alice',
          runAsMode: 'owner',
          sortField: 'startedAt',
          sortOrder: 'desc',
          page: 2,
          size: 25,
          trackTotalHits: true,
        }),
        'default'
      );
      expect(mockResponse.ok).toHaveBeenCalledWith({
        body: { results: [], page: 1, size: 25, total: 0 },
      });
    });

    it('returns stored executedByName without calling userProfile.bulkGet', async () => {
      const responseBody = {
        results: [{ id: 'ex-1', executedBy: 'u_1', executedByName: 'Jane Doe' }],
        page: 1,
        size: 25,
        total: 1,
      };
      mockApi.searchExecutionsView.mockResolvedValue(responseBody);
      const h = handler('GET', path)!;

      const result = await h(mockContext, { query: {} } as any, mockResponse as any);

      expect(mockBulkGetProfiles).not.toHaveBeenCalled();
      expect(result).toEqual({ type: 'ok', body: responseBody });
    });

    it('resolves executedByProfile only for legacy rows missing executedByName', async () => {
      const legacyProfile = {
        uid: 'u_legacy',
        enabled: true,
        user: { username: 'legacy-user', full_name: 'Legacy User' },
        data: {},
      };
      mockBulkGetProfiles.mockResolvedValueOnce([legacyProfile]);
      mockApi.searchExecutionsView.mockResolvedValue({
        results: [
          { id: 'ex-new', executedBy: 'u_new', executedByName: 'New User' },
          { id: 'ex-legacy', executedBy: 'u_legacy' },
        ],
        page: 1,
        size: 25,
        total: 2,
      });
      const h = handler('GET', path)!;

      const result = await h(mockContext, { query: {} } as any, mockResponse as any);

      expect(mockBulkGetProfiles).toHaveBeenCalledWith({
        uids: new Set(['u_legacy']),
        dataPath: 'avatar',
      });
      expect(result).toEqual({
        type: 'ok',
        body: {
          results: [
            { id: 'ex-new', executedBy: 'u_new', executedByName: 'New User' },
            { id: 'ex-legacy', executedBy: 'u_legacy', executedByProfile: legacyProfile },
          ],
          page: 1,
          size: 25,
          total: 2,
        },
      });
    });

    it('should call api.searchExecutionsView without query when kql is omitted', async () => {
      mockApi.searchExecutionsView.mockResolvedValue({
        results: [],
        page: 1,
        size: 25,
        total: 0,
      });
      const h = handler('GET', path)!;
      await h(mockContext, { query: { page: 1, size: 25 } } as any, mockResponse as any);

      expect(mockApi.searchExecutionsView).toHaveBeenCalledWith(
        expect.objectContaining({ query: undefined, sortField: undefined, sortOrder: undefined }),
        'default'
      );
    });

    it('should return bad request for invalid KQL syntax', async () => {
      const h = handler('GET', path)!;
      const request = {
        query: {
          kql: 'status:',
        },
      };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockResponse.badRequest).toHaveBeenCalledWith({
        body: { message: expect.stringContaining('Invalid KQL') },
      });
      expect(mockApi.searchExecutionsView).not.toHaveBeenCalled();
    });

    it('should return bad request when searchExecutionsView throws a query validation error', async () => {
      mockApi.searchExecutionsView.mockRejectedValue(
        Object.assign(new Error('failed to create query: For input string: "2s"'), {
          statusCode: 400,
        })
      );
      const h = handler('GET', path)!;
      await h(mockContext, { query: {} } as any, mockResponse as any);

      expect(mockResponse.badRequest).toHaveBeenCalledWith({
        body: { message: 'failed to create query: For input string: "2s"' },
      });
    });

    it('should return the sanitized bad request when ES rejects the result window', async () => {
      mockApi.searchExecutionsView.mockRejectedValue(
        new errors.ResponseError({
          statusCode: 400,
          body: {
            error: {
              type: 'search_phase_execution_exception',
              root_cause: [
                {
                  type: 'illegal_argument_exception',
                  reason:
                    'Result window is too large, from + size must be less than or equal to: [50] but was [100].',
                },
              ],
            },
          },
          headers: {},
          warnings: [],
          meta: {} as any,
        })
      );
      const h = handler('GET', path)!;
      await h(mockContext, { query: { page: 2, size: 50 } } as any, mockResponse as any);

      expect(mockResponse.badRequest).toHaveBeenCalledWith({
        body: {
          message: 'Pagination exceeds the maximum result window. Use a smaller page or size.',
        },
      });
    });
  });

  describe('GET /api/workflows/workflow/{workflowId}/executions (get_workflow_executions)', () => {
    const path = '/api/workflows/workflow/{workflowId}/executions';

    it('accepts an empty first-page cursor for collapsed executions', () => {
      const { querySchema } = routeHandlers[`GET:${path}`];
      expect(querySchema?.validate({ collapse: 'status', searchAfter: '[]' })).toMatchObject({
        collapse: 'status',
        searchAfter: '[]',
      });
    });

    it('should register the route handler', () => {
      expect(handler('GET', path)).toBeDefined();
    });

    it('should attach the executor profile resolved server-side to each result', async () => {
      const profile = { uid: 'u_1', enabled: true, user: { username: 'jdoe' }, data: {} };
      mockBulkGetProfiles.mockResolvedValue([profile]);
      mockApi.getWorkflowExecutions.mockResolvedValue({
        results: [
          { id: 'ex-1', executedBy: 'u_1' },
          { id: 'ex-2', executedBy: 'jdoe' },
          { id: 'ex-3' },
        ],
        page: 1,
        size: 100,
        total: 3,
      });
      const h = handler('GET', path)!;

      const result = await h(
        mockContext,
        { params: { workflowId: 'wf-1' }, query: {} } as any,
        mockResponse as any
      );

      expect(mockBulkGetProfiles).toHaveBeenCalledWith({
        uids: new Set(['u_1', 'jdoe']),
        dataPath: 'avatar',
      });
      expect(result.body).toEqual({
        results: [
          { id: 'ex-1', executedBy: 'u_1', executedByProfile: profile },
          { id: 'ex-2', executedBy: 'jdoe' },
          { id: 'ex-3' },
        ],
        page: 1,
        size: 100,
        total: 3,
      });
    });

    it('should still return the executions when the profile lookup fails', async () => {
      mockBulkGetProfiles.mockRejectedValue(new Error('profiles unavailable'));
      const page = { results: [{ id: 'ex-1', executedBy: 'u_1' }], page: 1, size: 100, total: 1 };
      mockApi.getWorkflowExecutions.mockResolvedValue(page);
      const h = handler('GET', path)!;

      const result = await h(
        mockContext,
        { params: { workflowId: 'wf-1' }, query: {} } as any,
        mockResponse as any
      );

      expect(result).toEqual({ type: 'ok', body: page });
    });

    it('should call api.getWorkflowExecutions with search params and space id', async () => {
      mockApi.getWorkflowExecutions.mockResolvedValue({
        results: [],
        page: 1,
        size: 100,
        total: 0,
      });
      const h = handler('GET', path)!;
      const request = {
        params: { workflowId: 'wf-1' },
        query: {
          statuses: 'running',
          ranAsServiceAccountId: 'kibana/reader',
          runAsMode: 'service_account',
          page: 2,
          size: 5,
          omitStepRuns: true,
          startedAfter: 'now-1w',
          startedBefore: 'now',
          finishedAfter: '2026-05-01T00:00:00.000Z',
          finishedBefore: '2026-05-14T00:00:00.000Z',
          collapse: 'concurrencyGroupKey',
          sortField: 'finishedAt',
          sortOrder: 'desc',
          concurrencyGroupKey: 'streams-ki-onboarding-my-stream',
          runName: 'production',
        },
      };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.getWorkflowExecutions).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowId: 'wf-1',
          statuses: ['running'],
          executionTypes: undefined,
          executedBy: undefined,
          ranAsServiceAccountId: 'kibana/reader',
          runAsMode: 'service_account',
          runName: 'production',
          concurrencyGroupKey: 'streams-ki-onboarding-my-stream',
          page: 2,
          size: 5,
          omitStepRuns: true,
          startedAfter: 'now-1w',
          startedBefore: 'now',
          finishedAfter: '2026-05-01T00:00:00.000Z',
          finishedBefore: '2026-05-14T00:00:00.000Z',
          collapse: 'concurrencyGroupKey',
          sortField: 'finishedAt',
          sortOrder: 'desc',
        }),
        'default'
      );
    });
  });

  describe('GET /api/workflows/workflow/{workflowId}/executions/steps (get_workflow_step_executions)', () => {
    const path = '/api/workflows/workflow/{workflowId}/executions/steps';

    it('should register the route handler', () => {
      expect(handler('GET', path)).toBeDefined();
    });

    it('should call api.searchStepExecutions with params and space id', async () => {
      mockApi.searchStepExecutions.mockResolvedValue({ stepExecutions: [] });
      const h = handler('GET', path)!;
      const request = {
        params: { workflowId: 'wf-1' },
        query: {
          stepId: 's1',
          includeInput: true,
          includeOutput: false,
          page: 1,
          size: 10,
        },
      };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.searchStepExecutions).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowId: 'wf-1',
          stepId: 's1',
          includeInput: true,
          includeOutput: false,
          page: 1,
          size: 10,
        }),
        'default'
      );
    });

    it('should forward startedAfter and startedBefore query params to api.searchStepExecutions', async () => {
      mockApi.searchStepExecutions.mockResolvedValue({ stepExecutions: [] });
      const h = handler('GET', path)!;
      const request = {
        params: { workflowId: 'wf-1' },
        query: {
          stepId: 's1',
          startedAfter: 'now-1w',
          startedBefore: 'now',
        },
      };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.searchStepExecutions).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowId: 'wf-1',
          stepId: 's1',
          startedAfter: 'now-1w',
          startedBefore: 'now',
        }),
        'default'
      );
    });
  });

  describe('GET /api/workflows/executions/{executionId} (get_execution)', () => {
    const path = '/api/workflows/executions/{executionId}';

    it('should register the route handler', () => {
      expect(handler('GET', path)).toBeDefined();
    });

    it('should attach the executor profile resolved server-side', async () => {
      const profile = { uid: 'u_1', enabled: true, user: { username: 'jdoe' }, data: {} };
      mockBulkGetProfiles.mockResolvedValue([profile]);
      mockApi.getWorkflowExecution.mockResolvedValue({ id: 'ex-1', executedBy: 'u_1' });
      const h = handler('GET', path)!;

      const result = await h(
        mockContext,
        { params: { executionId: 'ex-1' }, query: {} } as any,
        mockResponse as any
      );

      expect(result.body).toEqual({ id: 'ex-1', executedBy: 'u_1', executedByProfile: profile });
    });

    it('should call api.getWorkflowExecution with execution id, space, and include flags', async () => {
      const execution = { id: 'ex-1' };
      mockApi.getWorkflowExecution.mockResolvedValue(execution);
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'ex-1' },
        query: { includeInput: true, includeOutput: false },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.getWorkflowExecution).toHaveBeenCalledWith('ex-1', 'default', {
        includeInput: true,
        includeOutput: false,
        request,
      });
      expect(result).toEqual({ type: 'ok', body: execution });
    });

    it('should forward omitStepExecutions when requested', async () => {
      const execution = { id: 'ex-1', stepExecutions: [] };
      mockApi.getWorkflowExecution.mockResolvedValue(execution);
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'ex-1' },
        query: { includeInput: false, includeOutput: false, omitStepExecutions: true },
      };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.getWorkflowExecution).toHaveBeenCalledWith('ex-1', 'default', {
        includeInput: false,
        includeOutput: false,
        omitStepExecutions: true,
        request,
      });
    });

    it('should return workflow document version in the response body when present', async () => {
      const execution = { id: 'ex-1', version: 5, managed: false };
      mockApi.getWorkflowExecution.mockResolvedValue(execution);
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'ex-1' },
        query: { includeInput: false, includeOutput: false },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(result).toEqual({ type: 'ok', body: execution });
      expect(result.body.version).toBe(5);
    });

    it('should return not found when execution does not exist', async () => {
      mockApi.getWorkflowExecution.mockResolvedValue(undefined);
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'missing' },
        query: { includeInput: false, includeOutput: false },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockResponse.notFound).toHaveBeenCalled();
      expect(result).toMatchObject({ type: 'notFound' });
    });

    it('should return 413 when Elasticsearch aborts because the response is too large', async () => {
      mockApi.getWorkflowExecution.mockRejectedValue(
        new errors.RequestAbortedError(
          'The content length (9000) is bigger than the maximum allowed buffer (42)'
        )
      );
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'ex-1' },
        query: { includeInput: false, includeOutput: false },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockResponse.customError).toHaveBeenCalledWith({
        statusCode: 413,
        body: {
          message: expect.stringContaining('too large to load'),
        },
      });
      expect(result).toMatchObject({ type: 'customError', statusCode: 413 });
    });

    it('should reject managed executions without managed execution read privilege', async () => {
      mockApi.getWorkflowExecution.mockResolvedValue({ id: 'ex-1', managed: true });
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'ex-1' },
        query: { includeInput: false, includeOutput: false },
        authzResult: {
          [WorkflowsManagementApiActions.readExecution]: true,
        },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockResponse.forbidden).toHaveBeenCalledWith({
        body: {
          message: new ManagedWorkflowExecutionReadForbiddenError().message,
        },
      });
      expect(result).toMatchObject({ type: 'forbidden' });
    });
  });

  describe('POST /api/workflows/executions/{executionId}/cancel (cancel_execution)', () => {
    const path = '/api/workflows/executions/{executionId}/cancel';

    it('should register the route handler', () => {
      expect(handler('POST', path)).toBeDefined();
    });

    it('should call api.cancelWorkflowExecution with execution id and space id', async () => {
      mockApi.cancelWorkflowExecution.mockResolvedValue(undefined);
      const h = handler('POST', path)!;
      const request = { params: { executionId: 'ex-1' } };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.cancelWorkflowExecution).toHaveBeenCalledWith('ex-1', 'default', request, {
        channel: 'kibana_execution_view',
      });
      expect(mockResponse.ok).toHaveBeenCalled();
    });

    it('should return not found when cancelWorkflowExecution throws WorkflowExecutionNotFoundError', async () => {
      mockApi.cancelWorkflowExecution.mockRejectedValue(new WorkflowExecutionNotFoundError('ex-1'));
      const h = handler('POST', path)!;
      const request = { params: { executionId: 'ex-1' } };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockResponse.notFound).toHaveBeenCalled();
      expect(result).toMatchObject({ type: 'notFound' });
    });
  });

  describe('POST /api/workflows/workflow/{workflowId}/executions/cancel (cancel_workflow_executions)', () => {
    const path = '/api/workflows/workflow/{workflowId}/executions/cancel';

    it('should register the route handler', () => {
      expect(handler('POST', path)).toBeDefined();
    });

    it('should call api.cancelAllActiveWorkflowExecutions with workflow id, space id, and request', async () => {
      mockApi.cancelAllActiveWorkflowExecutions.mockResolvedValue(undefined);
      const h = handler('POST', path)!;
      const request = { params: { workflowId: 'wf-1' } };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.cancelAllActiveWorkflowExecutions).toHaveBeenCalledWith(
        'wf-1',
        'default',
        expect.anything(),
        { channel: 'kibana_execution_view' }
      );
      expect(mockResponse.ok).toHaveBeenCalled();
    });

    it('should return not found when cancelAllActiveWorkflowExecutions throws WorkflowNotFoundError', async () => {
      mockApi.cancelAllActiveWorkflowExecutions.mockRejectedValue(
        new WorkflowNotFoundError('wf-missing')
      );
      const h = handler('POST', path)!;
      const request = { params: { workflowId: 'wf-missing' } };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockResponse.notFound).toHaveBeenCalled();
      expect(result).toMatchObject({ type: 'notFound' });
    });

    it('should return custom error when cancelAllActiveWorkflowExecutions throws a generic error', async () => {
      mockApi.cancelAllActiveWorkflowExecutions.mockRejectedValue(new Error('engine failed'));
      const h = handler('POST', path)!;
      const request = { params: { workflowId: 'wf-1' } };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockResponse.customError).toHaveBeenCalled();
      expect(result).toMatchObject({ type: 'customError', body: expect.objectContaining({}) });
    });
  });

  describe('GET /api/workflows/executions/{executionId}/step/{stepExecutionId} (get_step_execution)', () => {
    const path = '/api/workflows/executions/{executionId}/step/{stepExecutionId}';

    it('should register the route handler', () => {
      expect(handler('GET', path)).toBeDefined();
    });

    it('should call api.getStepExecution with execution and step ids and space id', async () => {
      const step = { id: 'se-1' };
      mockApi.getStepExecution.mockResolvedValue(step);
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'ex-1', stepExecutionId: 'se-1' },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.getStepExecution).toHaveBeenCalledWith(
        { executionId: 'ex-1', id: 'se-1' },
        'default',
        request
      );
      expect(result).toEqual({ type: 'ok', body: step });
    });

    it('should return not found when step execution does not exist', async () => {
      mockApi.getStepExecution.mockResolvedValue(undefined);
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'ex-1', stepExecutionId: 'missing' },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockResponse.notFound).toHaveBeenCalled();
      expect(result).toMatchObject({ type: 'notFound' });
    });
  });

  describe('POST /api/workflows/executions/{executionId}/resume (resume_execution)', () => {
    const path = '/api/workflows/executions/{executionId}/resume';

    it('should register the route handler', () => {
      expect(handler('POST', path)).toBeDefined();
    });

    it('should call api.resumeWorkflowExecution with execution id, space, input, and request', async () => {
      mockApi.resumeWorkflowExecution.mockResolvedValue({
        resumedBy: 'user',
      });
      const h = handler('POST', path)!;
      const request = {
        params: { executionId: 'ex-1' },
        body: { input: { resume: true } },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.resumeWorkflowExecution).toHaveBeenCalledWith(
        'ex-1',
        'default',
        { resume: true },
        request,
        { channel: 'kibana_execution_view', stepExecutionId: undefined }
      );
      expect(result).toMatchObject({
        type: 'ok',
        body: {
          success: true,
          executionId: 'ex-1',
          message: 'Workflow resume scheduled',
        },
      });
    });

    it('forwards stepExecutionId so the HITL claim skips search lookup', async () => {
      mockApi.resumeWorkflowExecution.mockResolvedValue({
        resumedBy: 'user',
      });
      const h = handler('POST', path)!;
      const request = {
        params: { executionId: 'ex-1' },
        body: { input: { resume: true }, stepExecutionId: 'step-exec-1' },
      };

      await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.resumeWorkflowExecution).toHaveBeenCalledWith(
        'ex-1',
        'default',
        { resume: true },
        request,
        { channel: 'kibana_execution_view', stepExecutionId: 'step-exec-1' }
      );
    });
  });

  describe('GET /api/workflows/executions/{executionId}/steps (get_execution_steps)', () => {
    const path = '/api/workflows/executions/{executionId}/steps';

    it('should register the route handler', () => {
      expect(handler('GET', path)).toBeDefined();
    });

    it('should call api.getExecutionStepExecutions with pagination', async () => {
      const list = { results: [{ id: 'se-1' }], total: 1, page: 1, size: 50 };
      mockApi.getExecutionStepExecutions.mockResolvedValue({
        workflowExecution: { id: 'ex-1', managed: false },
        stepExecutionListResult: list,
      });
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'ex-1' },
        query: { page: 1, size: 50 },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.getWorkflowExecution).not.toHaveBeenCalled();
      expect(mockApi.getExecutionStepExecutions).toHaveBeenCalledWith(
        {
          executionId: 'ex-1',
          page: 1,
          size: 50,
        },
        'default',
        request
      );
      expect(result).toEqual({ type: 'ok', body: list });
    });

    it('returns 413 when a step page exceeds the response size limit', async () => {
      mockApi.getExecutionStepExecutions.mockRejectedValue(
        new errors.RequestAbortedError(
          'The content length (9000) is bigger than the maximum allowed buffer (42)'
        )
      );
      const routeHandler = handler('GET', path);
      if (!routeHandler) throw new Error('Steps route was not registered');

      const result = await routeHandler(
        mockContext,
        { params: { executionId: 'ex-1' }, query: { page: 2, size: 5000 } },
        mockResponse
      );

      expect(result).toMatchObject({
        type: 'customError',
        statusCode: 413,
        body: { message: expect.stringContaining('too large to load') },
      });
      expect(mockResponse.ok).not.toHaveBeenCalled();
    });

    it('should return not found when the execution does not exist', async () => {
      mockApi.getExecutionStepExecutions.mockRejectedValue(
        new WorkflowExecutionNotFoundError('missing')
      );
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'missing' },
        query: { page: 1, size: 100 },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockResponse.notFound).toHaveBeenCalled();
      expect(mockApi.getWorkflowExecution).not.toHaveBeenCalled();
      expect(result).toMatchObject({ type: 'notFound' });
    });
  });

  describe('executionIdParamSchema', () => {
    it('accepts an execution id within the length bound', () => {
      expect(executionIdParamSchema.validate({ executionId: 'ex-1' })).toEqual({
        executionId: 'ex-1',
      });
    });

    it('rejects an execution id longer than the length bound', () => {
      expect(() =>
        executionIdParamSchema.validate({
          executionId: 'x'.repeat(MAX_WORKFLOW_ENTITY_ID_LENGTH + 1),
        })
      ).toThrow(
        `[executionId]: value has length [${
          MAX_WORKFLOW_ENTITY_ID_LENGTH + 1
        }] but it must have a maximum length of [${MAX_WORKFLOW_ENTITY_ID_LENGTH}].`
      );
    });
  });

  describe('executionStepsQuerySchema', () => {
    it('keeps the public API default at 1000 steps when size is omitted', () => {
      expect(executionStepsQuerySchema.validate({})).toEqual({ page: 1, size: 1000 });
    });

    it('accepts integer page and size values', () => {
      expect(executionStepsQuerySchema.validate({ page: 2, size: 50 })).toEqual({
        page: 2,
        size: 50,
      });
    });

    it('rejects non-integer page values', () => {
      expect(() => executionStepsQuerySchema.validate({ page: 1.5, size: 50 })).toThrow(
        'page must be an integer'
      );
    });

    it('rejects non-integer size values', () => {
      expect(() => executionStepsQuerySchema.validate({ page: 1, size: 20.5 })).toThrow(
        'size must be an integer'
      );
    });
  });

  describe('GET /api/workflows/executions/{executionId}/logs (get_execution_logs)', () => {
    const path = '/api/workflows/executions/{executionId}/logs';

    it('should register the route handler', () => {
      expect(handler('GET', path)).toBeDefined();
    });

    it('should call api.getWorkflowExecutionLogs with execution id, space, and query params', async () => {
      const logsResponse = {
        logs: [{ id: 'log-1', timestamp: '2025-01-01T00:00:00Z', message: 'test' }],
        total: 1,
        size: 100,
        page: 1,
      };
      mockApi.getWorkflowExecutionLogs.mockResolvedValue(logsResponse);
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'ex-1' },
        query: {
          stepExecutionId: 'step-ex-1',
          size: 50,
          page: 2,
          sortField: 'timestamp',
          sortOrder: 'desc',
        },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.getWorkflowExecutionLogs).toHaveBeenCalledWith({
        executionId: 'ex-1',
        spaceId: 'default',
        size: 50,
        page: 2,
        sortField: 'timestamp',
        sortOrder: 'desc',
        stepExecutionId: 'step-ex-1',
        request,
      });
      expect(result).toEqual({ type: 'ok', body: logsResponse });
    });

    it('should call api.getWorkflowExecutionLogs with defaults when optional params are omitted', async () => {
      const logsResponse = { logs: [], total: 0, size: 100, page: 1 };
      mockApi.getWorkflowExecutionLogs.mockResolvedValue(logsResponse);
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'ex-1' },
        query: { size: 100, page: 1 },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.getWorkflowExecutionLogs).toHaveBeenCalledWith({
        executionId: 'ex-1',
        spaceId: 'default',
        size: 100,
        page: 1,
        sortField: undefined,
        sortOrder: undefined,
        stepExecutionId: undefined,
        request,
      });
      expect(result).toEqual({ type: 'ok', body: logsResponse });
    });
  });

  describe('registerExecutionRoutes hitlExternalResume kill switch', () => {
    const externalResumePath =
      '/api/workflows/executions/{executionId}/steps/{stepId}/resume/external';
    const externalResumeFormPath =
      '/api/workflows/executions/{executionId}/steps/{stepId}/resume/external/form';

    it('does not register external resume routes when hitlExternalResume is disabled', () => {
      routeHandlers = {};
      registerExecutionRoutes({
        router: mockRouter,
        api: mockApi as any,
        logger: loggingSystemMock.createLogger(),
        audit: createWorkflowManagementAuditLogMock(),
        config: { hitlExternalResume: { enabled: false } } as WorkflowsManagementConfig,
      } as unknown as RouteDependencies);

      expect(handler('GET', externalResumePath)).toBeUndefined();
      expect(handler('POST', externalResumePath)).toBeUndefined();
      expect(handler('GET', externalResumeFormPath)).toBeUndefined();
    });
  });

  describe('GET /api/workflows/executions/{executionId}/steps/{stepId}/resume/external (external_resume)', () => {
    const path = '/api/workflows/executions/{executionId}/steps/{stepId}/resume/external';

    it('should register the route handler', () => {
      expect(handler('GET', path)).toBeDefined();
    });

    it('should resume via token and return HTML', async () => {
      mockApi.resumeWorkflowExecutionExternallyViaGet.mockResolvedValue({
        resumedBy: 'external_resume:step-exec-1',
      });
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'ex-1', stepId: 'step-exec-1' },
        query: {
          token: 'resume-token',
          approved: 'true',
        },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.resumeWorkflowExecutionExternallyViaGet).toHaveBeenCalledWith({
        token: 'resume-token',
        executionId: 'ex-1',
        stepId: 'step-exec-1',
        spaceId: 'default',
        query: {
          token: 'resume-token',
          approved: 'true',
        },
        request: expect.any(Object),
      });
      expect(result).toMatchObject({
        type: 'ok',
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
        },
      });
      expect(typeof result.body).toBe('string');
      expect(result.body).toContain('Thank you');
    });

    it('should return HTML error page when resume fails', async () => {
      mockApi.resumeWorkflowExecutionExternallyViaGet.mockRejectedValue(
        new ExternalResumeError('Invalid resume token', 401)
      );
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'ex-1', stepId: 'step-exec-1' },
        query: { token: 'bad-token', approved: 'false' },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(result).toMatchObject({
        status: 401,
        options: {
          bypassErrorFormat: true,
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'referrer-policy': 'no-referrer',
          },
        },
      });
      expect(typeof result.body).toBe('string');
      expect(result.body).toContain('This workflow response link is no longer valid');
    });
  });

  describe('GET /api/workflows/executions/{executionId}/steps/{stepId}/resume/external/form (external_resume_form)', () => {
    const path = '/api/workflows/executions/{executionId}/steps/{stepId}/resume/external/form';

    it('should register the route handler', () => {
      expect(handler('GET', path)).toBeDefined();
    });

    it('redirects an old form link to the page app form', async () => {
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'ex-1', stepId: 'step-exec-1' },
        query: { token: 'resume-token' },
        basePath: '/kbn/s/marketing',
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.getExternalResumeFormDefinition).not.toHaveBeenCalled();
      expect(result).toEqual({
        type: 'redirected',
        headers: {
          location: '/kbn/s/marketing/forms/resume/ex-1/step-exec-1?token=resume-token',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
        },
      });
    });

    it('answers an empty token with the invalid link page, not a redirect', async () => {
      const h = handler('GET', path)!;
      const request = {
        params: { executionId: 'ex-1', stepId: 'step-exec-1' },
        query: { token: '' },
        basePath: '',
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockResponse.redirected).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        status: 401,
        options: {
          bypassErrorFormat: true,
          headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
        },
      });
      expect(result.body).toContain('This workflow response link is no longer valid');
    });

    it('keeps its published token contract: an empty token is valid input', () => {
      const querySchema = routeHandlers[`GET:${path}`]?.querySchema;
      expect(() => querySchema?.validate({ token: '' })).not.toThrow();
      expect(() => querySchema?.validate({ token: 'x'.repeat(129) })).toThrow();
    });
  });

  describe('external resume form app', () => {
    const appPath = '/forms/resume/{executionId}/{stepId}';
    const apiPath = '/internal/workflows/resume/{executionId}/{stepId}';
    const formRequest = {
      params: { executionId: 'ex-1', stepId: 'step-exec-1' },
      query: { token: 'resume-token' },
    };
    const definition = { title: 'Submit your response', description: 'Please respond' };

    it('serves the app shell, without a cache, once the token matches', async () => {
      mockApi.getExternalResumeFormDefinition.mockResolvedValue(definition);

      const result = await handler('RESOURCE', appPath)!(
        mockContext,
        { ...formRequest } as any,
        mockResponse as any
      );

      expect(mockApi.getExternalResumeFormDefinition).toHaveBeenCalledWith({
        token: 'resume-token',
        executionId: 'ex-1',
        stepId: 'step-exec-1',
        spaceId: 'default',
      });
      expect(result).toEqual({
        type: 'anonymousCoreApp',
        headers: { 'cache-control': 'no-store' },
      });
    });

    it('serves the error page, never the app, for a wrong or used link', async () => {
      mockApi.getExternalResumeFormDefinition.mockRejectedValue(
        new ExternalResumeError('Invalid resume token', 401)
      );

      const result = await handler('RESOURCE', appPath)!(
        mockContext,
        { ...formRequest } as any,
        mockResponse as any
      );

      expect(mockResponse.renderAnonymousCoreApp).not.toHaveBeenCalled();
      // Not a 401: Kibana answers a 401 on this URL with a login redirect.
      expect(result).toMatchObject({
        status: 404,
        options: {
          headers: expect.objectContaining({
            'cache-control': 'no-store',
            'referrer-policy': 'no-referrer',
          }),
        },
      });
    });

    it('returns the form definition as JSON without a cache', async () => {
      mockApi.getExternalResumeFormDefinition.mockResolvedValue(definition);

      const result = await handler('GET', apiPath)!(
        mockContext,
        { ...formRequest } as any,
        mockResponse as any
      );

      expect(result).toEqual({
        type: 'ok',
        body: definition,
        headers: { 'cache-control': 'no-store' },
      });
    });

    it('hides the reason of an unexposed error behind the invalid link message', async () => {
      mockApi.getExternalResumeFormDefinition.mockRejectedValue(
        new ExternalResumeError('Link expired or already used', 401)
      );

      const result = await handler('GET', apiPath)!(
        mockContext,
        { ...formRequest } as any,
        mockResponse as any
      );

      expect(result).toMatchObject({ type: 'customError', statusCode: 404 });
      expect(JSON.stringify(result)).not.toContain('expired');
    });

    it('returns the field issues of an invalid submit as a 400', async () => {
      const issues = [{ path: ['severity'], message: 'This field is required' }];
      mockApi.submitExternalResumeForm.mockResolvedValue({ status: 'invalid', issues });

      const result = await handler('POST', apiPath)!(
        mockContext,
        { ...formRequest, body: {} } as any,
        mockResponse as any
      );

      expect(result).toMatchObject({
        type: 'badRequest',
        body: { attributes: { issues } },
        headers: { 'cache-control': 'no-store' },
      });
    });

    it('confirms a submit without the execution id', async () => {
      mockApi.submitExternalResumeForm.mockResolvedValue({
        status: 'submitted',
        resumed: { resumedBy: 'external_resume:step-exec-1' },
      });
      const request = { ...formRequest, body: { severity: 'high' } };

      const result = await handler('POST', apiPath)!(
        mockContext,
        request as any,
        mockResponse as any
      );

      expect(mockApi.submitExternalResumeForm).toHaveBeenCalledWith({
        token: 'resume-token',
        executionId: 'ex-1',
        stepId: 'step-exec-1',
        spaceId: 'default',
        values: { severity: 'high' },
        request,
      });
      expect(result).toEqual({
        type: 'ok',
        body: { submitted: true },
        headers: { 'cache-control': 'no-store' },
      });
    });

    it('answers a link that another response already used like a wrong token', async () => {
      mockApi.submitExternalResumeForm.mockRejectedValue(
        new ExternalResumeError('This workflow response link is no longer valid', 409)
      );

      const result = await handler('POST', apiPath)!(
        mockContext,
        { ...formRequest, body: {} } as any,
        mockResponse as any
      );

      expect(result).toMatchObject({ type: 'customError', statusCode: 404 });
    });
  });

  describe('POST /api/workflows/executions/{executionId}/steps/{stepId}/resume/external (external_resume_input)', () => {
    const path = '/api/workflows/executions/{executionId}/steps/{stepId}/resume/external';

    it('should register the route handler', () => {
      expect(handler('POST', path)).toBeDefined();
    });

    it('should resume via token query param and return HTML', async () => {
      mockApi.resumeWorkflowExecutionExternallyWithInput.mockResolvedValue({
        resumedBy: 'external_resume:step-exec-1',
      });
      const h = handler('POST', path)!;
      const request = {
        params: { executionId: 'ex-1', stepId: 'step-exec-1' },
        query: { token: 'resume-token' },
        body: { severity: 'high' },
      };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.resumeWorkflowExecutionExternallyWithInput).toHaveBeenCalledWith({
        token: 'resume-token',
        executionId: 'ex-1',
        stepId: 'step-exec-1',
        spaceId: 'default',
        input: { severity: 'high' },
        request: expect.any(Object),
      });
      expect(result).toMatchObject({
        type: 'ok',
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
        },
      });
      expect(typeof result.body).toBe('string');
      expect(result.body).toContain('Thank you');
    });
  });

  describe('GET /api/workflows/executions/{executionId}/children (get_children_executions)', () => {
    const path = '/api/workflows/executions/{executionId}/children';

    it('should register the route handler', () => {
      expect(handler('GET', path)).toBeDefined();
    });

    it('should call api.getChildWorkflowExecutions with execution id and space id', async () => {
      const children = [{ id: 'child-1' }];
      mockApi.getChildWorkflowExecutions.mockResolvedValue(children);
      const h = handler('GET', path)!;
      const request = { params: { executionId: 'ex-1' } };

      const result = await h(mockContext, request as any, mockResponse as any);

      expect(mockApi.getChildWorkflowExecutions).toHaveBeenCalledWith('ex-1', 'default', request);
      expect(result).toEqual({ type: 'ok', body: children });
    });
  });
});
