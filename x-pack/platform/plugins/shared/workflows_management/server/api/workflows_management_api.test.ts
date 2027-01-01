/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { WORKFLOW_KI_TYPE } from '@kbn/agent-builder-elastic-ai-index-ki-types';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import {
  coreMock,
  elasticsearchServiceMock,
  loggingSystemMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { QUERY_RULE_TYPE_ID } from '@kbn/securitysolution-rules';
import {
  ExecutionStatus,
  type WorkflowDetailDto,
  type WorkflowExecutionEngineModel,
  WorkflowsManagementApiActions,
} from '@kbn/workflows';
import {
  WorkflowExecutionInvalidStatusError,
  WorkflowExecutionNotFoundError,
  WorkflowNotFoundError,
  WorkflowResumeNotAppliedError,
} from '@kbn/workflows/common/errors';
import type { WorkflowsExecutionEnginePluginStart } from '@kbn/workflows-execution-engine/server';
import { workflowsExecutionEngineMock } from '@kbn/workflows-execution-engine/server/mocks';
import { InvalidYamlSchemaError } from '@kbn/workflows-yaml';
import { z } from '@kbn/zod/v4';
import {
  resumeWorkflowExecutionExternallyViaGet,
  resumeWorkflowExecutionExternallyWithInput,
} from './external_resume/external_resume_service';
import { getRunAsModeUnavailableMessage } from './lib/workflow_prepare';
import { ManagedWorkflowDeleteForbiddenError } from './managed_workflow_delete_error';
import { ManagedWorkflowUpdateForbiddenError } from './managed_workflow_errors';
import { ManagedWorkflowReadForbiddenError } from './managed_workflow_read_error';
import { preprocessTriggerInputs } from './routes/executions/utils/preprocess_trigger_inputs';
import { WorkflowForbiddenError } from './workflow_forbidden_error';
import { WorkflowRequiresDelegatedIdentityError } from './workflow_requires_delegated_identity_error';
import {
  type AlertPreprocessingContext,
  type SmlIndexAttachmentFn,
  WorkflowsManagementApi,
} from './workflows_management_api';
import type { WorkflowsService } from './workflows_management_service';
import { WorkflowAccessControlService } from '../services/workflow_access_control';
import { WorkflowAccessDeniedError } from '../services/workflow_access_denied_error';

jest.mock('./external_resume/external_resume_service', () => ({
  ...jest.requireActual('./external_resume/external_resume_service'),
  resumeWorkflowExecutionExternallyViaGet: jest.fn(),
  resumeWorkflowExecutionExternallyWithInput: jest.fn(),
}));

const mockResumeExternallyViaGet = resumeWorkflowExecutionExternallyViaGet as jest.MockedFunction<
  typeof resumeWorkflowExecutionExternallyViaGet
>;
const mockResumeExternallyWithInput =
  resumeWorkflowExecutionExternallyWithInput as jest.MockedFunction<
    typeof resumeWorkflowExecutionExternallyWithInput
  >;

jest.mock('./routes/executions/utils/preprocess_trigger_inputs', () => ({
  ...jest.requireActual('./routes/executions/utils/preprocess_trigger_inputs'),
  preprocessTriggerInputs: jest.fn(),
}));

describe('WorkflowsManagementApi', () => {
  let api: WorkflowsManagementApi;
  let mockWorkflowsService: jest.Mocked<WorkflowsService>;
  let mockRequest: KibanaRequest;
  let mockWorkflowsExecutionEngine: jest.Mocked<WorkflowsExecutionEnginePluginStart>;
  const logger = loggingSystemMock.createLogger();
  const mockPreprocessTriggerInputs = jest.mocked(preprocessTriggerInputs);

  beforeEach(() => {
    jest.clearAllMocks();
    mockWorkflowsExecutionEngine = workflowsExecutionEngineMock.createStart();
    mockWorkflowsExecutionEngine.executeWorkflow.mockResolvedValue({
      workflowExecutionId: 'test-exec-id',
    });
    mockWorkflowsExecutionEngine.scheduleWorkflow.mockResolvedValue({
      workflowExecutionId: 'sched-exec-id',
    });
    mockWorkflowsExecutionEngine.bulkScheduleWorkflow.mockResolvedValue([]);
    mockPreprocessTriggerInputs.mockImplementation(async (inputs) => inputs);

    const access = new WorkflowAccessControlService(coreMock.createStart(), {
      getWorkflowDocumentWithVersion: jest.fn(),
      writeWorkflowDocumentWithOcc: jest.fn(),
    });
    jest
      .spyOn(access, 'permissions')
      .mockResolvedValue({ read: true, execute: true, edit: true, manage: false });
    jest.spyOn(access, 'update').mockImplementation(jest.fn());
    jest.spyOn(access, 'assertAccess').mockResolvedValue();
    jest
      .spyOn(access, 'checkAccess')
      .mockImplementation(
        async (workflow, operation, request) =>
          (await access.permissions(workflow, request))[operation]
      );
    jest.spyOn(access, 'readFilter').mockResolvedValue({ match_all: {} });
    jest.spyOn(access, 'getProfileId').mockResolvedValue('test-profile');
    jest.spyOn(access, 'executionFilter').mockResolvedValue({ match_all: {} });
    mockWorkflowsService = {
      getAccessControl: jest.fn().mockResolvedValue(access),
      getWorkflow: jest.fn().mockResolvedValue({
        id: 'workflow-123',
        name: 'Test workflow',
        enabled: true,
        yaml: '',
        valid: true,
        createdAt: '2026-09-10T00:00:00.000Z',
        createdBy: 'test-user',
        lastUpdatedAt: '2026-09-10T00:00:00.000Z',
        lastUpdatedBy: 'test-user',
        definition: null,
      }),
      getWorkflowsByIds: jest.fn(),
      getWorkflows: jest.fn(),
      getWorkflowsSourceByIds: jest.fn(),
      getChildWorkflowExecutions: jest.fn(),
      getWorkflowExecutionStatuses: jest.fn(),
      getDescendantExecutionStatusCounts: jest.fn(),
      getWorkflowZodSchema: jest.fn(),
      createWorkflow: jest.fn(),
      updateWorkflow: jest.fn(),
      restoreWorkflowVersion: jest.fn(),
      deleteWorkflows: jest.fn(),
      bulkCreateWorkflows: jest.fn(),
      disableAllWorkflows: jest.fn(),
      getHistoryForWorkflow: jest.fn(),
      validateWorkflow: jest.fn(),
      getWorkflowExecution: jest
        .fn()
        .mockResolvedValue({ id: 'run-1', workflowId: 'workflow-123' }),
      getWorkflowExecutions: jest.fn(),
      getWorkflowExecutionStatusCounts: jest.fn(),
      getExecutionStepExecutions: jest.fn(),
      searchStepExecutions: jest.fn(),
      markStepAsResponded: jest.fn(),
      releaseHitlStepClaim: jest.fn(),
      getWaitingStepExecutionId: jest.fn(),
      getWorkflowsExecutionEngine: () => mockWorkflowsExecutionEngine,
      runAsModesEnabled: false,
    } as any;

    api = new WorkflowsManagementApi(mockWorkflowsService, true, logger);
    const mockZodSchema = createMockZodSchema();
    mockWorkflowsService.getWorkflowZodSchema.mockResolvedValue(mockZodSchema);
    mockWorkflowsService.getWorkflowsByIds.mockResolvedValue([]);

    mockRequest = httpServerMock.createKibanaRequest();
  });

  describe('workflow history access', () => {
    const workflow = {
      id: 'workflow-123',
      name: 'Test workflow',
      enabled: true,
      yaml: '',
      valid: true,
      createdAt: '2026-09-17T00:00:00.000Z',
      createdBy: 'owner',
      lastUpdatedAt: '2026-09-17T00:00:00.000Z',
      lastUpdatedBy: 'owner',
      definition: null,
      owner_id: 'owner',
    };

    it.each([
      { name: 'owner', profileId: 'owner', mode: 'private', allowed: true },
      { name: 'viewer', profileId: 'viewer', mode: 'private', allowed: true },
      { name: 'executor', profileId: 'executor', mode: 'private', allowed: true },
      { name: 'editor', profileId: 'editor', mode: 'private', allowed: true },
      { name: 'outsider', profileId: 'outsider', mode: 'private', allowed: false },
      { name: 'missing profile', profileId: null, mode: 'private', allowed: false },
      { name: 'public', profileId: 'outsider', mode: 'public', allowed: true },
      { name: 'legacy', profileId: 'outsider', mode: undefined, allowed: true },
    ] as const)(
      'checks $name access to soft-deleted workflow history without scanning the space',
      async ({ profileId, mode, allowed }) => {
        const core = coreMock.createStart();
        core.userProfile.getCurrentProfileId.mockResolvedValue(profileId);
        const access = new WorkflowAccessControlService(core, {
          getWorkflowDocumentWithVersion: jest.fn(),
          writeWorkflowDocumentWithOcc: jest.fn(),
        });
        mockWorkflowsService.getAccessControl.mockResolvedValue(access);
        const stored: WorkflowDetailDto = {
          ...workflow,
          access_control: mode
            ? {
                access_mode: mode,
                entries: [
                  { type: 'user', id: 'viewer', role: 'viewer', added_at: '2026-09-17' },
                  { type: 'user', id: 'executor', role: 'executor', added_at: '2026-09-17' },
                  { type: 'user', id: 'editor', role: 'editor', added_at: '2026-09-17' },
                ],
              }
            : undefined,
        };
        mockWorkflowsService.getWorkflow.mockImplementation(async (_id, _spaceId, options) =>
          options?.includeDeleted ? stored : null
        );
        const params = { workflowId: workflow.id, request: mockRequest, page: 2, size: 10 };

        await api.getWorkflowExecutions(params, 'default');

        expect(mockWorkflowsService.getWorkflow).toHaveBeenCalledWith(workflow.id, 'default', {
          includeDeleted: true,
        });
        expect(mockWorkflowsService.getWorkflowExecutions).toHaveBeenCalledWith(
          { ...params, accessControlFilter: allowed ? undefined : { match_none: {} } },
          'default'
        );
        expect(core.elasticsearch.client.asInternalUser.openPointInTime).not.toHaveBeenCalled();

        const stepParams = { executionId: 'run-1', page: 1, size: 50 };
        const steps = api.getExecutionStepExecutions(stepParams, 'default', mockRequest);
        if (allowed) {
          await steps;
          expect(mockWorkflowsService.getExecutionStepExecutions).toHaveBeenCalledWith(
            stepParams,
            'default'
          );
        } else {
          await expect(steps).rejects.toBeInstanceOf(WorkflowNotFoundError);
          expect(mockWorkflowsService.getExecutionStepExecutions).not.toHaveBeenCalled();
        }

        const searchParams = { workflowId: workflow.id, request: mockRequest };
        const history = api.searchStepExecutions(searchParams, 'default');
        if (allowed) {
          await history;
          expect(mockWorkflowsService.searchStepExecutions).toHaveBeenCalledWith(
            searchParams,
            'default'
          );
        } else {
          await expect(history).rejects.toBeInstanceOf(WorkflowNotFoundError);
          expect(mockWorkflowsService.searchStepExecutions).not.toHaveBeenCalled();
        }

        const historyOptions = { request: mockRequest, page: 2, perPage: 10 };
        const historyResponse = { page: 2, perPage: 10, total: 1, items: [] };
        mockWorkflowsService.getHistoryForWorkflow.mockResolvedValue(historyResponse);
        const changes = api.getHistoryForWorkflow(workflow.id, 'default', historyOptions);
        if (allowed) {
          await expect(changes).resolves.toBe(historyResponse);
          expect(mockWorkflowsService.getHistoryForWorkflow).toHaveBeenCalledWith(
            workflow.id,
            'default',
            historyOptions
          );
        } else {
          await expect(changes).rejects.toBeInstanceOf(WorkflowNotFoundError);
          expect(mockWorkflowsService.getHistoryForWorkflow).not.toHaveBeenCalled();
        }
      }
    );

    it('does not read change history when the workflow document is missing', async () => {
      mockWorkflowsService.getWorkflow.mockResolvedValue(null);

      await expect(
        api.getHistoryForWorkflow(workflow.id, 'default', { request: mockRequest })
      ).rejects.toBeInstanceOf(WorkflowNotFoundError);

      expect(mockWorkflowsService.getHistoryForWorkflow).not.toHaveBeenCalled();
    });

    it('rejects managed workflow history without managed workflow read access', async () => {
      mockWorkflowsService.getWorkflow.mockResolvedValue({ ...workflow, managed: true });

      await expect(
        api.getHistoryForWorkflow(workflow.id, 'default', { request: mockRequest })
      ).rejects.toBeInstanceOf(ManagedWorkflowReadForbiddenError);

      expect(mockWorkflowsService.getHistoryForWorkflow).not.toHaveBeenCalled();
    });

    it('returns managed workflow history with managed workflow read access', async () => {
      const historyResponse = { page: 1, perPage: 20, total: 0, items: [] };
      mockWorkflowsService.getWorkflow.mockResolvedValue({ ...workflow, managed: true });
      mockWorkflowsService.getHistoryForWorkflow.mockResolvedValue(historyResponse);

      await expect(
        api.getHistoryForWorkflow(workflow.id, 'default', {
          request: mockRequest,
          allowManagedWorkflowRead: true,
        })
      ).resolves.toBe(historyResponse);
    });

    it.each(['edit', 'execute'] as const)(
      'still excludes soft-deleted workflows from %s access',
      async (operation) => {
        mockWorkflowsService.getWorkflow.mockImplementation(async (_id, _spaceId, options) =>
          options?.includeDeleted ? workflow : null
        );

        await expect(
          api.assertWorkflowAccess(workflow.id, 'default', operation, mockRequest)
        ).rejects.toBeInstanceOf(WorkflowNotFoundError);
      }
    );

    it('retains history access when the workflow was hard deleted', async () => {
      mockWorkflowsService.getWorkflow.mockResolvedValue(null);
      const access = await mockWorkflowsService.getAccessControl();
      const params = { workflowId: workflow.id, request: mockRequest };

      await api.getWorkflowExecutions(params, 'default');

      expect(mockWorkflowsService.getWorkflowExecutions).toHaveBeenCalledWith(
        { ...params, accessControlFilter: undefined },
        'default'
      );
      expect(access.executionFilter).not.toHaveBeenCalled();
      await api.searchStepExecutions(params, 'default');
      expect(mockWorkflowsService.searchStepExecutions).toHaveBeenCalledWith(params, 'default');
      expect(access.assertAccess).not.toHaveBeenCalled();
    });

    it('filters editor history by the current document uid', async () => {
      mockWorkflowsService.getWorkflow.mockResolvedValue({
        ...workflow,
        workflowUid: 'uid-current',
      });
      const params = { workflowId: workflow.id, request: mockRequest };

      await api.getWorkflowExecutions(params, 'default');
      expect(mockWorkflowsService.getWorkflowExecutions).toHaveBeenCalledWith(
        { ...params, accessControlFilter: undefined, workflowUid: 'uid-current' },
        'default'
      );

      await api.searchStepExecutions(params, 'default');
      expect(mockWorkflowsService.searchStepExecutions).toHaveBeenCalledWith(
        { ...params, workflowUid: 'uid-current' },
        'default'
      );
    });

    it('keeps the space filter for cross-workflow history', async () => {
      const access = await mockWorkflowsService.getAccessControl();
      const filter = { bool: { must_not: [{ terms: { workflowId: ['hidden'] } }] } };
      jest.mocked(access.executionFilter).mockResolvedValue(filter);

      await api.getWorkflowExecutions({ request: mockRequest }, 'default');

      expect(access.executionFilter).toHaveBeenCalledWith('default', mockRequest);
      expect(mockWorkflowsService.getWorkflow).not.toHaveBeenCalled();
      expect(mockWorkflowsService.getWorkflowExecutions).toHaveBeenCalledWith(
        { request: mockRequest, accessControlFilter: filter },
        'default'
      );
    });

    it('applies the execution access filter to status counts', async () => {
      const access = await mockWorkflowsService.getAccessControl();
      const filter = { bool: { must_not: [{ terms: { workflowId: ['hidden'] } }] } };
      jest.mocked(access.executionFilter).mockResolvedValue(filter);
      const params = { workflowIds: [workflow.id], request: mockRequest };

      await api.getWorkflowExecutionStatusCounts(params, 'default');

      expect(access.executionFilter).toHaveBeenCalledWith('default', mockRequest);
      expect(mockWorkflowsService.getWorkflowExecutionStatusCounts).toHaveBeenCalledWith(
        { ...params, accessControlFilter: filter },
        'default'
      );
    });

    it('applies the execution access filter to descendant status counts', async () => {
      const access = await mockWorkflowsService.getAccessControl();
      const filter = { bool: { must_not: [{ terms: { workflowId: ['hidden'] } }] } };
      jest.mocked(access.executionFilter).mockResolvedValue(filter);
      const counts = { 'run-1': { [ExecutionStatus.WAITING_FOR_INPUT]: 1 } };
      mockWorkflowsService.getDescendantExecutionStatusCounts.mockResolvedValue(counts);

      const result = await api.getDescendantExecutionStatusCounts(
        {
          executionIds: ['run-1'],
          statuses: [ExecutionStatus.WAITING_FOR_INPUT],
          request: mockRequest,
        },
        'default'
      );

      expect(access.executionFilter).toHaveBeenCalledWith('default', mockRequest);
      expect(mockWorkflowsService.getDescendantExecutionStatusCounts).toHaveBeenCalledWith(
        {
          executionIds: ['run-1'],
          statuses: [ExecutionStatus.WAITING_FOR_INPUT],
          accessControlFilter: filter,
        },
        'default'
      );
      expect(result).toEqual(counts);
    });

    it.each([
      { entries: [] },
      {
        access_mode: 'private',
        entries: [{ type: 'user', id: 'caller', role: 'invalid', added_at: '2026-09-22' }],
      },
      { access_mode: 'public' },
      null,
    ])('rejects malformed ACLs before listing execution data: %s', async (accessControl) => {
      const core = coreMock.createStart();
      core.userProfile.getCurrentProfileId.mockResolvedValue('caller');
      const access = new WorkflowAccessControlService(core, {
        getWorkflowDocumentWithVersion: jest.fn(),
        writeWorkflowDocumentWithOcc: jest.fn(),
      });
      mockWorkflowsService.getAccessControl.mockResolvedValue(access);
      const client = core.elasticsearch.client.asInternalUser;
      jest.mocked(client.openPointInTime).mockResolvedValue({
        id: 'pit',
        _shards: { total: 1, successful: 1, failed: 0 },
      });
      jest.mocked(client.search).mockResolvedValue({
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, failed: 0 },
        hits: {
          hits: [
            { _index: 'workflows', _id: workflow.id, _source: { access_control: accessControl } },
          ],
        },
      });

      await expect(
        api.getWorkflowExecutions({ request: mockRequest }, 'default')
      ).rejects.toThrow();
      expect(mockWorkflowsService.getWorkflowExecutions).not.toHaveBeenCalled();
      expect(client.closePointInTime).toHaveBeenCalledWith({ id: 'pit' });
    });
  });

  it('applies access control in the query that reads the requested workflow fields', async () => {
    const access = await mockWorkflowsService.getAccessControl();
    const filter = { term: { 'access_control.access_mode': 'public' } };
    jest.mocked(access.readFilter).mockResolvedValue(filter);
    mockWorkflowsService.getWorkflowsSourceByIds.mockResolvedValue([]);

    await expect(
      api.getWorkflowsSourceByIds(['workflow-123'], 'default', ['yaml'], mockRequest)
    ).resolves.toEqual([]);

    expect(access.readFilter).toHaveBeenCalledWith(mockRequest);
    expect(mockWorkflowsService.getWorkflowsSourceByIds).toHaveBeenCalledWith(
      ['workflow-123'],
      'default',
      ['yaml'],
      { accessControlFilter: filter }
    );
    expect(mockWorkflowsService.getWorkflowsByIds).not.toHaveBeenCalled();
  });

  it('reads soft-deleted workflows under the same access control when asked to', async () => {
    const access = await mockWorkflowsService.getAccessControl();
    const filter = { term: { 'access_control.access_mode': 'public' } };
    jest.mocked(access.readFilter).mockResolvedValue(filter);
    mockWorkflowsService.getWorkflowsSourceByIds.mockResolvedValue([]);

    await api.getWorkflowsSourceByIds(['workflow-123'], 'default', ['id'], mockRequest, {
      includeDeleted: true,
    });

    expect(mockWorkflowsService.getWorkflowsSourceByIds).toHaveBeenCalledWith(
      ['workflow-123'],
      'default',
      ['id'],
      { accessControlFilter: filter, includeDeleted: true }
    );
  });

  it.each([false, true])(
    'redacts reads and bulk overwrite responses for manage=%s',
    async (manage) => {
      const workflow = await mockWorkflowsService.getWorkflow('workflow-123', 'default');
      if (!workflow) throw new Error('Missing workflow fixture');
      const stored = {
        ...workflow,
        description: '',
        owner_id: 'owner',
        access_control: {
          access_mode: 'public' as const,
          entries: [
            {
              type: 'user' as const,
              id: 'recipient',
              role: 'viewer' as const,
              added_at: '2026-09-10',
            },
          ],
        },
      };
      const permissions = { read: true, execute: true, edit: true, manage };
      const access = await mockWorkflowsService.getAccessControl();
      jest.mocked(access.permissions).mockResolvedValue(permissions);
      mockWorkflowsService.getWorkflow.mockResolvedValue(stored);
      mockWorkflowsService.getWorkflowsByIds.mockResolvedValue([stored]);
      mockWorkflowsService.getWorkflows.mockResolvedValue({
        results: [stored],
        total: 1,
        page: 1,
        size: 10,
      });
      const single = await api.getWorkflow(stored.id, 'default', mockRequest);
      const batch = await api.getWorkflowsByIds([stored.id], 'default', mockRequest);
      const list = await api.getWorkflows({ page: 1, size: 10 }, 'default', {
        request: mockRequest,
      });
      mockWorkflowsService.bulkCreateWorkflows.mockResolvedValue({ created: [stored], failed: [] });
      const bulk = await api.bulkCreateWorkflows(
        [{ id: stored.id, yaml: stored.yaml }],
        'default',
        mockRequest,
        { overwrite: true }
      );
      for (const result of [single, ...batch, ...list.results, ...bulk.created]) {
        expect(result?.permissions).toEqual(permissions);
        if (manage) {
          expect(result?.access_control).toEqual(stored.access_control);
          expect(result?.owner_id).toBe('owner');
        } else {
          expect(result).not.toHaveProperty('access_control');
          expect(result).not.toHaveProperty('owner_id');
        }
      }
      expect(stored.access_control.entries).toHaveLength(1);
    }
  );

  it('defaults includeRunAsStatus to false on getWorkflow and loads it when requested', async () => {
    const stored = await mockWorkflowsService.getWorkflow('workflow-123', 'default');
    if (!stored) throw new Error('Missing workflow fixture');
    mockWorkflowsService.getWorkflow.mockClear();
    mockWorkflowsService.getWorkflow.mockResolvedValue(stored);

    await api.getWorkflow(stored.id, 'default', mockRequest);
    expect(mockWorkflowsService.getWorkflow).toHaveBeenLastCalledWith(stored.id, 'default');

    await api.getWorkflow(stored.id, 'default', mockRequest, {
      includeRunAsStatus: true,
    });
    expect(mockWorkflowsService.getWorkflow).toHaveBeenLastCalledWith(stored.id, 'default', {
      runAsStatusFor: mockRequest,
    });
  });

  it('includes ACL permissions in workflow list results', async () => {
    const workflow = await mockWorkflowsService.getWorkflow('workflow-123', 'default');
    if (!workflow) throw new Error('Missing workflow fixture');
    const permissions = { read: true, execute: false, edit: false, manage: false };
    const listItem = { ...workflow, description: '' };
    const access = await mockWorkflowsService.getAccessControl();
    jest.mocked(access.permissions).mockResolvedValue(permissions);
    mockWorkflowsService.getWorkflows.mockResolvedValue({
      results: [listItem],
      total: 1,
      page: 1,
      size: 10,
    });

    const result = await api.getWorkflows({ page: 1, size: 10 }, 'default', {
      request: mockRequest,
    });

    expect(result.results).toEqual([{ ...listItem, permissions }]);
    expect(access.permissions).toHaveBeenCalledWith(listItem, mockRequest);
  });

  it('checks child workflow visibility in one batch', async () => {
    const workflow = await mockWorkflowsService.getWorkflow('workflow-123', 'default');
    if (!workflow) throw new Error('Missing workflow fixture');
    mockWorkflowsService.getWorkflow.mockClear();
    const children = ['workflow-123', 'private-hidden', 'workflow-123', 'hard-deleted'].map(
      (workflowId, index) => ({
        workflowId,
        executionId: `child-${index}`,
        parentStepExecutionId: 'parent-step',
        workflowName: workflowId,
        status: ExecutionStatus.COMPLETED,
        stepExecutions: [],
      })
    );
    mockWorkflowsService.getChildWorkflowExecutions.mockResolvedValue(children);
    mockWorkflowsService.getWorkflowsByIds.mockResolvedValue([
      workflow,
      {
        ...workflow,
        id: 'private-hidden',
        access_control: { access_mode: 'private', entries: [] },
      },
    ]);
    const access = await mockWorkflowsService.getAccessControl();
    jest.mocked(access.permissions).mockImplementation(async ({ access_control }) => ({
      read: access_control?.access_mode !== 'private',
      execute: false,
      edit: false,
      manage: false,
    }));

    const result = await api.getChildWorkflowExecutions('parent', 'default', mockRequest);

    expect(mockWorkflowsService.getWorkflowsByIds).toHaveBeenCalledTimes(1);
    expect(mockWorkflowsService.getWorkflowsByIds).toHaveBeenCalledWith(
      ['workflow-123', 'private-hidden', 'hard-deleted'],
      'default',
      { includeDeleted: true }
    );
    expect(mockWorkflowsService.getWorkflow).toHaveBeenCalledTimes(1);
    expect(result.map(({ executionId }) => executionId)).toEqual(['child-0', 'child-2', 'child-3']);
  });

  it.each([
    { mode: 'public', profileId: 'unlisted', visible: true },
    { mode: 'private', profileId: 'owner', visible: true },
    { mode: 'private', profileId: 'recipient', visible: true },
    { mode: 'private', profileId: 'unlisted', visible: false },
    { mode: 'private', profileId: null, visible: false },
  ] as const)(
    'keeps soft-deleted $mode child history visibility=$visible for $profileId',
    async ({ mode, profileId, visible }) => {
      const workflow = await mockWorkflowsService.getWorkflow('workflow-123', 'default');
      if (!workflow) throw new Error('Missing workflow fixture');
      const childWorkflow: WorkflowDetailDto = {
        ...workflow,
        id: 'deleted-child',
        owner_id: 'owner',
        access_control: {
          access_mode: mode,
          entries: [{ type: 'user', id: 'recipient', role: 'viewer', added_at: '2026-09-10' }],
        },
      };
      const core = coreMock.createStart();
      core.userProfile.getCurrentProfileId.mockResolvedValue(profileId);
      mockWorkflowsService.getAccessControl.mockResolvedValue(
        new WorkflowAccessControlService(core, {
          getWorkflowDocumentWithVersion: jest.fn(),
          writeWorkflowDocumentWithOcc: jest.fn(),
        })
      );
      const children = [
        {
          workflowId: childWorkflow.id,
          executionId: 'child-run',
          parentStepExecutionId: 'parent-step',
          workflowName: childWorkflow.name,
          status: ExecutionStatus.COMPLETED,
          stepExecutions: [],
        },
      ];
      mockWorkflowsService.getChildWorkflowExecutions.mockResolvedValue(children);
      mockWorkflowsService.getWorkflowsByIds.mockImplementation(async (_ids, _space, options) =>
        options?.includeDeleted ? [childWorkflow] : []
      );

      await expect(
        api.getChildWorkflowExecutions('parent', 'default', mockRequest)
      ).resolves.toEqual(visible ? children : []);
      expect(core.userProfile.getCurrentProfileId).toHaveBeenCalledWith({ request: mockRequest });
    }
  );

  const createMockZodSchema = () => {
    return z.object({
      name: z.string(),
      description: z.string().optional(),
      enabled: z.boolean().optional(),
      steps: z.array(z.any()).optional(),
    });
  };

  describe('getWorkflowExecutionStatuses', () => {
    const status = (id: string, workflowId: string) => ({
      id,
      workflowId,
      status: ExecutionStatus.CANCELLED,
    });

    it('should leave out the executions of workflows the caller cannot read, filtered in one query', async () => {
      const access = await mockWorkflowsService.getAccessControl();
      const filter = { term: { 'access_control.access_mode': 'public' } };
      jest.mocked(access.readFilter).mockResolvedValue(filter);
      mockWorkflowsService.getWorkflowExecutionStatuses.mockResolvedValue([
        status('run-1', 'workflow-123'),
        status('run-2', 'private-hidden'),
        status('run-3', 'workflow-123'),
      ]);
      // The read filter runs in the query, so an unreadable workflow is simply not returned.
      mockWorkflowsService.getWorkflowsSourceByIds.mockResolvedValue([{ id: 'workflow-123' }]);

      const result = await api.getWorkflowExecutionStatuses(
        ['run-1', 'run-2', 'run-3'],
        'default',
        { request: mockRequest }
      );

      expect(access.readFilter).toHaveBeenCalledWith(mockRequest);
      expect(mockWorkflowsService.getWorkflowsSourceByIds).toHaveBeenCalledTimes(1);
      expect(mockWorkflowsService.getWorkflowsSourceByIds).toHaveBeenCalledWith(
        ['workflow-123', 'private-hidden'],
        'default',
        ['id'],
        { includeDeleted: true, accessControlFilter: filter }
      );
      expect(mockWorkflowsService.getWorkflowsByIds).not.toHaveBeenCalled();
      expect(result.map(({ id }) => id)).toEqual(['run-1', 'run-3']);
    });

    it('should leave out an execution when its workflow no longer exists', async () => {
      mockWorkflowsService.getWorkflowExecutionStatuses.mockResolvedValue([
        status('run-1', 'workflow-123'),
        status('run-2', 'hard-deleted'),
      ]);
      mockWorkflowsService.getWorkflowsSourceByIds.mockResolvedValue([{ id: 'workflow-123' }]);

      const result = await api.getWorkflowExecutionStatuses(['run-1', 'run-2'], 'default', {
        request: mockRequest,
      });

      // Unlike `getWorkflowExecution`, which keeps it: with no ACL left, nothing proves the caller
      // may read it.
      expect(result.map(({ id }) => id)).toEqual(['run-1']);
    });

    it('should not look up workflows when no execution was found', async () => {
      mockWorkflowsService.getWorkflowExecutionStatuses.mockResolvedValue([]);

      await expect(
        api.getWorkflowExecutionStatuses(['missing'], 'default', { request: mockRequest })
      ).resolves.toEqual([]);
      expect(mockWorkflowsService.getWorkflowsSourceByIds).not.toHaveBeenCalled();
    });
  });

  it('returns remaining execution data when hard deletion removed the workflow ACL', async () => {
    const execution = await mockWorkflowsService.getWorkflowExecution('run-1', 'default');
    mockWorkflowsService.getWorkflow.mockResolvedValue(null);
    await expect(
      api.getWorkflowExecution('run-1', 'default', { request: mockRequest })
    ).resolves.toBe(execution);
  });

  describe('cloneWorkflow', () => {
    const createMockWorkflow = (overrides: Partial<WorkflowDetailDto> = {}): WorkflowDetailDto => ({
      id: 'workflow-123',
      name: 'Original Workflow',
      description: 'A workflow to be cloned',
      enabled: true,
      yaml: 'name: Original Workflow\ndescription: A workflow to be cloned\nenabled: true',
      valid: true,
      createdAt: '2024-01-15T10:00:00.000Z',
      createdBy: 'user@example.com',
      lastUpdatedAt: '2024-01-15T10:30:00.000Z',
      lastUpdatedBy: 'user@example.com',
      definition: null,
      ...overrides,
    });

    it('should clone workflow successfully with updated name', async () => {
      const originalWorkflow = createMockWorkflow();
      const clonedWorkflow: WorkflowDetailDto = {
        ...originalWorkflow,
        id: 'workflow-clone-456',
        name: 'Original Workflow Copy',
        yaml: 'name: Original Workflow Copy\ndescription: A workflow to be cloned\nenabled: true',
        definition: null,
      };

      mockWorkflowsService.createWorkflow.mockResolvedValue(clonedWorkflow);

      const result = await api.cloneWorkflow(originalWorkflow, 'default', mockRequest);

      expect(mockWorkflowsService.createWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          yaml: expect.stringContaining('name: Original Workflow Copy'),
        }),
        'default',
        mockRequest,
        { nameFallback: 'Original Workflow Copy' }
      );
      expect(result.name).toBe('Original Workflow Copy');
      expect(result.id).toBe('workflow-clone-456');
    });

    it('does not copy the source creator or template origin to the clone', async () => {
      const originalWorkflow = createMockWorkflow({
        run_as_owner: { username: 'alice', realm: 'native', profile_uid: 'u_alice' },
        templateSlug: 'triage-alerts',
        templateVersion: '1.2.0',
        templateOrigin: 'catalog',
      });
      mockWorkflowsService.createWorkflow.mockResolvedValue({
        ...createMockWorkflow(),
        id: 'workflow-clone-789',
      });

      await api.cloneWorkflow(originalWorkflow, 'default', mockRequest);

      const [command, , , options] = mockWorkflowsService.createWorkflow.mock.calls[0];
      expect(command).not.toHaveProperty('run_as_owner');
      expect(command).not.toHaveProperty('template');
      expect(options).toEqual({ nameFallback: 'Original Workflow Copy' });
      expect(options).not.toHaveProperty('templateOrigin');
    });

    it('should not create duplicate name keys in YAML', async () => {
      const originalWorkflow = createMockWorkflow({
        yaml: 'name: Original Workflow\ndescription: A workflow to be cloned\nenabled: true',
      });

      const clonedWorkflow: WorkflowDetailDto = {
        ...originalWorkflow,
        id: 'workflow-clone-456',
        name: 'Original Workflow Copy',
      };

      mockWorkflowsService.createWorkflow.mockImplementation((command) => {
        // Verify that the YAML doesn't have duplicate name keys
        const yamlString = command.yaml;
        const nameMatches = (yamlString.match(/^name:/gm) || []).length;
        expect(nameMatches).toBe(1);

        return Promise.resolve({
          ...clonedWorkflow,
          yaml: yamlString,
        });
      });

      await api.cloneWorkflow(originalWorkflow, 'default', mockRequest);

      expect(mockWorkflowsService.createWorkflow).toHaveBeenCalled();
      const createCall = mockWorkflowsService.createWorkflow.mock.calls[0];
      const yamlString = createCall[0].yaml;

      // Verify no duplicate name keys
      const lines = yamlString.split('\n');
      const nameLines = lines.filter((line) => line.trim().startsWith('name:'));
      expect(nameLines.length).toBe(1);
      expect(nameLines[0]).toContain('Original Workflow Copy');
    });

    it('should preserve all other workflow properties in cloned YAML', async () => {
      const originalWorkflow = createMockWorkflow({
        yaml: `name: Original Workflow
description: A workflow to be cloned
enabled: true
tags:
  - tag1
  - tag2
steps:
  - id: step1
    name: First Step
    type: action
    action: test-action`,
      });

      mockWorkflowsService.createWorkflow.mockImplementation((command) => {
        const yamlString = command.yaml;
        // Verify all properties are preserved
        expect(yamlString).toContain('description: A workflow to be cloned');
        expect(yamlString).toContain('enabled: true');
        expect(yamlString).toContain('tag1');
        expect(yamlString).toContain('tag2');
        expect(yamlString).toContain('step1');
        expect(yamlString).toContain('First Step');
        expect(yamlString).toContain('test-action');
        // Verify name is updated
        expect(yamlString).toContain('name: Original Workflow Copy');
        // Verify no duplicate name
        const nameMatches = (yamlString.match(/^name:/gm) || []).length;
        expect(nameMatches).toBe(1);

        return Promise.resolve({
          ...originalWorkflow,
          id: 'workflow-clone-456',
          name: 'Original Workflow Copy',
          yaml: yamlString,
        });
      });

      await api.cloneWorkflow(originalWorkflow, 'default', mockRequest);

      expect(mockWorkflowsService.createWorkflow).toHaveBeenCalled();
    });

    it('should clone a schema-invalid workflow without throwing', async () => {
      // Missing required `triggers`/`steps` makes this schema-invalid, but it is
      // still an editable workflow the user should be able to clone.
      const invalidYaml = `name: Broken Workflow
description: Missing required fields
enabled: true`;
      const originalWorkflow = createMockWorkflow({
        name: 'Broken Workflow',
        yaml: invalidYaml,
        valid: false,
      });

      mockWorkflowsService.createWorkflow.mockImplementation((command) =>
        Promise.resolve({
          ...originalWorkflow,
          id: 'workflow-clone-invalid',
          name: 'Broken Workflow Copy',
          yaml: command.yaml,
          valid: false,
        })
      );

      await expect(
        api.cloneWorkflow(originalWorkflow, 'default', mockRequest)
      ).resolves.toBeDefined();

      const clonedYaml = mockWorkflowsService.createWorkflow.mock.calls[0][0].yaml;
      // Name is renamed while the rest of the (invalid) content is preserved.
      expect(clonedYaml).toContain('name: Broken Workflow Copy');
      expect(clonedYaml).toContain('description: Missing required fields');
    });

    it('passes an explicit name override so a clone of non-mapping YAML keeps the "Copy" name', async () => {
      // A scalar YAML root cannot receive a `name` key, so updateWorkflowYamlFields returns it
      // unchanged. Without the explicit override the clone would collapse to "Untitled workflow"
      // instead of "<name> Copy".
      const originalWorkflow = createMockWorkflow({
        name: 'Original',
        yaml: 'not-a-workflow',
        valid: false,
      });

      mockWorkflowsService.createWorkflow.mockImplementation((command) =>
        Promise.resolve({
          ...originalWorkflow,
          id: 'workflow-clone-scalar',
          name: 'Original Copy',
          yaml: command.yaml,
          valid: false,
        })
      );

      await api.cloneWorkflow(originalWorkflow, 'default', mockRequest);

      expect(mockWorkflowsService.createWorkflow).toHaveBeenCalledWith(
        // YAML is unchanged because it has no mapping root to receive `name`.
        { yaml: 'not-a-workflow' },
        'default',
        mockRequest,
        { nameFallback: 'Original Copy' }
      );
    });

    it('should not call getWorkflowZodSchema when cloning', async () => {
      const originalWorkflow = createMockWorkflow();
      mockWorkflowsService.createWorkflow.mockResolvedValue(originalWorkflow);

      await api.cloneWorkflow(originalWorkflow, 'default', mockRequest);

      expect(mockWorkflowsService.getWorkflowZodSchema).not.toHaveBeenCalled();
    });

    it('should handle workflow creation errors', async () => {
      const originalWorkflow = createMockWorkflow();
      const creationError = new Error('Failed to create workflow');

      mockWorkflowsService.createWorkflow.mockRejectedValue(creationError);

      await expect(api.cloneWorkflow(originalWorkflow, 'default', mockRequest)).rejects.toThrow(
        'Failed to create workflow'
      );

      expect(mockWorkflowsService.createWorkflow).toHaveBeenCalled();
    });

    it('should work with different space contexts', async () => {
      const originalWorkflow = createMockWorkflow();
      const spaceId = 'custom-space';

      mockWorkflowsService.createWorkflow.mockResolvedValue({
        ...originalWorkflow,
        id: 'workflow-clone-789',
        name: 'Original Workflow Copy',
      });

      await api.cloneWorkflow(originalWorkflow, spaceId, mockRequest);

      expect(mockWorkflowsService.createWorkflow).toHaveBeenCalledWith(
        expect.any(Object),
        spaceId,
        mockRequest,
        { nameFallback: 'Original Workflow Copy' }
      );
    });
  });

  describe('testWorkflow', () => {
    const mockWorkflowYaml = `name: Test Workflow
enabled: true
trigger:
  schedule:
    cron: "0 0 * * *"
steps:
  - name: step1
    action: test
    config: {}`;

    const mockWorkflowDetailDto: WorkflowDetailDto = {
      id: 'existing-workflow-id',
      name: 'Existing Workflow',
      yaml: mockWorkflowYaml,
      enabled: true,
      definition: {
        name: 'Existing Workflow',
        enabled: true,
        version: '1',
        triggers: [
          {
            type: 'scheduled',
            with: {
              every: '0 0 * * *',
            },
          },
        ],
        steps: [
          {
            name: 'step1',
            type: 'test',
          },
        ],
      },
      createdBy: 'test-user',
      lastUpdatedBy: 'test-user',
      valid: true,
      createdAt: '2023-01-01T00:00:00.000Z',
      lastUpdatedAt: '2023-01-01T00:00:00.000Z',
    };

    const parsedMockWorkflow = {
      name: 'Test Workflow',
      enabled: true,
      steps: [
        {
          name: 'step1',
          action: 'test',
          config: {},
        },
      ],
    };

    beforeEach(() => {
      mockWorkflowsService.validateWorkflow.mockResolvedValue({
        valid: true,
        diagnostics: [],
        parsedWorkflow: parsedMockWorkflow as any,
      });
    });

    const spaceId = 'default';
    const inputs = {
      event: { type: 'test-event' },
      param1: 'value1',
    };

    describe('when testing with workflowYaml parameter', () => {
      it('should successfully test workflow with valid YAML', async () => {
        const result = await api.testWorkflow({
          workflowYaml: mockWorkflowYaml,
          inputs,
          spaceId,
          request: mockRequest,
        });

        expect(result).toBe('test-exec-id');
        expect(mockWorkflowsService.validateWorkflow).toHaveBeenCalledWith(
          mockWorkflowYaml,
          spaceId,
          mockRequest,
          { includeVariableRules: false, includeEsqlRules: false, isManaged: false }
        );
        const engine = await mockWorkflowsService.getWorkflowsExecutionEngine();
        expect(engine.executeWorkflow).toHaveBeenCalledWith(
          expect.objectContaining({
            id: 'internal-test-workflow',
            name: 'Test Workflow',
            enabled: true,
            yaml: mockWorkflowYaml,
            isTestRun: true,
          }),
          {
            event: { type: 'test-event' },
            spaceId,
            inputs: { param1: 'value1' },
            isUserInteractive: true,
          },
          mockRequest
        );
        expect(mockWorkflowsExecutionEngine.executeWorkflow.mock.calls[0][0]).not.toHaveProperty(
          'workflowUid'
        );
      });

      it('should throw error when YAML validation fails', async () => {
        mockWorkflowsService.validateWorkflow.mockResolvedValue({
          valid: false,
          diagnostics: [
            {
              severity: 'error',
              message: 'Invalid YAML',
              source: 'schema',
              ruleId: 'schemaViolation',
            },
          ],
        });

        await expect(
          api.testWorkflow({
            workflowYaml: 'invalid: yaml: content',
            inputs,
            spaceId,
            request: mockRequest,
          })
        ).rejects.toThrow();

        const engine = await mockWorkflowsService.getWorkflowsExecutionEngine();
        expect(engine.executeWorkflow).not.toHaveBeenCalled();
      });

      it('refuses a delegated-identity-only workflow before creating a test execution', async () => {
        // The detail editor's Run button tests unsaved drafts through this path; a draft
        // whose every path inherits would hold the same concurrency slot and fail the
        // same way a saved manual run does.
        mockWorkflowsService.validateWorkflow.mockResolvedValue({
          valid: true,
          diagnostics: [],
          parsedWorkflow: {
            name: 'Delegated draft',
            enabled: true,
            steps: [
              {
                name: 'child',
                type: 'workflow.execute',
                with: { 'workflow-id': 'child', 'run-as-mode': 'inherit' },
              },
            ],
          } as any,
        });

        await expect(
          api.testWorkflow({
            workflowYaml: 'name: Delegated draft',
            inputs,
            spaceId,
            request: mockRequest,
          })
        ).rejects.toBeInstanceOf(WorkflowRequiresDelegatedIdentityError);

        const engine = await mockWorkflowsService.getWorkflowsExecutionEngine();
        expect(engine.executeWorkflow).not.toHaveBeenCalled();
      });

      it('should separate event from manual inputs when executing workflow', async () => {
        const complexInputs = {
          event: { type: 'test-event', data: { foo: 'bar' } },
          param1: 'value1',
          param2: 'value2',
        };

        await api.testWorkflow({
          workflowYaml: mockWorkflowYaml,
          inputs: complexInputs,
          spaceId,
          request: mockRequest,
        });

        const engine = await mockWorkflowsService.getWorkflowsExecutionEngine();
        expect(engine.executeWorkflow).toHaveBeenCalledWith(
          expect.any(Object),
          {
            event: { type: 'test-event', data: { foo: 'bar' } },
            spaceId,
            inputs: {
              param1: 'value1',
              param2: 'value2',
            },
            isUserInteractive: true,
          },
          mockRequest
        );
      });
    });

    describe('when testing with workflowId parameter', () => {
      it('passes the saved Initiator definition or the edited draft and the tester’s request', async () => {
        const definition = {
          version: '1' as const,
          name: 'Saved workflow',
          enabled: true,
          triggers: [],
          steps: [],
          settings: { run_as: 'initiator' },
        };
        const yaml = `${mockWorkflowYaml}\nsettings:\n  run_as: initiator`;
        const workflowId = mockWorkflowDetailDto.id;
        Object.assign(mockWorkflowsService, { runAsModesEnabled: true });
        mockWorkflowsService.getWorkflow.mockResolvedValue({
          ...mockWorkflowDetailDto,
          yaml,
          definition,
        });
        const draft = { ...definition, name: 'Draft' };
        mockWorkflowsService.validateWorkflow.mockResolvedValue({
          valid: true,
          diagnostics: [],
          parsedWorkflow: draft,
        });
        const params = { workflowId, inputs, spaceId, request: mockRequest };
        await api.testWorkflow(params);
        expect(mockWorkflowsExecutionEngine.executeWorkflow).toHaveBeenCalledWith(
          expect.objectContaining({
            definition,
            isTestRun: true,
            isEphemeral: false,
          }),
          expect.anything(),
          mockRequest
        );
        const workflowYaml = `${yaml}\n# edit`;
        await api.testWorkflow({ ...params, workflowYaml });
        const expectedDraft = expect.objectContaining({
          definition: draft,
          isTestRun: true,
          isEphemeral: true,
        });
        expect(mockWorkflowsExecutionEngine.executeWorkflow).toHaveBeenLastCalledWith(
          expectedDraft,
          expect.anything(),
          mockRequest
        );
        mockWorkflowsExecutionEngine.executeWorkflowStep.mockResolvedValueOnce({
          workflowExecutionId: 'test-step',
        });
        await api.testStep(
          workflowYaml,
          'step-one',
          workflowId,
          undefined,
          {},
          spaceId,
          mockRequest
        );
        expect(mockWorkflowsExecutionEngine.executeWorkflowStep).toHaveBeenCalledWith(
          expectedDraft,
          'step-one',
          undefined,
          {},
          mockRequest
        );
      });

      describe('Run as owner', () => {
        const definition = {
          version: '1',
          name: 'Saved workflow',
          enabled: true,
          triggers: [],
          steps: [],
          settings: { run_as: 'owner' },
        } as const;
        const yaml = `${mockWorkflowYaml}\nsettings:\n  run_as: owner`;
        const params = {
          workflowId: mockWorkflowDetailDto.id,
          inputs,
          spaceId,
        };
        beforeEach(() => {
          Object.assign(mockWorkflowsService, { runAsModesEnabled: true });
          const saved = { ...definition, triggers: [], steps: [] };
          mockWorkflowsService.getWorkflow.mockResolvedValue({
            ...mockWorkflowDetailDto,
            yaml,
            definition: saved,
          });
          mockWorkflowsService.validateWorkflow.mockResolvedValue({
            valid: true,
            diagnostics: [],
            parsedWorkflow: { ...saved, name: 'Parsed workflow' },
          });
        });

        it.each([undefined, yaml])(
          'executes the stored definition for saved YAML: %s',
          async (workflowYaml) => {
            await api.testWorkflow({
              ...params,
              request: mockRequest,
              workflowYaml,
            });
            expect(mockWorkflowsExecutionEngine.executeWorkflow).toHaveBeenCalledWith(
              expect.objectContaining({
                definition,
                isTestRun: true,
                isEphemeral: false,
              }),
              expect.anything(),
              mockRequest
            );
          }
        );

        it.each([{ workflowYaml: `${yaml}\n# draft` }, { debug: { enabled: true } }])(
          'refuses draft or debug overrides: %j',
          async (overrides) => {
            await expect(
              api.testWorkflow({ ...params, request: mockRequest, ...overrides })
            ).rejects.toThrow('latest saved workflow');
            expect(mockWorkflowsExecutionEngine.executeWorkflow).not.toHaveBeenCalled();
          }
        );
      });

      it.each([
        { workflowYaml: undefined, debug: undefined, permission: 'execute', isEphemeral: false },
        { workflowYaml: mockWorkflowYaml, debug: undefined, permission: 'edit', isEphemeral: true },
        {
          workflowYaml: undefined,
          debug: { enabled: true },
          permission: 'edit',
          isEphemeral: false,
        },
      ])(
        'requires $permission for isEphemeral=$isEphemeral and debug=$debug',
        async ({ workflowYaml, debug, permission, isEphemeral }) => {
          const privateWorkflow: WorkflowDetailDto = {
            ...mockWorkflowDetailDto,
            access_control: { access_mode: 'private', entries: [] },
          };
          mockWorkflowsService.getWorkflow.mockResolvedValue(privateWorkflow);

          await api.testWorkflow({
            workflowId: mockWorkflowDetailDto.id,
            workflowYaml,
            inputs,
            spaceId,
            request: mockRequest,
            debug,
          });

          const access = await mockWorkflowsService.getAccessControl();
          expect(access.assertAccess).toHaveBeenCalledWith(
            privateWorkflow,
            permission,
            mockRequest,
            { allowAdminOverride: false }
          );
          expect(mockWorkflowsExecutionEngine.executeWorkflow).toHaveBeenCalledWith(
            expect.objectContaining({ yaml: mockWorkflowYaml, isTestRun: true, isEphemeral }),
            debug ? expect.objectContaining({ debug }) : expect.not.objectContaining({ debug }),
            mockRequest
          );
        }
      );

      it.each(['owner', 'initiator', 'account-a'])(
        'refuses a draft that removes %s in workflow and step tests',
        async (runAs) => {
          mockWorkflowsService.getWorkflow.mockResolvedValue({
            ...mockWorkflowDetailDto,
            definition: null,
            yaml: `${mockWorkflowYaml}\nsettings:\n  run_as: ${runAs}`,
          });
          const workflowId = mockWorkflowDetailDto.id;
          await expect(
            api.testWorkflow({
              workflowId,
              workflowYaml: mockWorkflowYaml,
              inputs,
              spaceId,
              request: mockRequest,
            })
          ).rejects.toThrow('Save the Run as change');
          await expect(
            api.testStep(
              mockWorkflowYaml,
              'step-one',
              workflowId,
              undefined,
              {},
              spaceId,
              mockRequest
            )
          ).rejects.toThrow('Save the Run as change');
          expect(mockWorkflowsExecutionEngine.executeWorkflow).not.toHaveBeenCalled();
          expect(mockWorkflowsExecutionEngine.executeWorkflowStep).not.toHaveBeenCalled();
        }
      );

      it('resolves stored owner Run as for an unparseable saved draft in workflow and step tests', async () => {
        Object.defineProperty(mockWorkflowsService, 'runAsModesEnabled', {
          value: true,
          configurable: true,
        });
        mockWorkflowsService.getWorkflow.mockResolvedValue({
          ...mockWorkflowDetailDto,
          definition: null,
          yaml: 'name: broken\nsettings: [',
        });
        mockWorkflowsService.getSavedWorkflowRunAs = jest.fn().mockResolvedValue('owner');
        const workflowId = mockWorkflowDetailDto.id;

        await expect(
          api.testWorkflow({
            workflowId,
            workflowYaml: mockWorkflowYaml,
            inputs,
            spaceId,
            request: mockRequest,
          })
        ).rejects.toThrow('Save the Run as change');
        await expect(
          api.testStep(
            mockWorkflowYaml,
            'step-one',
            workflowId,
            undefined,
            {},
            spaceId,
            mockRequest
          )
        ).rejects.toThrow('Save the Run as change');

        mockWorkflowsService.validateWorkflow.mockResolvedValue({
          valid: true,
          diagnostics: [],
          parsedWorkflow: { ...parsedMockWorkflow, settings: { run_as: 'owner' } } as any,
        });
        await expect(
          api.testWorkflow({
            workflowId,
            workflowYaml: `${mockWorkflowYaml}\nsettings:\n  run_as: owner`,
            inputs,
            spaceId,
            request: mockRequest,
          })
        ).rejects.toThrow('latest saved workflow');
        await expect(
          api.testStep(
            `${mockWorkflowYaml}\nsettings:\n  run_as: owner`,
            'step-one',
            workflowId,
            undefined,
            {},
            spaceId,
            mockRequest
          )
        ).rejects.toThrow('full workflow test');
        expect(mockWorkflowsExecutionEngine.executeWorkflow).not.toHaveBeenCalled();
        expect(mockWorkflowsExecutionEngine.executeWorkflowStep).not.toHaveBeenCalled();
      });

      it('blocks unsaved Run as mode drafts but lets unsaved service-account drafts reach execution', async () => {
        Object.defineProperty(mockWorkflowsService, 'runAsModesEnabled', {
          value: true,
          configurable: true,
        });
        mockWorkflowsService.validateWorkflow.mockResolvedValueOnce({
          valid: true,
          diagnostics: [],
          parsedWorkflow: { ...parsedMockWorkflow, settings: { run_as: 'owner' } } as any,
        });
        await expect(
          api.testWorkflow({
            workflowYaml: `${mockWorkflowYaml}\nsettings:\n  run_as: owner`,
            inputs,
            spaceId,
            request: mockRequest,
          })
        ).rejects.toThrow('Save the Run as change before testing this workflow.');

        mockWorkflowsService.validateWorkflow.mockResolvedValueOnce({
          valid: true,
          diagnostics: [],
          parsedWorkflow: { ...parsedMockWorkflow, settings: { run_as: 'account-a' } } as any,
        });
        await expect(
          api.testWorkflow({
            workflowYaml: `${mockWorkflowYaml}\nsettings:\n  run_as: account-a`,
            inputs,
            spaceId,
            request: mockRequest,
          })
        ).resolves.toBe('test-exec-id');
      });

      it('requires manage_security to debug a service-account workflow', async () => {
        mockWorkflowsService.getWorkflow.mockResolvedValue(mockWorkflowDetailDto);
        mockWorkflowsService.validateWorkflow.mockResolvedValue({
          valid: true,
          diagnostics: [],
          parsedWorkflow: { ...parsedMockWorkflow, settings: { run_as: 'account-a' } } as any,
        });
        const scopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
        scopedClusterClient.asCurrentUser.security.hasPrivileges.mockResolvedValue({
          has_all_requested: false,
        } as Awaited<ReturnType<typeof scopedClusterClient.asCurrentUser.security.hasPrivileges>>);
        const elasticsearch = elasticsearchServiceMock.createStart();
        elasticsearch.client.asScoped.mockReturnValue(scopedClusterClient);
        mockWorkflowsService.getCoreStart = jest
          .fn()
          .mockResolvedValue({ ...coreMock.createStart(), elasticsearch });

        await expect(
          api.testWorkflow({
            workflowId: mockWorkflowDetailDto.id,
            inputs,
            spaceId,
            request: mockRequest,
            debug: { enabled: true },
          })
        ).rejects.toThrow('Modifying a service-account workflow requires manage_security.');
        expect(mockWorkflowsExecutionEngine.executeWorkflow).not.toHaveBeenCalled();
      });

      const changedWorkflowYaml = `${mockWorkflowYaml}\ndescription: changed`;

      it.each([
        {
          testCase: 'the stored YAML of a managed workflow',
          managed: true,
          workflowYaml: mockWorkflowYaml,
          isManaged: true,
        },
        {
          testCase: 'a managed workflow without YAML in the request',
          managed: true,
          workflowYaml: undefined,
          isManaged: true,
        },
        {
          testCase: 'other YAML with the id of a managed workflow',
          managed: true,
          workflowYaml: changedWorkflowYaml,
          isManaged: false,
        },
        {
          testCase: 'the stored YAML of a workflow that is not managed',
          managed: undefined,
          workflowYaml: mockWorkflowYaml,
          isManaged: false,
        },
      ])(
        'validates $testCase with isManaged=$isManaged',
        async ({ managed, workflowYaml, isManaged }) => {
          mockWorkflowsService.getWorkflow.mockResolvedValue({ ...mockWorkflowDetailDto, managed });

          await api.testWorkflow({
            workflowId: mockWorkflowDetailDto.id,
            workflowYaml,
            inputs,
            spaceId,
            request: mockRequest,
          });

          expect(mockWorkflowsService.validateWorkflow).toHaveBeenCalledWith(
            workflowYaml ?? mockWorkflowYaml,
            spaceId,
            mockRequest,
            { includeVariableRules: false, includeEsqlRules: false, isManaged }
          );
        }
      );

      it('should fetch workflow YAML by ID and execute it', async () => {
        mockWorkflowsService.getWorkflow.mockResolvedValue({
          ...mockWorkflowDetailDto,
          workflowUid: 'uid-current',
          managed: true,
          managedBy: 'workflowsExtensionsExample',
          originManagedWorkflowId: 'system-example-greeting',
          managedVersion: 3,
        });

        const result = await api.testWorkflow({
          workflowId: 'existing-workflow-id',
          inputs,
          spaceId,
          request: mockRequest,
        });

        expect(result).toBe('test-exec-id');
        expect(mockWorkflowsService.getWorkflow).toHaveBeenCalledWith(
          'existing-workflow-id',
          spaceId
        );
        const engine = await mockWorkflowsService.getWorkflowsExecutionEngine();
        expect(engine.executeWorkflow).toHaveBeenCalledWith(
          expect.objectContaining({
            id: 'existing-workflow-id',
            yaml: mockWorkflowYaml,
            workflowUid: 'uid-current',
            managed: true,
            managedBy: 'workflowsExtensionsExample',
            originManagedWorkflowId: 'system-example-greeting',
            managedVersion: 3,
          }),
          expect.any(Object),
          mockRequest
        );
      });

      it('should preserve managed metadata when testing provided YAML for a saved workflow', async () => {
        mockWorkflowsService.getWorkflow.mockResolvedValue({
          ...mockWorkflowDetailDto,
          workflowUid: 'uid-current',
          managed: true,
          managedBy: 'workflowsExtensionsExample',
          originManagedWorkflowId: 'system-example-greeting',
          managedVersion: 3,
        });

        await api.testWorkflow({
          workflowId: 'existing-workflow-id',
          workflowYaml: mockWorkflowYaml,
          inputs,
          spaceId,
          request: mockRequest,
        });

        const engine = await mockWorkflowsService.getWorkflowsExecutionEngine();
        expect(engine.executeWorkflow).toHaveBeenCalledWith(
          expect.objectContaining({
            id: 'existing-workflow-id',
            workflowUid: 'uid-current',
            managed: true,
            managedBy: 'workflowsExtensionsExample',
            originManagedWorkflowId: 'system-example-greeting',
            managedVersion: 3,
          }),
          expect.any(Object),
          mockRequest
        );
      });

      it('should throw WorkflowNotFoundError when workflow does not exist', async () => {
        mockWorkflowsService.getWorkflow.mockResolvedValue(null);

        await expect(
          api.testWorkflow({
            workflowId: 'non-existent-workflow-id',
            inputs,
            spaceId,
            request: mockRequest,
          })
        ).rejects.toThrow(WorkflowNotFoundError);

        expect(mockWorkflowsService.getWorkflow).toHaveBeenCalledWith(
          'non-existent-workflow-id',
          spaceId
        );
        const engine = await mockWorkflowsService.getWorkflowsExecutionEngine();
        expect(engine.executeWorkflow).not.toHaveBeenCalled();
      });

      it('should validate fetched workflow YAML', async () => {
        mockWorkflowsService.getWorkflow.mockResolvedValue({
          ...mockWorkflowDetailDto,
          yaml: 'invalid: yaml: content',
        });
        mockWorkflowsService.validateWorkflow.mockResolvedValue({
          valid: false,
          diagnostics: [
            {
              severity: 'error',
              message: 'Invalid YAML',
              source: 'schema',
              ruleId: 'schemaViolation',
            },
          ],
        });

        await expect(
          api.testWorkflow({
            workflowId: 'existing-workflow-id',
            inputs,
            spaceId,
            request: mockRequest,
          })
        ).rejects.toThrow();

        const engine = await mockWorkflowsService.getWorkflowsExecutionEngine();
        expect(engine.executeWorkflow).not.toHaveBeenCalled();
      });
    });

    describe('when missing required parameters', () => {
      it('should throw error when neither workflowId nor workflowYaml is provided', async () => {
        await expect(
          api.testWorkflow({
            inputs,
            spaceId,
            request: mockRequest,
          })
        ).rejects.toThrow('Either workflowId or workflowYaml must be provided');

        const engine = await mockWorkflowsService.getWorkflowsExecutionEngine();
        expect(engine.executeWorkflow).not.toHaveBeenCalled();
      });

      it('should handle empty workflowYaml as missing parameter', async () => {
        await expect(
          api.testWorkflow({
            workflowYaml: '',
            inputs,
            spaceId,
            request: mockRequest,
          })
        ).rejects.toThrow('Either workflowId or workflowYaml must be provided');
      });
    });

    describe('workflow execution configuration', () => {
      it('should set isTestRun flag to true', async () => {
        await api.testWorkflow({
          workflowYaml: mockWorkflowYaml,
          inputs,
          spaceId,
          request: mockRequest,
        });

        const engine = await mockWorkflowsService.getWorkflowsExecutionEngine();
        expect(engine.executeWorkflow).toHaveBeenCalledWith(
          expect.objectContaining({
            isTestRun: true,
          }),
          expect.any(Object),
          mockRequest
        );
      });

      it('should pass spaceId in execution context', async () => {
        const customSpaceId = 'custom-space';

        await api.testWorkflow({
          workflowYaml: mockWorkflowYaml,
          inputs,
          spaceId: customSpaceId,
          request: mockRequest,
        });

        const engine = await mockWorkflowsService.getWorkflowsExecutionEngine();
        expect(engine.executeWorkflow).toHaveBeenCalledWith(
          expect.any(Object),
          expect.objectContaining({
            spaceId: customSpaceId,
            isUserInteractive: true,
          }),
          mockRequest
        );
      });

      it('should pass request object to execution engine', async () => {
        await api.testWorkflow({
          workflowYaml: mockWorkflowYaml,
          inputs,
          spaceId,
          request: mockRequest,
        });

        const engine = await mockWorkflowsService.getWorkflowsExecutionEngine();
        expect(engine.executeWorkflow).toHaveBeenCalledWith(
          expect.any(Object),
          expect.any(Object),
          mockRequest
        );
      });

      it('should delegate validation to workflowsService.validateWorkflow', async () => {
        await api.testWorkflow({
          workflowYaml: mockWorkflowYaml,
          inputs,
          spaceId,
          request: mockRequest,
        });

        expect(mockWorkflowsService.validateWorkflow).toHaveBeenCalledWith(
          mockWorkflowYaml,
          spaceId,
          mockRequest,
          { includeVariableRules: false, includeEsqlRules: false, isManaged: false }
        );
      });

      it.each(['owner', 'initiator'] as const)(
        'refuses settings.run_as: %s before validating, debug auth checks, or executing',
        async (mode) => {
          const runAsYaml = `name: Run as test\nsettings:\n  run_as: ${mode}\ntriggers:\n  - type: manual\nsteps:\n  - name: s\n    type: console\n    with:\n      message: hi`;

          await expect(
            api.testWorkflow({
              workflowYaml: runAsYaml,
              inputs,
              debug: { enabled: true },
              spaceId,
              request: mockRequest,
            })
          ).rejects.toThrow(new InvalidYamlSchemaError(getRunAsModeUnavailableMessage(mode)));

          expect(mockWorkflowsService.validateWorkflow).not.toHaveBeenCalled();
          expect(mockWorkflowsExecutionEngine.executeWorkflow).not.toHaveBeenCalled();
        }
      );
    });
  });

  describe('testStep', () => {
    it('should use the reserved internal ID when testing an unsaved workflow step', async () => {
      mockWorkflowsService.validateWorkflow.mockResolvedValue({
        valid: true,
        diagnostics: [],
        parsedWorkflow: {
          version: '1',
          name: 'Test Workflow',
          enabled: true,
          triggers: [{ type: 'manual' }],
          steps: [{ name: 'step1', type: 'console' }],
        },
      });
      mockWorkflowsExecutionEngine.executeWorkflowStep.mockResolvedValue({
        workflowExecutionId: 'test-step-exec-id',
      });

      const result = await api.testStep(
        'name: Test Workflow',
        'step1',
        undefined,
        undefined,
        {},
        'default',
        mockRequest
      );

      expect(result).toBe('test-step-exec-id');
      expect(mockWorkflowsService.validateWorkflow).toHaveBeenCalledWith(
        'name: Test Workflow',
        'default',
        mockRequest,
        { includeVariableRules: false, includeEsqlRules: false, isManaged: false }
      );
      expect(mockWorkflowsExecutionEngine.executeWorkflowStep).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'internal-test-workflow',
          isTestRun: true,
          isEphemeral: true,
        }),
        'step1',
        undefined,
        {},
        mockRequest
      );
      expect(mockWorkflowsExecutionEngine.executeWorkflowStep.mock.calls[0][0]).not.toHaveProperty(
        'workflowUid'
      );
    });

    it('links a step test of a saved workflow to that document', async () => {
      mockWorkflowsService.validateWorkflow.mockResolvedValue({
        valid: true,
        diagnostics: [],
        parsedWorkflow: {
          version: '1',
          name: 'Test Workflow',
          enabled: true,
          triggers: [{ type: 'manual' }],
          steps: [{ name: 'step1', type: 'console' }],
        },
      });
      mockWorkflowsService.getWorkflow.mockResolvedValue({
        id: 'existing-workflow-id',
        workflowUid: 'uid-current',
      } as WorkflowDetailDto);
      mockWorkflowsExecutionEngine.executeWorkflowStep.mockResolvedValue({
        workflowExecutionId: 'test-step-exec-id',
      });

      await api.testStep(
        'name: Test Workflow',
        'step1',
        'existing-workflow-id',
        undefined,
        {},
        'default',
        mockRequest
      );

      expect(mockWorkflowsExecutionEngine.executeWorkflowStep).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'existing-workflow-id',
          workflowUid: 'uid-current',
          isTestRun: true,
        }),
        'step1',
        undefined,
        {},
        mockRequest
      );
    });

    it.each([
      {
        testCase: 'the stored YAML of a managed workflow',
        yaml: 'name: Test Workflow',
        isManaged: true,
      },
      {
        testCase: 'other YAML with the id of a managed workflow',
        yaml: 'name: Changed Workflow',
        isManaged: false,
      },
    ])('validates $testCase with isManaged=$isManaged', async ({ yaml, isManaged }) => {
      mockWorkflowsService.validateWorkflow.mockResolvedValue({
        valid: true,
        diagnostics: [],
        parsedWorkflow: {
          version: '1',
          name: 'Test Workflow',
          enabled: true,
          triggers: [{ type: 'manual' }],
          steps: [{ name: 'step1', type: 'console' }],
        },
      });
      mockWorkflowsService.getWorkflow.mockResolvedValue({
        id: 'existing-workflow-id',
        yaml: 'name: Test Workflow',
        managed: true,
      } as WorkflowDetailDto);
      mockWorkflowsExecutionEngine.executeWorkflowStep.mockResolvedValue({
        workflowExecutionId: 'test-step-exec-id',
      });

      await api.testStep(
        yaml,
        'step1',
        'existing-workflow-id',
        undefined,
        {},
        'default',
        mockRequest
      );

      expect(mockWorkflowsService.validateWorkflow).toHaveBeenCalledWith(
        yaml,
        'default',
        mockRequest,
        { includeVariableRules: false, includeEsqlRules: false, isManaged }
      );
    });

    it.each(['owner', 'initiator'] as const)(
      'refuses settings.run_as: %s before validating or executing a step',
      async (mode) => {
        const runAsYaml = `name: Run as step\nsettings:\n  run_as: ${mode}\ntriggers:\n  - type: manual\nsteps:\n  - name: step1\n    type: console`;

        await expect(
          api.testStep(runAsYaml, 'step1', undefined, undefined, {}, 'default', mockRequest)
        ).rejects.toThrow(new InvalidYamlSchemaError(getRunAsModeUnavailableMessage(mode)));

        expect(mockWorkflowsService.validateWorkflow).not.toHaveBeenCalled();
        expect(mockWorkflowsExecutionEngine.executeWorkflowStep).not.toHaveBeenCalled();
      }
    );
  });

  describe('loadAlertDocuments', () => {
    const index = '.alerts-security.alerts-default';
    let elasticsearch: ReturnType<typeof elasticsearchServiceMock.createStart>;
    let scopedClusterClient: ReturnType<typeof elasticsearchServiceMock.createScopedClusterClient>;

    beforeEach(() => {
      scopedClusterClient = elasticsearchServiceMock.createScopedClusterClient();
      scopedClusterClient.asCurrentUser.search.mockResponseOnce({
        took: 1,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        hits: { hits: [{ _id: 'a1', _index: index, _source: { 'kibana.alert.uuid': 'a1' } }] },
      });
      elasticsearch = elasticsearchServiceMock.createStart();
      elasticsearch.client.asScoped.mockReturnValue(scopedClusterClient);
      mockWorkflowsService.getCoreStart = jest
        .fn()
        .mockResolvedValue({ ...coreMock.createStart(), elasticsearch });
    });

    it('reads as the user behind the request and formats with the registered rule types', async () => {
      const formatAlert = jest.fn((alert: Record<string, unknown>) => ({ ...alert, signal: {} }));
      mockWorkflowsService.getPluginsStart = jest.fn().mockResolvedValue({
        alerting: { listTypes: () => new Map([[QUERY_RULE_TYPE_ID, { alerts: { formatAlert } }]]) },
      });

      const result = await api.loadAlertDocuments({
        alerts: { ids: ['a1'], index },
        request: mockRequest,
      });

      expect(elasticsearch.client.asScoped).toHaveBeenCalledWith(mockRequest);
      expect(scopedClusterClient.asCurrentUser.search).toHaveBeenCalledTimes(1);
      expect(formatAlert).toHaveBeenCalledTimes(1);
      expect(result).toEqual({
        alerts: [{ _id: 'a1', _index: index, kibana: { alert: { uuid: 'a1' } }, signal: {} }],
        missingIds: [],
      });
    });

    it('loads unformatted documents when the alerting plugin is unavailable', async () => {
      mockWorkflowsService.getPluginsStart = jest.fn().mockResolvedValue({});

      const result = await api.loadAlertDocuments({
        alerts: { ids: ['a1'], index },
        request: mockRequest,
      });

      expect(result.alerts).toEqual([
        { _id: 'a1', _index: index, kibana: { alert: { uuid: 'a1' } } },
      ]);
    });
  });

  describe('runWorkflowWithAlertPreprocessing', () => {
    it('preprocesses alert inputs with the request context before starting the workflow', async () => {
      const workflow = {
        id: 'workflow-123',
        name: 'Test workflow',
        enabled: true,
        definition: {
          version: '1',
          name: 'Test workflow',
          enabled: true,
          triggers: [{ type: 'manual' }],
          steps: [],
        },
        yaml: 'name: Test workflow',
      } as WorkflowExecutionEngineModel;
      const inputs = {
        event: {
          triggerType: 'alert',
          alertIds: [{ _id: 'alert-1', _index: '.alerts' }],
        },
      };
      const processedInputs = {
        event: { triggerType: 'alert', alerts: [{ id: 'alert-1' }] },
        investigation: 'case-1',
      };
      const context = {} as AlertPreprocessingContext;
      const metadata = { caseIds: ['case-1'] };
      mockPreprocessTriggerInputs.mockResolvedValue(processedInputs);

      await expect(
        api.runWorkflowWithAlertPreprocessing({
          workflow,
          spaceId: 'default',
          inputs,
          request: mockRequest,
          preprocessingContext: context,
          metadata,
        })
      ).resolves.toEqual({
        workflowExecutionId: 'test-exec-id',
      });

      expect(mockPreprocessTriggerInputs).toHaveBeenCalledWith(inputs, context, 'default', logger, [
        'alertIds',
        'documentIds',
      ]);
      expect(mockWorkflowsExecutionEngine.executeWorkflow).toHaveBeenCalledWith(
        workflow,
        {
          event: processedInputs.event,
          spaceId: 'default',
          inputs: { investigation: 'case-1' },
          triggeredBy: undefined,
          metadata,
          isUserInteractive: true,
        },
        mockRequest
      );
    });

    it('expands only the selection kinds the caller allows', async () => {
      const workflow = {
        id: 'workflow-123',
        name: 'Test workflow',
        enabled: true,
        definition: {
          version: '1',
          name: 'Test workflow',
          enabled: true,
          triggers: [{ type: 'manual' }],
          steps: [],
        },
        yaml: 'name: Test workflow',
      } as WorkflowExecutionEngineModel;
      const inputs = { event: { triggerType: 'alert' } };
      const context = {} as AlertPreprocessingContext;

      await api.runWorkflowWithAlertPreprocessing({
        workflow,
        spaceId: 'default',
        inputs,
        request: mockRequest,
        preprocessingContext: context,
        expandSelections: ['alertIds'],
      });

      expect(mockPreprocessTriggerInputs).toHaveBeenCalledWith(inputs, context, 'default', logger, [
        'alertIds',
      ]);
    });

    it('merges eventOverrides into event after preprocessing so caller-owned fields survive event replacement', async () => {
      const workflow = {
        id: 'workflow-123',
        name: 'Test workflow',
        enabled: true,
        definition: {
          version: '1',
          name: 'Test workflow',
          enabled: true,
          triggers: [{ type: 'manual' }],
          steps: [],
        },
        yaml: 'name: Test workflow',
      } as WorkflowExecutionEngineModel;
      const inputs = {
        event: {
          triggerType: 'alert',
          alertIds: [{ _id: 'alert-1', _index: '.alerts' }],
        },
      };
      // Preprocessing replaces the whole event — caseIds would be lost without overrides.
      const processedInputs = {
        event: { triggerType: 'alert', alerts: [{ id: 'alert-1' }] },
      };
      const context = {} as AlertPreprocessingContext;
      const eventOverrides = { caseIds: ['case-1'] };
      mockPreprocessTriggerInputs.mockResolvedValue(processedInputs);

      const result = await api.runWorkflowWithAlertPreprocessing({
        workflow,
        spaceId: 'default',
        inputs,
        request: mockRequest,
        preprocessingContext: context,
        eventOverrides,
      });

      // The engine receives the merged event (processedInputs.event + eventOverrides),
      // not the bare preprocessed one — caseIds must survive the event replacement.
      expect(mockWorkflowsExecutionEngine.executeWorkflow).toHaveBeenCalledWith(
        workflow,
        expect.objectContaining({
          event: { triggerType: 'alert', alerts: [{ id: 'alert-1' }], caseIds: ['case-1'] },
        }),
        mockRequest
      );
      expect(result).toEqual({ workflowExecutionId: 'test-exec-id' });
    });

    it('refuses to run a workflow whose every path inherits a parent service account', async () => {
      // Regression (elastic/kibana#297266): the managed Attack Discovery runner. It must be
      // refused before any execution is created — a doomed run cancels the scheduled one.
      const workflow = {
        id: 'system-security-attack-discovery-worker',
        name: 'Attack Discovery Runner',
        enabled: true,
        definition: {
          version: '1',
          name: 'Attack Discovery Runner',
          enabled: true,
          triggers: [{ type: 'manual' }],
          steps: [
            {
              name: 'run_generation',
              type: 'workflow.execute',
              with: {
                'workflow-id': 'system-security-attack-discovery-batched-generation',
                'run-as-mode': 'inherit',
              },
            },
          ],
        },
        yaml: 'name: Attack Discovery Runner',
      } as WorkflowExecutionEngineModel;

      const error = await api
        .runWorkflowWithAlertPreprocessing({
          workflow,
          spaceId: 'default',
          inputs: {},
          request: mockRequest,
          preprocessingContext: {} as AlertPreprocessingContext,
        })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(WorkflowRequiresDelegatedIdentityError);
      expect(error).toBeInstanceOf(WorkflowForbiddenError);
      expect((error as Error).message).toMatch(
        /delegates its execution identity to a parent workflow/
      );
      expect(mockWorkflowsExecutionEngine.executeWorkflow).not.toHaveBeenCalled();
    });

    it('does not refuse a workflow whose only inherit is conditional, even on the Run path', async () => {
      // The gate inside runWorkflow only refuses workflows that always need delegation.
      // A conditional inherit may never execute standalone.
      const conditionalInheritDefinition = {
        version: '1',
        name: 'Conditionally delegating',
        enabled: true,
        triggers: [{ type: 'manual' }],
        steps: [
          {
            name: 'route',
            type: 'if',
            condition: 'true',
            steps: [
              {
                name: 'child',
                type: 'workflow.execute',
                with: { 'workflow-id': 'child', 'run-as-mode': 'inherit' },
              },
            ],
            else: [],
          },
        ],
      } as unknown as NonNullable<WorkflowExecutionEngineModel['definition']>;
      const workflow = {
        id: 'conditionally-delegating',
        name: 'Conditionally delegating',
        enabled: true,
        definition: conditionalInheritDefinition,
        yaml: 'name: Conditionally delegating',
      } as WorkflowExecutionEngineModel;
      mockPreprocessTriggerInputs.mockResolvedValue({});

      await api.runWorkflowWithAlertPreprocessing({
        workflow,
        spaceId: 'default',
        inputs: {},
        request: mockRequest,
        preprocessingContext: {} as AlertPreprocessingContext,
      });

      expect(mockWorkflowsExecutionEngine.executeWorkflow).toHaveBeenCalledTimes(1);
    });
  });

  describe('executeWorkflow', () => {
    const workflowDefinition = {
      version: '1' as const,
      name: 'Test Workflow',
      enabled: true,
      triggers: [{ type: 'manual' as const }],
      steps: [],
    };
    const workflowExecution = {
      id: 'test-exec-id',
      workflowId: 'workflow-123',
      status: 'completed',
      isTestRun: false,
      startedAt: '2025-01-01T00:00:00.000Z',
      finishedAt: '2025-01-01T00:00:01.000Z',
      workflowDefinition,
      stepExecutions: [],
      duration: 1000,
      error: null,
      yaml: 'name: Test Workflow',
    };

    beforeEach(() => {
      jest.useFakeTimers();
      mockWorkflowsService.getWorkflowExecution.mockResolvedValue(workflowExecution as any);
      mockWorkflowsService.validateWorkflow.mockResolvedValue({
        valid: true,
        diagnostics: [],
        parsedWorkflow: workflowDefinition as any,
      });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    const runWithTimers = async <T>(promise: Promise<T>): Promise<T> => {
      await jest.advanceTimersByTimeAsync(10_000);
      return promise;
    };

    it.each(['owner', 'initiator'] as const)(
      'refuses inline YAML with settings.run_as: %s before validating or executing',
      async (mode) => {
        const runAsYaml = `name: Inline run as\nsettings:\n  run_as: ${mode}\ntriggers:\n  - type: manual\nsteps: []`;

        await expect(
          api.executeWorkflow({
            yaml: runAsYaml,
            inputs: {},
            spaceId: 'default',
            request: mockRequest,
            waitForCompletion: false,
          })
        ).rejects.toThrow(new InvalidYamlSchemaError(getRunAsModeUnavailableMessage(mode)));

        expect(mockWorkflowsService.validateWorkflow).not.toHaveBeenCalled();
        expect(mockWorkflowsExecutionEngine.executeWorkflow).not.toHaveBeenCalled();
      }
    );

    it('executes a saved workflow by id and returns the execution document', async () => {
      mockWorkflowsService.getWorkflow.mockResolvedValue({
        id: 'workflow-123',
        name: 'Test Workflow',
        enabled: true,
        valid: true,
        yaml: 'name: Test Workflow',
        definition: workflowDefinition,
      } as any);

      const result = await runWithTimers(
        api.executeWorkflow({
          workflowId: 'workflow-123',
          inputs: { foo: 'bar' },
          spaceId: 'default',
          request: mockRequest,
          waitForCompletion: false,
          metadata: { agent_id: 'agent-1' },
        })
      );

      expect(result).toEqual({
        workflowExecutionId: 'test-exec-id',
        execution: workflowExecution,
      });
      expect(mockWorkflowsService.getWorkflow).toHaveBeenCalledWith('workflow-123', 'default');
      const [workflowArg] = mockWorkflowsExecutionEngine.executeWorkflow.mock.calls[0];
      expect(workflowArg).toEqual(
        expect.objectContaining({
          id: 'workflow-123',
        })
      );
      expect(workflowArg).not.toHaveProperty('isEphemeral');
      expect(mockWorkflowsExecutionEngine.executeWorkflow).toHaveBeenCalledWith(
        expect.any(Object),
        {
          event: undefined,
          spaceId: 'default',
          inputs: { foo: 'bar' },
          triggeredBy: undefined,
          metadata: { agent_id: 'agent-1' },
        },
        mockRequest
      );
      expect(mockWorkflowsExecutionEngine.executeWorkflow.mock.calls[0][1]).not.toHaveProperty(
        'isUserInteractive'
      );
      expect(mockWorkflowsService.getWorkflowExecution).toHaveBeenCalledWith(
        'test-exec-id',
        'default',
        { includeOutput: true }
      );
    });

    it('runs a workflow whose only inherit is conditional (server-side caller, not gated)', async () => {
      // Regression (Libra P2): shape of the proposals `system-create-proposal` workflow —
      // an `inherit` step in if/else inside a while loop. A standalone run may complete
      // without ever executing it, so the predicate never refuses it — including on the
      // `executeWorkflow` path, where the gate inside `runWorkflow` now also applies.
      const definition = {
        version: '1' as const,
        name: 'Create proposal shape',
        enabled: true,
        triggers: [{ type: 'manual' as const }],
        steps: [
          {
            name: 'decision_loop',
            type: 'while',
            condition: 'true',
            steps: [
              {
                name: 'approve_with_action',
                type: 'if',
                condition: 'true',
                steps: [
                  {
                    name: 'execute_by_approval_mode',
                    type: 'if',
                    condition: 'true',
                    steps: [],
                    else: [
                      {
                        name: 'execute_as_worker',
                        type: 'workflow.execute',
                        with: { 'workflow-id': 'worker', 'run-as-mode': 'inherit' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      };
      mockWorkflowsService.getWorkflow.mockResolvedValue({
        id: 'system-create-proposal',
        name: 'Create proposal shape',
        enabled: true,
        valid: true,
        yaml: 'name: Create proposal shape',
        definition,
      } as any);

      // Capture rejection immediately so a regression fails the assertion below instead of
      // surfacing as an unhandled rejection while fake timers advance.
      const outcome = await runWithTimers(
        api
          .executeWorkflow({
            workflowId: 'system-create-proposal',
            inputs: {},
            spaceId: 'default',
            request: mockRequest,
            waitForCompletion: false,
          })
          .catch((e: unknown) => e)
      );

      expect(outcome).not.toBeInstanceOf(WorkflowRequiresDelegatedIdentityError);
      expect(outcome).toEqual(expect.objectContaining({ workflowExecutionId: 'test-exec-id' }));
      expect(mockWorkflowsExecutionEngine.executeWorkflow).toHaveBeenCalledTimes(1);
    });

    it('refuses a delegated-identity-only workflow on the executeWorkflow path too', async () => {
      // executeWorkflow funnels into runWorkflow, which enforces the standalone gate —
      // a doomed direct start through an agent tool must be refused like any other.
      mockWorkflowsService.getWorkflow.mockResolvedValue({
        id: 'system-security-attack-discovery-worker',
        name: 'Attack Discovery Runner',
        enabled: true,
        valid: true,
        yaml: 'name: Attack Discovery Runner',
        definition: {
          version: '1',
          name: 'Attack Discovery Runner',
          enabled: true,
          triggers: [{ type: 'manual' }],
          steps: [
            {
              name: 'run_generation',
              type: 'workflow.execute',
              with: {
                'workflow-id': 'system-security-attack-discovery-batched-generation',
                'run-as-mode': 'inherit',
              },
            },
          ],
        },
      } as any);

      const outcome = await runWithTimers(
        api
          .executeWorkflow({
            workflowId: 'system-security-attack-discovery-worker',
            inputs: {},
            spaceId: 'default',
            request: mockRequest,
            waitForCompletion: false,
          })
          .catch((e: unknown) => e)
      );

      expect(outcome).toBeInstanceOf(WorkflowRequiresDelegatedIdentityError);
      expect(mockWorkflowsExecutionEngine.executeWorkflow).not.toHaveBeenCalled();
    });

    it('executes an inline workflow as ephemeral without forcing test-run semantics', async () => {
      const result = await runWithTimers(
        api.executeWorkflow({
          workflowId: 'inline-workflow',
          yaml: 'name: Test Workflow',
          inputs: {},
          spaceId: 'default',
          request: mockRequest,
          waitForCompletion: false,
          isTestRun: false,
        })
      );

      expect(result.workflowExecutionId).toBe('test-exec-id');
      expect(mockWorkflowsService.getWorkflow).not.toHaveBeenCalled();
      expect(mockWorkflowsService.validateWorkflow).toHaveBeenCalledWith(
        'name: Test Workflow',
        'default',
        mockRequest,
        { includeVariableRules: false, includeEsqlRules: false, isManaged: false }
      );
      expect(mockWorkflowsExecutionEngine.executeWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'inline-workflow',
          definition: workflowDefinition,
          isEphemeral: true,
          isTestRun: false,
        }),
        expect.any(Object),
        mockRequest
      );
    });

    it('allows inline ephemeral executions to opt into test-run semantics', async () => {
      await runWithTimers(
        api.executeWorkflow({
          workflowId: 'inline-test-workflow',
          yaml: 'name: Test Workflow',
          inputs: {},
          spaceId: 'default',
          request: mockRequest,
          waitForCompletion: false,
          isTestRun: true,
        })
      );

      expect(mockWorkflowsExecutionEngine.executeWorkflow).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'inline-test-workflow',
          isEphemeral: true,
          isTestRun: true,
        }),
        expect.any(Object),
        mockRequest
      );
    });

    it.each([
      ExecutionStatus.COMPLETED,
      ExecutionStatus.FAILED,
      ExecutionStatus.CANCELLED,
      ExecutionStatus.SKIPPED,
      ExecutionStatus.TIMED_OUT,
      ExecutionStatus.WAITING_FOR_INPUT,
    ])('polls until the execution reaches %s when waiting for completion', async (status) => {
      mockWorkflowsService.getWorkflow.mockResolvedValue({
        id: 'workflow-123',
        name: 'Test Workflow',
        enabled: true,
        valid: true,
        yaml: 'name: Test Workflow',
        definition: workflowDefinition,
      } as any);
      const execution = { ...workflowExecution, spaceId: 'default', status };
      mockWorkflowsService.getWorkflowExecution
        .mockResolvedValueOnce({
          ...execution,
          status: ExecutionStatus.RUNNING,
        })
        .mockResolvedValueOnce(execution);

      const result = await runWithTimers(
        api.executeWorkflow({
          workflowId: 'workflow-123',
          inputs: {},
          spaceId: 'default',
          request: mockRequest,
          waitForCompletion: true,
        })
      );

      expect(mockWorkflowsService.getWorkflowExecution).toHaveBeenCalledTimes(2);
      expect(result).toEqual({
        workflowExecutionId: 'test-exec-id',
        execution,
      });
    });

    it('reports timeout when the execution document is not visible before the deadline', async () => {
      mockWorkflowsService.getWorkflow.mockResolvedValue({
        id: 'workflow-123',
        name: 'Test Workflow',
        enabled: true,
        valid: true,
        yaml: 'name: Test Workflow',
        definition: workflowDefinition,
      } as any);
      mockWorkflowsService.getWorkflowExecution.mockResolvedValue(null);

      const result = await runWithTimers(
        api.executeWorkflow({
          workflowId: 'workflow-123',
          inputs: {},
          spaceId: 'default',
          request: mockRequest,
          waitForCompletion: false,
          completionTimeoutSec: 0,
        })
      );

      expect(result).toEqual({
        workflowExecutionId: 'test-exec-id',
        timedOut: true,
      });
    });
  });

  describe('validateWorkflow', () => {
    it('should delegate with the variable rules enabled', async () => {
      const expectedResult = { valid: true, diagnostics: [] };
      mockWorkflowsService.validateWorkflow.mockResolvedValue(expectedResult);

      const result = await api.validateWorkflow('name: Test', 'default', mockRequest);

      expect(mockWorkflowsService.validateWorkflow).toHaveBeenCalledWith(
        'name: Test',
        'default',
        mockRequest,
        { includeVariableRules: true, includeEsqlRules: true, isManaged: false }
      );
      expect(result).toBe(expectedResult);
    });

    it('should pass through diagnostics from service', async () => {
      const expectedResult = {
        valid: false,
        diagnostics: [
          {
            severity: 'error' as const,
            message: 'Required',
            source: 'schema',
            path: ['name'],
            ruleId: 'schemaViolation' as const,
          },
        ],
      };
      mockWorkflowsService.validateWorkflow.mockResolvedValue(expectedResult);

      const result = await api.validateWorkflow('invalid: yaml', 'my-space', mockRequest);

      expect(mockWorkflowsService.validateWorkflow).toHaveBeenCalledWith(
        'invalid: yaml',
        'my-space',
        mockRequest,
        { includeVariableRules: true, includeEsqlRules: true, isManaged: false }
      );
      expect(result).toEqual(expectedResult);
    });

    it('validates the YAML as managed when the caller says it is', async () => {
      mockWorkflowsService.validateWorkflow.mockResolvedValue({ valid: true, diagnostics: [] });

      await api.validateWorkflow('name: Test', 'default', mockRequest, { isManaged: true });

      expect(mockWorkflowsService.validateWorkflow).toHaveBeenCalledWith(
        'name: Test',
        'default',
        mockRequest,
        { includeVariableRules: true, includeEsqlRules: true, isManaged: true }
      );
    });
  });

  describe('updateWorkflow', () => {
    const createWorkflowDto = (overrides: Partial<WorkflowDetailDto> = {}): WorkflowDetailDto => ({
      id: 'wf-1',
      name: 'Test Workflow',
      enabled: true,
      yaml: 'name: Test Workflow',
      valid: true,
      createdAt: '2025-01-01T00:00:00.000Z',
      createdBy: 'user',
      lastUpdatedAt: '2025-01-01T00:00:00.000Z',
      lastUpdatedBy: 'user',
      definition: null,
      ...overrides,
    });

    it('allows enablement-only updates for managed workflows', async () => {
      const updateResult = { enabled: false } as any;
      mockWorkflowsService.getWorkflow.mockResolvedValue(createWorkflowDto({ managed: true }));
      mockWorkflowsService.updateWorkflow.mockResolvedValue(updateResult);

      const result = await api.updateWorkflow('wf-1', { enabled: false }, 'default', mockRequest);

      expect(result).toBe(updateResult);
      expect(mockWorkflowsService.updateWorkflow).toHaveBeenCalledWith(
        'wf-1',
        { enabled: false },
        'default',
        mockRequest,
        { isManaged: true }
      );
    });

    it('rejects managed workflow updates with fields other than enabled', async () => {
      mockWorkflowsService.getWorkflow.mockResolvedValue(createWorkflowDto({ managed: true }));

      await expect(
        api.updateWorkflow(
          'wf-1',
          { enabled: false, name: 'Updated Workflow' },
          'default',
          mockRequest
        )
      ).rejects.toBeInstanceOf(ManagedWorkflowUpdateForbiddenError);

      expect(mockWorkflowsService.updateWorkflow).not.toHaveBeenCalled();
    });

    it('allows managed workflow route option to edit managed workflows', async () => {
      const updateResult = { name: 'Updated Workflow' } as any;
      mockWorkflowsService.getWorkflow.mockResolvedValue(createWorkflowDto({ managed: true }));
      mockWorkflowsService.updateWorkflow.mockResolvedValue(updateResult);

      await expect(
        api.updateWorkflow('wf-1', { name: 'Updated Workflow' }, 'default', mockRequest, {
          allowManagedWorkflowMutation: true,
        })
      ).resolves.toBe(updateResult);

      expect(mockWorkflowsService.updateWorkflow).toHaveBeenCalledWith(
        'wf-1',
        { name: 'Updated Workflow' },
        'default',
        mockRequest,
        { isManaged: true }
      );
    });

    it('keeps unmanaged workflow updates unchanged', async () => {
      const updateResult = { name: 'Updated Workflow' } as any;
      mockWorkflowsService.getWorkflow.mockResolvedValue(createWorkflowDto({ managed: false }));
      mockWorkflowsService.updateWorkflow.mockResolvedValue(updateResult);

      await expect(
        api.updateWorkflow('wf-1', { name: 'Updated Workflow' }, 'default', mockRequest)
      ).resolves.toBe(updateResult);

      expect(mockWorkflowsService.updateWorkflow).toHaveBeenCalledWith(
        'wf-1',
        { name: 'Updated Workflow' },
        'default',
        mockRequest,
        { isManaged: false }
      );
    });
  });

  describe('getWorkflowDependentsImpact', () => {
    it('grades a draft with a YAML syntax error like any draft saved invalid', async () => {
      const definition = {
        name: 'Test workflow',
        triggers: [{ type: 'manual' }],
        steps: [{ name: 'log', type: 'console', with: { message: 'hi' } }],
      };
      mockWorkflowsService.getWorkflow.mockResolvedValue({
        id: 'workflow-123',
        name: 'Test workflow',
        enabled: true,
        valid: true,
        definition,
      } as any);
      const caller = {
        id: 'caller',
        name: 'Caller',
        enabled: true,
        definition: {
          name: 'Caller',
          steps: [
            { name: 'run', type: 'workflow.execute', with: { 'workflow-id': 'workflow-123' } },
          ],
        },
      };
      const getDefinitionToStore = jest.fn().mockResolvedValue(null);
      Object.assign(mockWorkflowsService, {
        getDefinitionToStore,
        findWorkflowsCalling: jest.fn(async (ids: string[]) =>
          ids.includes('workflow-123') ? [caller] : []
        ),
      });

      const { analysis, calledWorkflows } = await api.getWorkflowDependentsImpact(
        'workflow-123',
        'default',
        mockRequest,
        'steps: ['
      );

      expect(getDefinitionToStore).toHaveBeenCalledWith(
        'steps: [',
        { id: 'workflow-123', enabled: true, managed: false },
        'default',
        mockRequest
      );

      expect(analysis.dependents).toEqual([
        expect.objectContaining({
          workflowId: 'caller',
          status: 'breaking',
          issues: [expect.objectContaining({ kind: 'childInvalid', isNew: true })],
        }),
      ]);
      expect(calledWorkflows).toEqual([]);
    });

    it('leaves workflows bound to a service account out of the background indexing', async () => {
      const unindexed = (id: string, settings?: Record<string, unknown>) => ({
        id,
        name: id,
        enabled: true,
        definition: { name: id, settings, steps: [] },
      });
      mockWorkflowsService.getWorkflow.mockResolvedValue({
        id: 'workflow-123',
        name: 'Test workflow',
        enabled: true,
        valid: true,
        definition: { name: 'Test workflow', triggers: [{ type: 'manual' }], steps: [] },
      } as any);
      const indexCalledWorkflowIds = jest.fn().mockResolvedValue(undefined);
      Object.assign(mockWorkflowsService, {
        indexCalledWorkflowIds,
        findWorkflowsCalling: jest.fn(
          async (_ids: string[], _spaceId: string, options?: { includeUnindexed?: boolean }) =>
            options?.includeUnindexed
              ? [unindexed('bound', { run_as: 'service-account-1' }), unindexed('unbound')]
              : []
        ),
      });

      await api.getWorkflowDependentsImpact('workflow-123', 'default', mockRequest, undefined);

      expect(indexCalledWorkflowIds).toHaveBeenCalledWith(['unbound']);
    });
  });

  describe('restoreWorkflowVersion', () => {
    const createWorkflowDto = (overrides: Partial<WorkflowDetailDto> = {}): WorkflowDetailDto => ({
      id: 'wf-1',
      name: 'Test Workflow',
      enabled: true,
      yaml: 'name: Test Workflow',
      valid: true,
      createdAt: '2025-01-01T00:00:00.000Z',
      createdBy: 'user',
      lastUpdatedAt: '2025-01-01T00:00:00.000Z',
      lastUpdatedBy: 'user',
      definition: null,
      ...overrides,
    });

    it('restores a historical workflow version for unmanaged workflows', async () => {
      const existingWorkflow = createWorkflowDto({ managed: false });
      const restoreResult = {
        id: 'wf-1',
        version: 8,
        lastUpdatedAt: '2026-01-02T00:00:00.000Z',
        lastUpdatedBy: 'alice',
        enabled: true,
        valid: true,
        validationErrors: [],
      };

      mockWorkflowsService.getWorkflow.mockResolvedValue(existingWorkflow);
      mockWorkflowsService.restoreWorkflowVersion.mockResolvedValue(restoreResult);

      const result = await api.restoreWorkflowVersion('wf-1', 'event-v3', 'default', mockRequest);

      expect(result).toBe(restoreResult);
      expect(mockWorkflowsService.restoreWorkflowVersion).toHaveBeenCalledWith(
        'wf-1',
        'event-v3',
        'default',
        mockRequest
      );
    });

    it('throws when the workflow is not found', async () => {
      mockWorkflowsService.getWorkflow.mockResolvedValue(null);

      await expect(
        api.restoreWorkflowVersion('missing', 'event-v3', 'default', mockRequest)
      ).rejects.toBeInstanceOf(WorkflowNotFoundError);

      expect(mockWorkflowsService.restoreWorkflowVersion).not.toHaveBeenCalled();
    });

    it('rejects restore for managed workflows', async () => {
      mockWorkflowsService.getWorkflow.mockResolvedValue(createWorkflowDto({ managed: true }));

      await expect(
        api.restoreWorkflowVersion('wf-1', 'event-v3', 'default', mockRequest)
      ).rejects.toBeInstanceOf(ManagedWorkflowUpdateForbiddenError);

      expect(mockWorkflowsService.restoreWorkflowVersion).not.toHaveBeenCalled();
    });
  });

  describe('deleteWorkflows', () => {
    const createWorkflowDto = (overrides: Partial<WorkflowDetailDto> = {}): WorkflowDetailDto => ({
      id: 'wf-1',
      name: 'Test Workflow',
      enabled: true,
      yaml: 'name: Test Workflow',
      valid: true,
      createdAt: '2025-01-01T00:00:00.000Z',
      createdBy: 'user',
      lastUpdatedAt: '2025-01-01T00:00:00.000Z',
      lastUpdatedBy: 'user',
      definition: null,
      ...overrides,
    });

    it('rejects deleting managed workflows', async () => {
      mockWorkflowsService.getWorkflowsByIds.mockResolvedValue([
        createWorkflowDto({ id: 'system-workflow', managed: true }),
      ]);

      await expect(
        api.deleteWorkflows(['system-workflow'], 'default', mockRequest)
      ).rejects.toBeInstanceOf(ManagedWorkflowDeleteForbiddenError);

      expect(mockWorkflowsService.deleteWorkflows).not.toHaveBeenCalled();
    });

    it('rejects deleting managed workflows even with managed workflow update privilege', async () => {
      mockWorkflowsService.getWorkflowsByIds.mockResolvedValue([
        createWorkflowDto({ id: 'system-workflow', managed: true }),
      ]);
      (mockRequest as any).authzResult = {
        [WorkflowsManagementApiActions.updateManaged]: true,
      };

      await expect(
        api.deleteWorkflows(['system-workflow'], 'default', mockRequest)
      ).rejects.toBeInstanceOf(ManagedWorkflowDeleteForbiddenError);

      expect(mockWorkflowsService.deleteWorkflows).not.toHaveBeenCalled();
    });

    it.each([
      ['public', 'edit'],
      ['private', 'manage'],
    ] as const)(
      'checks %s force-delete access with the %s operation',
      async (accessMode, operation) => {
        const workflow = createWorkflowDto({
          access_control: { access_mode: accessMode, entries: [] },
        });
        mockWorkflowsService.getWorkflow.mockResolvedValue(workflow);
        mockWorkflowsService.getWorkflowsByIds.mockResolvedValue([workflow]);
        mockWorkflowsService.deleteWorkflows.mockResolvedValue({
          total: 1,
          deleted: 1,
          successfulIds: [workflow.id],
          failures: [],
        });

        await api.deleteWorkflows([workflow.id], 'default', mockRequest, { force: true });

        const access = await mockWorkflowsService.getAccessControl();
        expect(access.assertAccess).toHaveBeenCalledWith(workflow, operation, mockRequest, {
          allowAdminOverride: true,
        });
      }
    );

    it('keeps unmanaged workflow deletes unchanged', async () => {
      const deleteResult = {
        total: 1,
        deleted: 1,
        failures: [],
        successfulIds: ['wf-1'],
      };
      mockWorkflowsService.getWorkflowsByIds.mockResolvedValue([
        createWorkflowDto({ id: 'wf-1', managed: false }),
      ]);
      mockWorkflowsService.deleteWorkflows.mockResolvedValue(deleteResult);

      await expect(api.deleteWorkflows(['wf-1'], 'default', mockRequest)).resolves.toBe(
        deleteResult
      );

      expect(mockWorkflowsService.deleteWorkflows).toHaveBeenCalledWith(
        ['wf-1'],
        'default',
        undefined,
        mockRequest
      );
    });

    describe('with a hidden workflow', () => {
      const privateAccess: NonNullable<WorkflowDetailDto['access_control']> = {
        access_mode: 'private',
        entries: [],
      };

      beforeEach(async () => {
        mockWorkflowsService.getWorkflow.mockImplementation(async (id) =>
          createWorkflowDto({ id, access_control: privateAccess })
        );
        mockWorkflowsService.getWorkflowsByIds.mockResolvedValue([]);
        mockWorkflowsService.deleteWorkflows.mockResolvedValue({
          total: 2,
          deleted: 1,
          successfulIds: ['visible'],
          failures: [],
        });
      });

      it('leaves it to the service to skip it like an unknown id', async () => {
        const access = await mockWorkflowsService.getAccessControl();
        jest.mocked(access.assertAccess).mockImplementation(async ({ id }) => {
          if (id === 'hidden') throw new WorkflowNotFoundError(id);
        });

        await api.deleteWorkflows(['hidden', 'visible'], 'default', mockRequest);

        expect(mockWorkflowsService.deleteWorkflows).toHaveBeenCalledWith(
          ['hidden', 'visible'],
          'default',
          undefined,
          mockRequest
        );
      });

      it('still rejects a workflow the caller can read but not delete', async () => {
        const access = await mockWorkflowsService.getAccessControl();
        jest.mocked(access.assertAccess).mockRejectedValue(new WorkflowAccessDeniedError());

        await expect(
          api.deleteWorkflows(['visible'], 'default', mockRequest)
        ).rejects.toBeInstanceOf(WorkflowAccessDeniedError);
        expect(mockWorkflowsService.deleteWorkflows).not.toHaveBeenCalled();
      });
    });
  });

  describe('bulkCreateWorkflows overwrite with a hidden workflow', () => {
    const yaml = 'name: Test Workflow';

    beforeEach(() => {
      mockWorkflowsService.getWorkflowsByIds.mockResolvedValue([
        { id: 'hidden' } as WorkflowDetailDto,
      ]);
      mockWorkflowsService.bulkCreateWorkflows.mockResolvedValue({ created: [], failed: [] });
    });

    it('leaves it to the service to report it as already existing', async () => {
      const access = await mockWorkflowsService.getAccessControl();
      jest.mocked(access.assertAccess).mockRejectedValue(new WorkflowNotFoundError('hidden'));

      await api.bulkCreateWorkflows([{ id: 'hidden', yaml }], 'default', mockRequest, {
        overwrite: true,
      });

      expect(mockWorkflowsService.bulkCreateWorkflows).toHaveBeenCalledWith(
        [{ id: 'hidden', yaml }],
        'default',
        mockRequest,
        { overwrite: true }
      );
    });

    it('still rejects the request when the caller can read but not edit', async () => {
      const access = await mockWorkflowsService.getAccessControl();
      jest.mocked(access.assertAccess).mockRejectedValue(new WorkflowAccessDeniedError());

      await expect(
        api.bulkCreateWorkflows([{ id: 'hidden', yaml }], 'default', mockRequest, {
          overwrite: true,
        })
      ).rejects.toBeInstanceOf(WorkflowAccessDeniedError);
      expect(mockWorkflowsService.bulkCreateWorkflows).not.toHaveBeenCalled();
    });
  });

  describe('SML notifications', () => {
    let mockSmlIndex: jest.MockedFunction<SmlIndexAttachmentFn>;
    const mockSmlDelete = jest.fn();
    let mockSmlLogger: jest.Mocked<Logger>;

    const createWorkflowDto = (overrides: Partial<WorkflowDetailDto> = {}): WorkflowDetailDto => ({
      id: 'wf-1',
      name: 'Test Workflow',
      description: 'A test workflow',
      enabled: true,
      yaml: 'name: Test Workflow',
      valid: true,
      createdAt: '2025-01-01T00:00:00.000Z',
      createdBy: 'user',
      lastUpdatedAt: '2025-01-01T00:00:00.000Z',
      lastUpdatedBy: 'user',
      definition: null,
      ...overrides,
    });

    beforeEach(() => {
      mockSmlIndex = jest.fn().mockResolvedValue(undefined);
      mockSmlLogger = { warn: jest.fn(), debug: jest.fn(), info: jest.fn() } as any;
      mockSmlDelete.mockReset().mockResolvedValue(undefined);
      api.setSmlClient(
        { indexAttachment: mockSmlIndex, deleteAttachment: mockSmlDelete },
        mockSmlLogger
      );
    });

    it('waits for SML deletion before completing a private access update', async () => {
      const access = await mockWorkflowsService.getAccessControl();
      const saved = createWorkflowDto({ access_control: { access_mode: 'private', entries: [] } });
      jest.mocked(access.update).mockResolvedValue(saved);
      let completeIndex = () => {};
      const indexing = new Promise<void>((resolve) => {
        completeIndex = resolve;
      });
      mockSmlDelete.mockReturnValue(indexing);
      let completed = false;
      const update = api
        .updateAccessControl('wf-1', 'default', { access_mode: 'private' }, mockRequest)
        .then((result) => {
          completed = true;
          return result;
        });
      await new Promise((resolve) => setImmediate(resolve));
      expect(mockSmlDelete).toHaveBeenCalledWith(
        expect.objectContaining({ originId: 'wf-1', ingestionMethod: 'all', strict: true })
      );
      expect(completed).toBe(false);
      completeIndex();
      await expect(update).resolves.toBe(saved);
    });

    it('waits for all pending public SML writes before deleting private workflow entries', async () => {
      let completeFirst = () => {};
      let completeSecond = () => {};
      mockSmlIndex
        .mockReturnValueOnce(
          new Promise<void>((resolve) => {
            completeFirst = resolve;
          })
        )
        .mockReturnValueOnce(
          new Promise<void>((resolve) => {
            completeSecond = resolve;
          })
        );
      await api.updateAccessControl('wf-1', 'default', { access_mode: 'public' }, mockRequest);
      await api.updateAccessControl('wf-1', 'default', { access_mode: 'public' }, mockRequest);

      const update = api.updateAccessControl(
        'wf-1',
        'default',
        { access_mode: 'private' },
        mockRequest
      );
      await new Promise((resolve) => setImmediate(resolve));
      expect(mockSmlDelete).not.toHaveBeenCalled();
      completeSecond();
      await new Promise((resolve) => setImmediate(resolve));
      expect(mockSmlDelete).not.toHaveBeenCalled();
      completeFirst();
      await update;
      expect(mockSmlDelete).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['wf-2', 'default'],
      ['wf-1', 'other-space'],
    ])('does not wait for SML writes for %s in %s', async (id, spaceId) => {
      let completeIndex = () => {};
      mockSmlIndex.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          completeIndex = resolve;
        })
      );
      await api.updateAccessControl(id, spaceId, { access_mode: 'public' }, mockRequest);
      try {
        await api.updateAccessControl('wf-1', 'default', { access_mode: 'private' }, mockRequest);
        expect(mockSmlDelete).toHaveBeenCalledTimes(1);
      } finally {
        completeIndex();
      }
    });

    it('still removes SML entries when a pending public write fails', async () => {
      let failIndex = (_error: Error) => {};
      mockSmlIndex.mockReturnValueOnce(
        new Promise<void>((_resolve, reject) => {
          failIndex = reject;
        })
      );
      await api.updateAccessControl('wf-1', 'default', { access_mode: 'public' }, mockRequest);
      const update = api.updateAccessControl(
        'wf-1',
        'default',
        { access_mode: 'private' },
        mockRequest
      );
      failIndex(new Error('SML unavailable'));
      await update;
      expect(mockSmlDelete).toHaveBeenCalledTimes(1);
    });

    it('surfaces SML deletion failure during a private access update', async () => {
      mockSmlDelete.mockRejectedValue(new Error('SML unavailable'));
      await expect(
        api.updateAccessControl('wf-1', 'default', { access_mode: 'private' }, mockRequest)
      ).rejects.toThrow('SML unavailable');
    });

    it('saves public access when SML indexing fails', async () => {
      const access = await mockWorkflowsService.getAccessControl();
      const saved = createWorkflowDto({ access_control: { access_mode: 'public', entries: [] } });
      jest.mocked(access.update).mockResolvedValue(saved);
      mockSmlIndex.mockRejectedValue(new Error('SML unavailable'));

      await expect(
        api.updateAccessControl('wf-1', 'default', { access_mode: 'public' }, mockRequest)
      ).resolves.toBe(saved);

      expect(mockSmlIndex).toHaveBeenCalledWith({
        request: mockRequest,
        originId: 'wf-1',
        attachmentType: WORKFLOW_KI_TYPE,
        action: 'update',
      });
      expect(mockSmlDelete).not.toHaveBeenCalled();
      expect(mockSmlLogger.warn).toHaveBeenCalledWith(
        "Failed to update SML index for workflow 'wf-1': SML unavailable"
      );
    });

    it('does not notify SML when setSmlClient has not been called', async () => {
      const freshApi = new WorkflowsManagementApi(mockWorkflowsService, true, logger);
      mockWorkflowsService.createWorkflow.mockResolvedValue(createWorkflowDto());

      await freshApi.createWorkflow({ yaml: 'name: Test' }, 'default', mockRequest);

      expect(mockSmlIndex).not.toHaveBeenCalled();
    });

    it('notifies SML with "create" action on createWorkflow', async () => {
      mockWorkflowsService.createWorkflow.mockResolvedValue(createWorkflowDto({ id: 'wf-new' }));

      await api.createWorkflow({ yaml: 'name: Test' }, 'default', mockRequest);

      expect(mockSmlIndex).toHaveBeenCalledWith({
        request: mockRequest,
        originId: 'wf-new',
        attachmentType: WORKFLOW_KI_TYPE,
        action: 'create',
      });
    });

    it('notifies SML with "create" action on cloneWorkflow', async () => {
      const original = createWorkflowDto();
      mockWorkflowsService.createWorkflow.mockResolvedValue(createWorkflowDto({ id: 'wf-clone' }));

      await api.cloneWorkflow(original, 'default', mockRequest);

      expect(mockSmlIndex).toHaveBeenCalledWith(
        expect.objectContaining({
          originId: 'wf-clone',
          action: 'create',
        })
      );
    });

    it('notifies SML with "update" action on updateWorkflow', async () => {
      mockWorkflowsService.getWorkflow.mockResolvedValue(createWorkflowDto({ id: 'wf-upd' }));
      mockWorkflowsService.updateWorkflow.mockResolvedValue({} as any);
      (mockRequest as any).authzResult = {
        [WorkflowsManagementApiActions.update]: true,
      };

      await api.updateWorkflow('wf-upd', { name: 'Updated' }, 'default', mockRequest);

      expect(mockSmlIndex).toHaveBeenCalledWith({
        request: mockRequest,
        originId: 'wf-upd',
        attachmentType: WORKFLOW_KI_TYPE,
        action: 'update',
      });
    });

    it('notifies SML with "delete" action for each successfully deleted workflow', async () => {
      mockWorkflowsService.deleteWorkflows.mockResolvedValue({
        total: 2,
        deleted: 2,
        failures: [],
        successfulIds: ['wf-a', 'wf-b'],
      });

      await api.deleteWorkflows(['wf-a', 'wf-b'], 'default', mockRequest);

      expect(mockSmlIndex).toHaveBeenCalledTimes(2);
      expect(mockSmlIndex).toHaveBeenCalledWith(
        expect.objectContaining({ originId: 'wf-a', action: 'delete' })
      );
      expect(mockSmlIndex).toHaveBeenCalledWith(
        expect.objectContaining({ originId: 'wf-b', action: 'delete' })
      );
    });

    it('does not notify SML on delete when successfulIds is undefined', async () => {
      mockWorkflowsService.deleteWorkflows.mockResolvedValue({
        total: 1,
        deleted: 0,
        failures: [{ id: 'wf-x', error: 'not found' }],
      });

      await api.deleteWorkflows(['wf-x'], 'default', mockRequest);

      expect(mockSmlIndex).not.toHaveBeenCalled();
    });

    it('notifies SML with "create" for each workflow in bulkCreateWorkflows', async () => {
      mockWorkflowsService.bulkCreateWorkflows.mockResolvedValue({
        created: [createWorkflowDto({ id: 'wf-b1' }), createWorkflowDto({ id: 'wf-b2' })],
        failed: [],
      });

      await api.bulkCreateWorkflows(
        [{ yaml: 'name: W1' }, { yaml: 'name: W2' }],
        'default',
        mockRequest
      );

      expect(mockSmlIndex).toHaveBeenCalledTimes(2);
      expect(mockSmlIndex).toHaveBeenCalledWith(
        expect.objectContaining({ originId: 'wf-b1', action: 'create' })
      );
      expect(mockSmlIndex).toHaveBeenCalledWith(
        expect.objectContaining({ originId: 'wf-b2', action: 'create' })
      );
    });

    it('notifies SML with "create" for bulkCreateWorkflows when overwrite is true', async () => {
      mockWorkflowsService.bulkCreateWorkflows.mockResolvedValue({
        created: [createWorkflowDto({ id: 'wf-new' }), createWorkflowDto({ id: 'wf-existing' })],
        failed: [],
      });

      await api.bulkCreateWorkflows(
        [{ yaml: 'name: W1' }, { yaml: 'name: W2' }],
        'default',
        mockRequest,
        {
          overwrite: true,
        }
      );

      expect(mockSmlIndex).toHaveBeenCalledWith(
        expect.objectContaining({ originId: 'wf-new', action: 'create' })
      );
      expect(mockSmlIndex).toHaveBeenCalledWith(
        expect.objectContaining({ originId: 'wf-existing', action: 'create' })
      );
    });

    it('treats SML deletion as best-effort on fresh private creates and strict on overwrite', async () => {
      mockSmlDelete.mockRejectedValue(new Error('SML unavailable'));
      const privateWorkflow = createWorkflowDto({
        id: 'wf-private',
        access_control: { access_mode: 'private', entries: [] },
      });
      mockWorkflowsService.createWorkflow.mockResolvedValue(privateWorkflow);

      await expect(
        api.createWorkflow({ yaml: 'name: Private' }, 'default', mockRequest)
      ).resolves.toBe(privateWorkflow);
      await expect(api.cloneWorkflow(privateWorkflow, 'default', mockRequest)).resolves.toBe(
        privateWorkflow
      );

      mockWorkflowsService.bulkCreateWorkflows.mockResolvedValue({
        created: [privateWorkflow],
        failed: [],
      });
      const bulkResult = await api.bulkCreateWorkflows(
        [{ yaml: 'name: Private' }],
        'default',
        mockRequest
      );
      expect(bulkResult.created.map((wf) => wf.id)).toEqual(['wf-private']);
      expect(bulkResult.failed).toEqual([]);
      expect(mockSmlLogger.warn).toHaveBeenCalledWith(
        "Failed to delete SML index for private workflow 'wf-private': SML unavailable"
      );

      await expect(
        api.bulkCreateWorkflows([{ yaml: 'name: Private' }], 'default', mockRequest, {
          overwrite: true,
        })
      ).rejects.toThrow('SML unavailable');
    });

    it('logs warning when SML indexing fails but does not throw', async () => {
      mockSmlIndex.mockRejectedValue(new Error('SML unavailable'));
      mockWorkflowsService.createWorkflow.mockResolvedValue(createWorkflowDto({ id: 'wf-err' }));

      const result = await api.createWorkflow({ yaml: 'name: Test' }, 'default', mockRequest);

      expect(result.id).toBe('wf-err');
      await new Promise((r) => setImmediate(r));
      expect(mockSmlLogger.warn).toHaveBeenCalledWith(
        expect.stringContaining("Failed to create SML index for workflow 'wf-err'")
      );
    });

    it('cleans up stale SML entries for private workflows created in bulkCreateWorkflows', async () => {
      mockWorkflowsService.bulkCreateWorkflows.mockResolvedValue({
        created: [
          createWorkflowDto({
            id: 'wf-private-new',
            access_control: { access_mode: 'private', entries: [] },
          }),
          createWorkflowDto({ id: 'wf-public-new' }),
        ],
        failed: [],
      });

      const result = await api.bulkCreateWorkflows(
        [{ yaml: 'name: W1' }, { yaml: 'name: W2' }],
        'default',
        mockRequest
      );

      expect(result.created).toHaveLength(2);
      expect(mockSmlDelete).toHaveBeenCalledTimes(1);
      expect(mockSmlDelete).toHaveBeenCalledWith(
        expect.objectContaining({
          originId: 'wf-private-new',
          ingestionMethod: 'all',
          strict: true,
        })
      );
      expect(mockSmlIndex).toHaveBeenCalledTimes(1);
      expect(mockSmlIndex).toHaveBeenCalledWith(
        expect.objectContaining({ originId: 'wf-public-new', action: 'create' })
      );
    });

    it('continues visibility cleanup for remaining overwritten workflows when one SML delete fails', async () => {
      mockSmlDelete
        .mockRejectedValueOnce(new Error('SML delete failed'))
        .mockResolvedValueOnce(undefined);
      mockWorkflowsService.getWorkflowsByIds.mockResolvedValue([]);
      mockWorkflowsService.bulkCreateWorkflows.mockResolvedValue({
        created: [
          createWorkflowDto({
            id: 'wf-priv-1',
            access_control: { access_mode: 'private', entries: [] },
          }),
          createWorkflowDto({
            id: 'wf-priv-2',
            access_control: { access_mode: 'private', entries: [] },
          }),
          createWorkflowDto({ id: 'wf-pub-3' }),
        ],
        failed: [],
      });

      await expect(
        api.bulkCreateWorkflows(
          [{ yaml: 'name: W1' }, { yaml: 'name: W2' }, { yaml: 'name: W3' }],
          'default',
          mockRequest,
          { overwrite: true }
        )
      ).rejects.toThrow('SML delete failed');

      expect(mockSmlDelete).toHaveBeenCalledTimes(2);
      expect(mockSmlDelete).toHaveBeenCalledWith(
        expect.objectContaining({ originId: 'wf-priv-1', strict: true })
      );
      expect(mockSmlDelete).toHaveBeenCalledWith(
        expect.objectContaining({ originId: 'wf-priv-2', strict: true })
      );
      expect(mockSmlIndex).toHaveBeenCalledWith(
        expect.objectContaining({ originId: 'wf-pub-3', action: 'create' })
      );
    });

    it('does not double-delete SML when updateWorkflow or restoreWorkflowVersion already synced private visibility', async () => {
      mockWorkflowsService.getWorkflow.mockResolvedValue(createWorkflowDto({ id: 'wf-priv' }));
      mockWorkflowsService.updateWorkflow.mockResolvedValue({
        id: 'wf-priv',
        isPrivate: true,
        visibilitySynced: true,
        visibilityBestEffort: true,
      } as any);
      mockWorkflowsService.restoreWorkflowVersion.mockResolvedValue({
        id: 'wf-priv',
        isPrivate: true,
        visibilitySynced: true,
        visibilityBestEffort: true,
      } as any);

      const updated = await api.updateWorkflow(
        'wf-priv',
        { name: 'Updated' },
        'default',
        mockRequest
      );
      const restored = await api.restoreWorkflowVersion('wf-priv', 'evt-1', 'default', mockRequest);

      expect(mockSmlDelete).not.toHaveBeenCalled();
      expect(updated).not.toHaveProperty('isPrivate');
      expect(updated).not.toHaveProperty('visibilitySynced');
      expect(updated).not.toHaveProperty('visibilityBestEffort');
      expect(restored).not.toHaveProperty('isPrivate');
      expect(restored).not.toHaveProperty('visibilitySynced');
      expect(restored).not.toHaveProperty('visibilityBestEffort');
    });

    it('runs fallback private SML cleanup as best-effort when updateWorkflow flags visibilityBestEffort', async () => {
      mockSmlDelete.mockRejectedValueOnce(new Error('sml down'));
      mockWorkflowsService.getWorkflow.mockResolvedValue(createWorkflowDto({ id: 'wf-priv' }));
      mockWorkflowsService.updateWorkflow.mockResolvedValue({
        id: 'wf-priv',
        isPrivate: true,
        visibilityBestEffort: true,
      } as any);

      const updated = await api.updateWorkflow(
        'wf-priv',
        { name: 'Updated' },
        'default',
        mockRequest
      );

      expect(mockSmlDelete).toHaveBeenCalledWith(
        expect.objectContaining({ originId: 'wf-priv', strict: true })
      );
      expect(updated).not.toHaveProperty('visibilityBestEffort');
    });

    it('waits for delayed public indexing and deletes stale SML metadata when a hard-deleted ID is recreated privately in bulk', async () => {
      let finishPublicIndex = () => {};
      mockSmlIndex
        .mockReturnValueOnce(
          new Promise<void>((resolve) => {
            finishPublicIndex = resolve;
          })
        )
        .mockResolvedValueOnce(undefined);

      mockWorkflowsService.createWorkflow.mockResolvedValue(createWorkflowDto({ id: 'wf-reused' }));
      await api.createWorkflow({ id: 'wf-reused', yaml: 'name: Public' }, 'default', mockRequest);

      mockWorkflowsService.getWorkflow.mockResolvedValue(createWorkflowDto({ id: 'wf-reused' }));
      mockWorkflowsService.getWorkflowsByIds.mockResolvedValue([
        createWorkflowDto({ id: 'wf-reused' }),
      ]);
      mockWorkflowsService.deleteWorkflows.mockResolvedValue({
        total: 1,
        deleted: 1,
        failures: [],
        successfulIds: ['wf-reused'],
      });
      await api.deleteWorkflows(['wf-reused'], 'default', mockRequest, { force: true });

      // Delete notification must not race ahead of the delayed public index.
      expect(mockSmlIndex).toHaveBeenCalledTimes(1);

      mockWorkflowsService.bulkCreateWorkflows.mockResolvedValue({
        created: [
          createWorkflowDto({
            id: 'wf-reused',
            access_control: { access_mode: 'private', entries: [] },
          }),
        ],
        failed: [],
      });

      const recreate = api.bulkCreateWorkflows(
        [{ id: 'wf-reused', yaml: 'name: Private' }],
        'default',
        mockRequest
      );
      await new Promise((resolve) => setImmediate(resolve));
      expect(mockSmlDelete).not.toHaveBeenCalled();

      finishPublicIndex();
      await recreate;

      expect(mockSmlIndex).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ originId: 'wf-reused', action: 'delete' })
      );
      expect(mockSmlDelete).toHaveBeenCalledWith(
        expect.objectContaining({ originId: 'wf-reused', ingestionMethod: 'all', strict: true })
      );
    });

    it('serializes public recreation behind a queued hard-delete SML notification for the same ID', async () => {
      const order: string[] = [];
      let finishFirstCreate = () => {};
      mockSmlIndex
        .mockImplementationOnce(
          () =>
            new Promise<void>((resolve) => {
              order.push('create-1:start');
              finishFirstCreate = () => {
                order.push('create-1:end');
                resolve();
              };
            })
        )
        .mockImplementationOnce(async ({ action }) => {
          order.push(`${action}:run`);
        })
        .mockImplementationOnce(async ({ action }) => {
          order.push(`${action}-2:run`);
        });

      mockWorkflowsService.createWorkflow.mockResolvedValue(
        createWorkflowDto({ id: 'wf-reused-pub' })
      );
      await api.createWorkflow(
        { id: 'wf-reused-pub', yaml: 'name: First' },
        'default',
        mockRequest
      );

      mockWorkflowsService.getWorkflow.mockResolvedValue(
        createWorkflowDto({ id: 'wf-reused-pub' })
      );
      mockWorkflowsService.getWorkflowsByIds.mockResolvedValue([
        createWorkflowDto({ id: 'wf-reused-pub' }),
      ]);
      mockWorkflowsService.deleteWorkflows.mockResolvedValue({
        total: 1,
        deleted: 1,
        failures: [],
        successfulIds: ['wf-reused-pub'],
      });
      await api.deleteWorkflows(['wf-reused-pub'], 'default', mockRequest, { force: true });

      await api.createWorkflow(
        { id: 'wf-reused-pub', yaml: 'name: Replacement' },
        'default',
        mockRequest
      );

      // Neither delete nor replacement create may run before the first create finishes.
      expect(order).toEqual(['create-1:start']);

      finishFirstCreate();
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));

      expect(order).toEqual(['create-1:start', 'create-1:end', 'delete:run', 'create-2:run']);
    });

    it('serializes a subsequent public save behind an in-flight private SML deletion', async () => {
      const order: string[] = [];
      let finishPrivateDelete = () => {};
      mockSmlDelete.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            order.push('private-delete:start');
            finishPrivateDelete = () => {
              order.push('private-delete:end');
              resolve();
            };
          })
      );
      mockSmlIndex.mockImplementationOnce(async ({ action }) => {
        order.push(`public-${action}:run`);
      });

      const privateUpdate = api.updateAccessControl(
        'wf-toggle',
        'default',
        { access_mode: 'private' },
        mockRequest
      );
      await new Promise((resolve) => setImmediate(resolve));
      expect(order).toEqual(['private-delete:start']);

      await api.updateAccessControl('wf-toggle', 'default', { access_mode: 'public' }, mockRequest);
      await new Promise((resolve) => setImmediate(resolve));
      // Public indexing must wait until the earlier private deletion completes.
      expect(order).toEqual(['private-delete:start']);

      finishPrivateDelete();
      await privateUpdate;
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));

      expect(order).toEqual(['private-delete:start', 'private-delete:end', 'public-update:run']);
    });
  });

  it.each([false, true])(
    'audits explicit reads, but not batch or child filtering (admin=%s)',
    async (isAdmin) => {
      const workflow = await mockWorkflowsService.getWorkflow('workflow-123', 'default');
      if (!workflow) throw new Error('Missing workflow fixture');
      const core = coreMock.createStart();
      const authz = securityMock.createStart().authz;
      authz.checkPrivilegesWithRequest.mockReturnValue({
        globally: jest.fn().mockResolvedValue({ hasAllRequested: isAdmin }),
        atSpace: jest.fn(),
        atSpaces: jest.fn(),
      });
      core.userProfile.getCurrentProfileId.mockResolvedValue('outsider');
      jest
        .spyOn(core.security.authc, 'getCurrentUser')
        .mockReturnValue(
          securityServiceMock.createMockAuthenticatedUser({ roles: isAdmin ? ['superuser'] : [] })
        );
      const access = new WorkflowAccessControlService(
        core,
        {
          getWorkflowDocumentWithVersion: jest.fn(),
          writeWorkflowDocumentWithOcc: jest.fn(),
        },
        authz
      );
      mockWorkflowsService.getAccessControl.mockResolvedValue(access);
      const privateWorkflow = {
        ...workflow,
        owner_id: 'owner',
        access_control: { access_mode: 'private' as const, entries: [] },
      };
      mockWorkflowsService.getWorkflowsByIds.mockResolvedValue([privateWorkflow]);
      const children = [
        {
          workflowId: workflow.id,
          executionId: 'child',
          parentStepExecutionId: 'step',
          workflowName: 'child',
          status: ExecutionStatus.COMPLETED,
          stepExecutions: [],
        },
      ];
      mockWorkflowsService.getChildWorkflowExecutions.mockResolvedValue(children);
      expect(await api.getWorkflowsByIds([workflow.id], 'default', mockRequest)).toHaveLength(
        isAdmin ? 1 : 0
      );
      expect(await api.getChildWorkflowExecutions('parent', 'default', mockRequest)).toHaveLength(
        isAdmin ? 1 : 0
      );
      expect(core.security.audit.asScoped(mockRequest).log).not.toHaveBeenCalled();
      mockWorkflowsService.getWorkflow.mockResolvedValue(privateWorkflow);
      const result = await api.getWorkflow(workflow.id, 'default', mockRequest);
      expect(Boolean(result)).toBe(isAdmin);
      expect(core.security.audit.asScoped(mockRequest).log).toHaveBeenCalledTimes(1);
      expect(core.security.audit.asScoped(mockRequest).log).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: `workflow_access_control_${isAdmin ? 'admin_override' : 'denied'}`,
          }),
        })
      );
    }
  );

  it('loads shared documents once and checks each caller independently', async () => {
    const workflow = await mockWorkflowsService.getWorkflow('workflow-123', 'default');
    if (!workflow) throw new Error('Missing workflow fixture');
    const owner = httpServerMock.createKibanaRequest();
    const executor = httpServerMock.createKibanaRequest();
    const outsider = httpServerMock.createKibanaRequest();
    const core = coreMock.createStart();
    const profiles = new Map([
      [owner, 'owner'],
      [executor, 'executor'],
      [outsider, 'outsider'],
    ]);
    core.userProfile.getCurrentProfileId.mockImplementation(
      async ({ request }) => profiles.get(request) ?? null
    );
    const access = new WorkflowAccessControlService(core, {
      getWorkflowDocumentWithVersion: jest.fn(),
      writeWorkflowDocumentWithOcc: jest.fn(),
    });
    mockWorkflowsService.getAccessControl.mockResolvedValue(access);
    mockWorkflowsService.getWorkflowsByIds.mockResolvedValue([
      {
        ...workflow,
        id: 'private',
        owner_id: 'owner',
        access_control: {
          access_mode: 'private',
          entries: [{ type: 'user', id: 'executor', role: 'executor', added_at: '2026-09-17' }],
        },
      },
      { ...workflow, id: 'public' },
    ]);
    const requests = [owner, executor, outsider];
    const results = await api.getWorkflowsByIdsForRequests(
      Array.from({ length: 100 }, (_, i) => ({
        ids: ['private', 'public'],
        spaceId: 'default',
        request: requests[i % requests.length],
      }))
    );
    expect(mockWorkflowsService.getWorkflowsByIds).toHaveBeenCalledTimes(1);
    expect(mockWorkflowsService.getWorkflowsByIds).toHaveBeenCalledWith(
      ['private', 'public'],
      'default'
    );
    expect(core.userProfile.getCurrentProfileId).toHaveBeenCalledTimes(3);
    for (const [index, result] of results.entries()) {
      expect(result.status).toBe('fulfilled');
      if (result.status === 'fulfilled') {
        expect(result.value.map(({ id }) => id)).toEqual(
          index % 3 === 2 ? ['public'] : ['private', 'public']
        );
      }
    }
    expect(core.security.audit.asScoped(outsider).log).not.toHaveBeenCalled();
    const client = api.getClient(executor);
    await expect(client.getWorkflowsByIds(['private', 'public'], 'default')).resolves.toEqual(
      results[1].status === 'fulfilled' ? results[1].value : []
    );
  });

  it('keeps batch lookup failures in their own space', async () => {
    const workflow = await mockWorkflowsService.getWorkflow('workflow-123', 'default');
    if (!workflow) throw new Error('Missing workflow fixture');
    const error = new Error('lookup failed');
    mockWorkflowsService.getWorkflowsByIds.mockImplementation(async (_ids, spaceId) => {
      if (spaceId === 'broken') throw error;
      return [{ ...workflow, id: 'workflow-1' }];
    });
    const result = await api.getWorkflowsByIdsForRequests(
      ['broken', 'working'].map((spaceId) => ({
        ids: ['workflow-1'],
        spaceId,
        request: mockRequest,
      }))
    );
    expect(result[0]).toEqual({ status: 'rejected', reason: error });
    expect(result[1]).toEqual({
      status: 'fulfilled',
      value: [expect.objectContaining({ id: 'workflow-1' })],
    });
  });

  describe('delegation', () => {
    it('delegates disableAllWorkflows with spaceId and request', async () => {
      mockWorkflowsService.disableAllWorkflows.mockResolvedValue({
        total: 2,
        disabled: 2,
        failures: [],
      });

      const result = await api.disableAllWorkflows('my-space', mockRequest);

      expect(mockWorkflowsService.disableAllWorkflows).toHaveBeenCalledWith(
        'my-space',
        mockRequest
      );
      expect(result).toEqual({ total: 2, disabled: 2, failures: [] });
    });

    it('delegates getHistoryForWorkflow with pagination options', async () => {
      const history = { page: 2, perPage: 10, total: 1, items: [] };
      mockWorkflowsService.getHistoryForWorkflow.mockResolvedValue(history);

      const result = await api.getHistoryForWorkflow('wf-1', 'default', {
        request: mockRequest,
        page: 2,
        perPage: 10,
      });

      expect(mockWorkflowsService.getHistoryForWorkflow).toHaveBeenCalledWith('wf-1', 'default', {
        request: mockRequest,
        page: 2,
        perPage: 10,
      });
      expect(result).toBe(history);
    });
  });

  describe('scheduleWorkflow', () => {
    it('should pass event-driven trigger id (TriggerId) through to execution engine context', async () => {
      const workflow = {
        id: 'wf-1',
        name: 'Test Workflow',
        enabled: true,
        definition: { triggers: [{ type: 'cases.updated' }], steps: [] },
        yaml: 'name: Test Workflow\ntriggers: [{ type: "cases.updated" }]\nsteps: []',
      };
      const spaceId = 'default';
      const eventPayload = { caseId: 'case-1', status: 'open' };
      const inputs = { event: eventPayload };
      const triggeredBy = 'cases.updated';

      const result = await api.scheduleWorkflow(
        workflow as any,
        spaceId,
        inputs,
        mockRequest,
        triggeredBy
      );

      const engine = await mockWorkflowsService.getWorkflowsExecutionEngine();
      expect(engine.scheduleWorkflow).toHaveBeenCalledTimes(1);
      const [passedWorkflow, passedContext, passedRequest] = (engine.scheduleWorkflow as jest.Mock)
        .mock.calls[0];
      expect(passedWorkflow).toEqual(workflow);
      expect(passedContext.triggeredBy).toBe('cases.updated');
      expect(passedContext.spaceId).toBe(spaceId);
      expect(passedContext.event).toEqual(eventPayload);
      expect(passedRequest).toBe(mockRequest);
      expect(result).toBe('sched-exec-id');
    });

    it('passes schedule metadata through to the execution engine context', async () => {
      const workflow = {
        id: 'wf-1',
        name: 'Test Workflow',
        enabled: true,
        definition: { triggers: [{ type: 'cases.updated' }], steps: [] },
        yaml: 'name: Test Workflow\ntriggers: [{ type: "cases.updated" }]\nsteps: []',
      };
      const scheduleMeta = {
        eventDispatchTimestamp: '2024-01-01T00:00:00.000Z',
        eventTriggerId: 'cases.updated',
      };

      await api.scheduleWorkflow(
        workflow as any,
        'default',
        { event: { caseId: '1' } },
        mockRequest,
        'cases.updated',
        scheduleMeta
      );

      const engine = await mockWorkflowsService.getWorkflowsExecutionEngine();
      const [, passedContext] = (engine.scheduleWorkflow as jest.Mock).mock.calls[0];
      expect(passedContext.metadata).toEqual(scheduleMeta);
    });

    it('refuses a delegated-identity-only workflow before the engine schedules it', async () => {
      const workflow = {
        id: 'system-security-attack-discovery-worker',
        name: 'Attack Discovery Runner',
        enabled: true,
        definition: {
          triggers: [{ type: 'manual' }],
          steps: [
            {
              name: 'run_generation',
              type: 'workflow.execute',
              with: { 'workflow-id': 'child', 'run-as-mode': 'inherit' },
            },
          ],
        },
        yaml: 'name: Attack Discovery Runner',
      };

      await expect(
        api.scheduleWorkflow(
          workflow as any,
          'default',
          { event: { alerts: [{}] } },
          mockRequest,
          'alert'
        )
      ).rejects.toBeInstanceOf(WorkflowRequiresDelegatedIdentityError);

      const engine = await mockWorkflowsService.getWorkflowsExecutionEngine();
      expect(engine.scheduleWorkflow).not.toHaveBeenCalled();
    });
  });

  describe('bulkScheduleWorkflow', () => {
    const workflowA = {
      id: 'wf-a',
      name: 'Workflow A',
      enabled: true,
      definition: { triggers: [{ type: 'manual' }], steps: [] },
      yaml: 'name: Workflow A',
    };
    const workflowB = {
      id: 'wf-b',
      name: 'Workflow B',
      enabled: true,
      definition: { triggers: [{ type: 'manual' }], steps: [] },
      yaml: 'name: Workflow B',
    };

    it('returns an empty result and forwards an empty array to the engine', async () => {
      mockWorkflowsExecutionEngine.bulkScheduleWorkflow.mockResolvedValue([]);

      const result = await api.bulkScheduleWorkflow([], mockRequest);

      expect(result).toEqual([]);
      expect(mockWorkflowsExecutionEngine.bulkScheduleWorkflow).toHaveBeenCalledWith(
        [],
        mockRequest
      );
    });

    it('forwards items to the engine with a single per-batch call and the expected context shape', async () => {
      const engineResults = [
        { status: 'scheduled' as const, workflowExecutionId: 'exec-1' },
        { status: 'scheduled' as const, workflowExecutionId: 'exec-2' },
      ];
      mockWorkflowsExecutionEngine.bulkScheduleWorkflow.mockResolvedValue(engineResults);

      const result = await api.bulkScheduleWorkflow(
        [
          {
            workflow: workflowA as any,
            spaceId: 'space-one',
            inputs: { event: { k: 1 }, manualKey: 'a' },
            triggeredBy: 'trigger-a',
          },
          {
            workflow: workflowB as any,
            spaceId: 'space-two',
            inputs: { event: { k: 2 } },
            triggeredBy: 'trigger-b',
          },
        ],
        mockRequest
      );

      expect(result).toBe(engineResults);
      expect(mockWorkflowsExecutionEngine.bulkScheduleWorkflow).toHaveBeenCalledTimes(1);

      const [passedItems, passedRequest] =
        mockWorkflowsExecutionEngine.bulkScheduleWorkflow.mock.calls[0];
      expect(passedRequest).toBe(mockRequest);
      expect(passedItems).toEqual([
        {
          workflow: workflowA,
          context: {
            event: { k: 1 },
            spaceId: 'space-one',
            inputs: { manualKey: 'a' },
            triggeredBy: 'trigger-a',
          },
        },
        {
          workflow: workflowB,
          context: {
            event: { k: 2 },
            spaceId: 'space-two',
            inputs: {},
            triggeredBy: 'trigger-b',
          },
        },
      ]);
    });

    it('passes optional metadata on each item into the forwarded execution context', async () => {
      mockWorkflowsExecutionEngine.bulkScheduleWorkflow.mockResolvedValue([
        { status: 'scheduled', workflowExecutionId: 'exec-meta' },
      ]);

      const meta = {
        eventDispatchTimestamp: '2024-01-01T00:00:00.000Z',
        eventTriggerId: 'cases.updated',
        eventId: 'evt-1',
      };

      await api.bulkScheduleWorkflow(
        [
          {
            workflow: workflowA as any,
            spaceId: 'default',
            inputs: { event: { x: 1 } },
            triggeredBy: 'cases.updated',
            metadata: meta,
          },
        ],
        mockRequest
      );

      const [passedItems] = mockWorkflowsExecutionEngine.bulkScheduleWorkflow.mock.calls[0];
      expect(passedItems).toHaveLength(1);
      expect(passedItems[0].context.metadata).toEqual(meta);
    });

    it('passes the engine result through unchanged (order + per-item errors)', async () => {
      const engineResults = [
        { status: 'scheduled' as const, workflowExecutionId: 'exec-ok' },
        {
          status: 'error' as const,
          error: { message: 'schedule failed', code: 'SCHEDULE_ERR' },
        },
        { status: 'scheduled' as const, workflowExecutionId: 'exec-ok-2' },
      ];
      mockWorkflowsExecutionEngine.bulkScheduleWorkflow.mockResolvedValue(engineResults);

      const result = await api.bulkScheduleWorkflow(
        [
          { workflow: workflowA as any, spaceId: 'default', inputs: {}, triggeredBy: 't1' },
          { workflow: workflowB as any, spaceId: 'default', inputs: {}, triggeredBy: 't2' },
          { workflow: workflowA as any, spaceId: 'default', inputs: {}, triggeredBy: 't3' },
        ],
        mockRequest
      );

      expect(result).toBe(engineResults);
    });

    it('returns a per-item error for a delegated-identity workflow and still schedules the rest', async () => {
      const delegated = {
        id: 'system-security-attack-discovery-worker',
        name: 'Attack Discovery Runner',
        enabled: true,
        definition: {
          triggers: [{ type: 'manual' }],
          steps: [
            {
              name: 'run_generation',
              type: 'workflow.execute',
              with: { 'workflow-id': 'child', 'run-as-mode': 'inherit' },
            },
          ],
        },
        yaml: 'name: Attack Discovery Runner',
      };
      const engineResults = [{ status: 'scheduled' as const, workflowExecutionId: 'exec-ok' }];
      mockWorkflowsExecutionEngine.bulkScheduleWorkflow.mockResolvedValue(engineResults);

      const result = await api.bulkScheduleWorkflow(
        [
          { workflow: delegated as any, spaceId: 'default', inputs: {}, triggeredBy: 'alert' },
          { workflow: workflowA as any, spaceId: 'default', inputs: {}, triggeredBy: 'alert' },
        ],
        mockRequest
      );

      expect(result[0]).toEqual({
        status: 'error',
        error: { message: expect.stringContaining('cannot be run standalone') },
      });
      expect(result[1]).toEqual(engineResults[0]);
      const [passedItems] = mockWorkflowsExecutionEngine.bulkScheduleWorkflow.mock.calls[0];
      expect(passedItems).toHaveLength(1);
      expect(passedItems[0].workflow).toBe(workflowA);
    });

    it('does not call the engine when every item requires a delegated identity', async () => {
      const delegated = {
        id: 'system-security-attack-discovery-worker',
        name: 'Attack Discovery Runner',
        enabled: true,
        definition: {
          steps: [
            {
              name: 'run_generation',
              type: 'workflow.execute',
              with: { 'workflow-id': 'child', 'run-as-mode': 'inherit' },
            },
          ],
        },
        yaml: 'name: Attack Discovery Runner',
      };

      const result = await api.bulkScheduleWorkflow(
        [{ workflow: delegated as any, spaceId: 'default', inputs: {}, triggeredBy: 'alert' }],
        mockRequest
      );

      expect(mockWorkflowsExecutionEngine.bulkScheduleWorkflow).not.toHaveBeenCalled();
      expect(result[0]?.status).toBe('error');
    });
  });

  describe('resumeWorkflowExecution (consolidated HITL claim)', () => {
    const claim = {
      respondedBy: 'elastic',
      respondedAt: '2026-04-29T10:00:00.000Z',
      channel: 'inbox',
    };

    beforeEach(() => {
      mockWorkflowsExecutionEngine.resumeWorkflowExecution.mockResolvedValue({ resumedBy: 'user' });
      (mockWorkflowsService.markStepAsResponded as jest.Mock).mockResolvedValue(claim);
      mockWorkflowsService.releaseHitlStepClaim.mockResolvedValue(true);
    });

    it('claims the caller-supplied step before resuming and forwards the channel', async () => {
      const result = await api.resumeWorkflowExecution(
        'run-1',
        'default',
        { approved: true },
        mockRequest,
        { channel: 'agent_builder', stepExecutionId: 'step-exec-1' }
      );

      expect(mockWorkflowsService.getWaitingStepExecutionId).not.toHaveBeenCalled();
      expect(mockWorkflowsService.markStepAsResponded).toHaveBeenCalledWith(
        'step-exec-1',
        'run-1',
        mockRequest,
        'agent_builder',
        'default',
        undefined
      );
      const claimOrder = (mockWorkflowsService.markStepAsResponded as jest.Mock).mock
        .invocationCallOrder[0];
      const resumeOrder = (mockWorkflowsExecutionEngine.resumeWorkflowExecution as jest.Mock).mock
        .invocationCallOrder[0];
      expect(claimOrder).toBeLessThan(resumeOrder);
      expect(result).toEqual({ resumedBy: 'user' });
    });

    it('resolves the waiting step and leaves channel unset when none is supplied', async () => {
      (mockWorkflowsService.getWaitingStepExecutionId as jest.Mock).mockResolvedValue(
        'step-exec-9'
      );

      await api.resumeWorkflowExecution('run-1', 'default', { approved: true }, mockRequest);

      expect(mockWorkflowsService.getWaitingStepExecutionId).toHaveBeenCalledWith(
        'run-1',
        'default'
      );
      expect(mockWorkflowsService.markStepAsResponded).toHaveBeenCalledWith(
        'step-exec-9',
        'run-1',
        mockRequest,
        undefined,
        'default',
        undefined
      );
    });

    it('refreshes the claim immediately only for a fast resume', async () => {
      await api.resumeWorkflowExecution('run-1', 'default', { approved: true }, mockRequest, {
        stepExecutionId: 'step-exec-1',
        fastResume: true,
      });
      await api.resumeWorkflowExecution('run-2', 'default', { approved: true }, mockRequest, {
        stepExecutionId: 'step-exec-2',
      });

      expect(mockWorkflowsService.markStepAsResponded).toHaveBeenNthCalledWith(
        1,
        'step-exec-1',
        'run-1',
        mockRequest,
        undefined,
        'default',
        { refreshImmediately: true }
      );
      expect(mockWorkflowsService.markStepAsResponded).toHaveBeenNthCalledWith(
        2,
        'step-exec-2',
        'run-2',
        mockRequest,
        undefined,
        'default',
        undefined
      );
    });

    it('passes a fast resume opt-in to the engine and nothing otherwise', async () => {
      await api.resumeWorkflowExecution('run-1', 'default', { approved: true }, mockRequest, {
        stepExecutionId: 'step-exec-1',
        fastResume: true,
      });
      await api.resumeWorkflowExecution('run-2', 'default', { approved: true }, mockRequest, {
        stepExecutionId: 'step-exec-2',
      });

      expect(mockWorkflowsExecutionEngine.resumeWorkflowExecution).toHaveBeenNthCalledWith(
        1,
        'run-1',
        'default',
        { approved: true },
        mockRequest,
        { fastResume: true, stepExecutionId: 'step-exec-1' }
      );
      expect(mockWorkflowsExecutionEngine.resumeWorkflowExecution).toHaveBeenNthCalledWith(
        2,
        'run-2',
        'default',
        { approved: true },
        mockRequest,
        { stepExecutionId: 'step-exec-2' }
      );
    });

    it('throws a conflict and never resumes when the first-writer-wins claim is lost', async () => {
      (mockWorkflowsService.markStepAsResponded as jest.Mock).mockResolvedValue(null);

      await expect(
        api.resumeWorkflowExecution('run-1', 'default', { approved: true }, mockRequest, {
          stepExecutionId: 'step-exec-1',
        })
      ).rejects.toThrow(/already responded to or no longer waiting for input/);

      expect(mockWorkflowsService.getWaitingStepExecutionId).not.toHaveBeenCalled();
      expect(mockWorkflowsExecutionEngine.resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    describe('debug runs', () => {
      beforeEach(async () => {
        mockWorkflowsService.getWorkflowExecution.mockResolvedValue({
          id: 'run-1',
          workflowId: 'workflow-123',
          isTestRun: true,
          context: { debug: { enabled: true } },
        } as any);
        mockWorkflowsService.getStepExecution = jest
          .fn()
          .mockResolvedValue({ state: { breakpointPaused: true } });
        const access = await mockWorkflowsService.getAccessControl();
        jest.mocked(access.assertAccess).mockImplementation(async (_workflow, operation) => {
          if (operation === 'edit') throw new WorkflowAccessDeniedError();
        });
      });

      it('requires edit access to override step input at a breakpoint', async () => {
        await expect(
          api.resumeWorkflowExecution('run-1', 'default', { message: 'changed' }, mockRequest, {
            stepExecutionId: 'step-exec-1',
          })
        ).rejects.toThrow(WorkflowAccessDeniedError);

        expect(mockWorkflowsService.markStepAsResponded).not.toHaveBeenCalled();
        expect(mockWorkflowsExecutionEngine.resumeWorkflowExecution).not.toHaveBeenCalled();
      });

      it('allows continuing from a breakpoint with execute access', async () => {
        await api.resumeWorkflowExecution('run-1', 'default', {}, mockRequest, {
          stepExecutionId: 'step-exec-1',
        });

        expect(mockWorkflowsExecutionEngine.resumeWorkflowExecution).toHaveBeenCalled();
      });

      it('allows answering a wait step with execute access', async () => {
        mockWorkflowsService.getStepExecution.mockResolvedValue({ state: {} } as any);

        await api.resumeWorkflowExecution('run-1', 'default', { approved: true }, mockRequest, {
          stepExecutionId: 'step-exec-1',
        });

        expect(mockWorkflowsExecutionEngine.resumeWorkflowExecution).toHaveBeenCalled();
      });
    });

    it('throws a conflict and never resumes when no waiting step can be resolved', async () => {
      (mockWorkflowsService.getWaitingStepExecutionId as jest.Mock).mockResolvedValue(null);

      await expect(
        api.resumeWorkflowExecution('run-1', 'default', { approved: true }, mockRequest)
      ).rejects.toThrow(/waiting step not found/);

      expect(mockWorkflowsService.markStepAsResponded).not.toHaveBeenCalled();
      expect(mockWorkflowsExecutionEngine.resumeWorkflowExecution).not.toHaveBeenCalled();
    });

    it('emits resume audit via setAuditLog on success and failure', async () => {
      const audit = {
        logExecutionResumed: jest.fn(),
        logExecutionCanceled: jest.fn(),
      };
      api.setAuditLog(audit as any);

      await api.resumeWorkflowExecution('run-1', 'default', { approved: true }, mockRequest, {
        channel: 'agent_builder',
        stepExecutionId: 'step-exec-1',
      });

      expect(audit.logExecutionResumed).toHaveBeenCalledWith(mockRequest, {
        executionId: 'run-1',
        resumedBy: 'user',
        channel: 'agent_builder',
      });

      audit.logExecutionResumed.mockClear();
      (mockWorkflowsService.markStepAsResponded as jest.Mock).mockResolvedValueOnce(null);

      await expect(
        api.resumeWorkflowExecution('run-1', 'default', { approved: true }, mockRequest, {
          channel: 'inbox',
          stepExecutionId: 'step-exec-1',
        })
      ).rejects.toThrow(WorkflowExecutionInvalidStatusError);

      expect(audit.logExecutionResumed).toHaveBeenCalledWith(mockRequest, {
        executionId: 'run-1',
        channel: 'inbox',
        error: expect.any(WorkflowExecutionInvalidStatusError),
      });
    });

    describe('claim release', () => {
      let audit: { logExecutionResumed: jest.Mock; logExecutionCanceled: jest.Mock };

      const resume = () =>
        api.resumeWorkflowExecution('run-1', 'default', { approved: true }, mockRequest, {
          channel: 'inbox',
          stepExecutionId: 'step-exec-1',
        });

      beforeEach(() => {
        audit = { logExecutionResumed: jest.fn(), logExecutionCanceled: jest.fn() };
        api.setAuditLog(audit as any);
      });

      it('resolves the engine before claiming so a failed lookup cannot strand the claim', async () => {
        const lookupError = new Error('engine unavailable');
        jest
          .spyOn(mockWorkflowsService, 'getWorkflowsExecutionEngine')
          .mockRejectedValue(lookupError);

        await expect(resume()).rejects.toBe(lookupError);

        expect(mockWorkflowsService.markStepAsResponded).not.toHaveBeenCalled();
        expect(mockWorkflowsService.releaseHitlStepClaim).not.toHaveBeenCalled();
      });

      it('releases the claim and rethrows the original error when the resume was not applied', async () => {
        const cause = new Error('task manager unavailable');
        mockWorkflowsExecutionEngine.resumeWorkflowExecution.mockRejectedValue(
          new WorkflowResumeNotAppliedError('run-1', cause)
        );

        await expect(resume()).rejects.toBe(cause);

        expect(mockWorkflowsService.releaseHitlStepClaim).toHaveBeenCalledWith(
          'step-exec-1',
          claim,
          'default'
        );
        expect(audit.logExecutionResumed).toHaveBeenCalledWith(mockRequest, {
          executionId: 'run-1',
          channel: 'inbox',
          error: cause,
          claimReleased: true,
        });
      });

      it('releases the claim and rethrows a WorkflowExecutionNotFoundError', async () => {
        const engineError = new WorkflowExecutionNotFoundError('run-1');
        mockWorkflowsExecutionEngine.resumeWorkflowExecution.mockRejectedValue(engineError);

        await expect(resume()).rejects.toBe(engineError);

        expect(mockWorkflowsService.releaseHitlStepClaim).toHaveBeenCalledWith(
          'step-exec-1',
          claim,
          'default'
        );
        expect(audit.logExecutionResumed).toHaveBeenCalledWith(mockRequest, {
          executionId: 'run-1',
          channel: 'inbox',
          error: engineError,
          claimReleased: true,
        });
      });

      it.each([
        ['is not waiting for input', 'completed'],
        ['has already finished', 'waiting_for_input (already finished at 2026-10-20T15:55:00Z)'],
      ])('keeps the claim when the execution %s', async (_case, status) => {
        const engineError = new WorkflowExecutionInvalidStatusError(
          'run-1',
          status,
          'waiting_for_input'
        );
        mockWorkflowsExecutionEngine.resumeWorkflowExecution.mockRejectedValue(engineError);

        await expect(resume()).rejects.toBe(engineError);

        expect(mockWorkflowsService.releaseHitlStepClaim).not.toHaveBeenCalled();
        expect(audit.logExecutionResumed).toHaveBeenCalledWith(mockRequest, {
          executionId: 'run-1',
          channel: 'inbox',
          error: engineError,
        });
      });

      it('audits claimReleased: false when the step no longer holds the claim', async () => {
        const cause = new Error('task manager unavailable');
        mockWorkflowsExecutionEngine.resumeWorkflowExecution.mockRejectedValue(
          new WorkflowResumeNotAppliedError('run-1', cause)
        );
        mockWorkflowsService.releaseHitlStepClaim.mockResolvedValue(false);

        await expect(resume()).rejects.toBe(cause);

        expect(audit.logExecutionResumed).toHaveBeenCalledWith(mockRequest, {
          executionId: 'run-1',
          channel: 'inbox',
          error: cause,
          claimReleased: false,
        });
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('Did not release the claim on step execution step-exec-1')
        );
      });

      it('keeps the claim when the engine does not confirm that nothing is pending', async () => {
        const engineError = new Error('handoff outcome unknown');
        mockWorkflowsExecutionEngine.resumeWorkflowExecution.mockRejectedValue(engineError);

        await expect(resume()).rejects.toBe(engineError);

        expect(mockWorkflowsService.releaseHitlStepClaim).not.toHaveBeenCalled();
        expect(audit.logExecutionResumed).toHaveBeenCalledWith(mockRequest, {
          executionId: 'run-1',
          channel: 'inbox',
          error: engineError,
        });
        expect(audit.logExecutionResumed.mock.calls[0][1].claimReleased).toBeUndefined();
      });

      it('still throws the original error when releasing the claim fails', async () => {
        const cause = new Error('task manager unavailable');
        mockWorkflowsExecutionEngine.resumeWorkflowExecution.mockRejectedValue(
          new WorkflowResumeNotAppliedError('run-1', cause)
        );
        mockWorkflowsService.releaseHitlStepClaim.mockRejectedValue(
          new Error('cluster unavailable')
        );

        await expect(resume()).rejects.toBe(cause);

        expect(audit.logExecutionResumed).toHaveBeenCalledWith(mockRequest, {
          executionId: 'run-1',
          channel: 'inbox',
          error: cause,
          claimReleased: false,
        });
        expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('cluster unavailable'));
      });

      it('does not release the claim when the resume succeeds', async () => {
        await expect(resume()).resolves.toEqual({ resumedBy: 'user' });

        expect(mockWorkflowsService.releaseHitlStepClaim).not.toHaveBeenCalled();
        expect(audit.logExecutionResumed).toHaveBeenCalledWith(mockRequest, {
          executionId: 'run-1',
          resumedBy: 'user',
          channel: 'inbox',
        });
      });
    });
  });

  describe('cancelWorkflowExecution / cancelAllActiveWorkflowExecutions audit', () => {
    it('emits cancel audit with channel on single cancel success and failure', async () => {
      const audit = {
        logExecutionResumed: jest.fn(),
        logExecutionCanceled: jest.fn(),
      };
      api.setAuditLog(audit as any);
      mockWorkflowsExecutionEngine.cancelWorkflowExecution.mockResolvedValue(undefined);

      await api.cancelWorkflowExecution('run-1', 'default', mockRequest, {
        channel: 'kibana_execution_view',
      });

      expect(audit.logExecutionCanceled).toHaveBeenCalledWith(mockRequest, {
        executionId: 'run-1',
        channel: 'kibana_execution_view',
      });

      audit.logExecutionCanceled.mockClear();
      const boom = new Error('cancel failed');
      mockWorkflowsExecutionEngine.cancelWorkflowExecution.mockRejectedValueOnce(boom);

      await expect(
        api.cancelWorkflowExecution('run-1', 'default', mockRequest, {
          channel: 'kibana_execution_view',
        })
      ).rejects.toThrow(boom);

      expect(audit.logExecutionCanceled).toHaveBeenCalledWith(mockRequest, {
        executionId: 'run-1',
        channel: 'kibana_execution_view',
        error: boom,
      });
    });

    it('emits cancel audit per cancelled id from cancelAll', async () => {
      const audit = {
        logExecutionResumed: jest.fn(),
        logExecutionCanceled: jest.fn(),
      };
      api.setAuditLog(audit as any);
      mockWorkflowsService.getWorkflow.mockResolvedValue({ id: 'wf-1' } as WorkflowDetailDto);
      mockWorkflowsExecutionEngine.cancelAllActiveWorkflowExecutions.mockImplementation(
        async ({ onCancelled }) => {
          onCancelled?.('run-a');
          onCancelled?.('run-b');
        }
      );

      await api.cancelAllActiveWorkflowExecutions('wf-1', 'default', mockRequest, {
        channel: 'kibana_execution_view',
      });

      expect(audit.logExecutionCanceled).toHaveBeenCalledTimes(2);
      expect(audit.logExecutionCanceled).toHaveBeenNthCalledWith(1, mockRequest, {
        executionId: 'run-a',
        channel: 'kibana_execution_view',
      });
      expect(audit.logExecutionCanceled).toHaveBeenNthCalledWith(2, mockRequest, {
        executionId: 'run-b',
        channel: 'kibana_execution_view',
      });
    });

    it('emits bulk-cancel failure audit with workflowId, not executionId', async () => {
      const audit = {
        logExecutionResumed: jest.fn(),
        logExecutionCanceled: jest.fn(),
      };
      api.setAuditLog(audit as any);
      mockWorkflowsService.getWorkflow.mockResolvedValue({ id: 'wf-1' } as WorkflowDetailDto);
      const boom = new Error('bulk cancel failed');
      mockWorkflowsExecutionEngine.cancelAllActiveWorkflowExecutions.mockRejectedValueOnce(boom);

      await expect(
        api.cancelAllActiveWorkflowExecutions('wf-1', 'default', mockRequest, {
          channel: 'kibana_execution_view',
        })
      ).rejects.toThrow(boom);

      expect(audit.logExecutionCanceled).toHaveBeenCalledWith(mockRequest, {
        workflowId: 'wf-1',
        channel: 'kibana_execution_view',
        error: boom,
      });
    });
  });

  describe('external resume API-owned audit', () => {
    it('emits resume audit with channel=external on success and failure', async () => {
      const audit = {
        logExecutionResumed: jest.fn(),
        logExecutionCanceled: jest.fn(),
      };
      api.setAuditLog(audit as any);

      mockResumeExternallyWithInput.mockResolvedValueOnce({
        resumedBy: 'external_resume:step-1',
      });

      const result = await api.resumeWorkflowExecutionExternallyWithInput({
        token: 'tok',
        executionId: 'run-1',
        stepId: 'step-1',
        spaceId: 'default',
        input: { approved: true },
        request: mockRequest,
      });

      expect(result).toEqual({ resumedBy: 'external_resume:step-1' });
      expect(audit.logExecutionResumed).toHaveBeenCalledWith(mockRequest, {
        executionId: 'run-1',
        resumedBy: 'external_resume:step-1',
        channel: 'external',
      });

      audit.logExecutionResumed.mockClear();
      mockResumeExternallyViaGet.mockRejectedValueOnce(new Error('external resume failed'));

      await expect(
        api.resumeWorkflowExecutionExternallyViaGet({
          token: 'tok',
          executionId: 'run-1',
          stepId: 'step-1',
          spaceId: 'default',
          query: { approved: true },
          request: mockRequest,
        })
      ).rejects.toThrow('external resume failed');

      expect(audit.logExecutionResumed).toHaveBeenCalledWith(mockRequest, {
        executionId: 'run-1',
        channel: 'external',
        error: expect.any(Error),
      });
    });
  });
});
