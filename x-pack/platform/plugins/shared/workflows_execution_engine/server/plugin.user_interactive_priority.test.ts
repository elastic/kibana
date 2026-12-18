/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { coreMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { TaskPriority } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { ExecutionStatus, type WorkflowExecutionEngineModel } from '@kbn/workflows';
import { WorkflowResumeNotAppliedError } from '@kbn/workflows/common/errors';
import { INTERNAL_TEST_WORKFLOW_ID } from '@kbn/workflows/server';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/server/mocks';
import { WorkflowsExecutionEnginePlugin } from './plugin';
import { getWorkflowWakeTaskId } from './workflow_task_manager/workflow_task_manager';

jest.mock('./repositories/data_access_layer', () => {
  const actual = jest.requireActual('./repositories/data_access_layer');
  const { createDataClientJestMock } = jest.requireActual('./test_utils/data_client_jest_mock');
  return {
    ...actual,
    createDataClientBundle: jest.fn(() => createDataClientJestMock()),
  };
});
jest.mock('./lib/check_license', () => ({
  checkLicense: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('./lib/get_user', () => ({
  getAuthenticatedUser: jest.fn().mockResolvedValue({
    executedBy: 'test-user',
    user: { name: 'Test User', username: 'test-user' },
  }),
}));

const mockBulkCreateWorkflowExecutions = jest.fn();
const mockCreateWorkflowExecution = jest.fn().mockResolvedValue(undefined);
const mockGetWorkflowExecutionById = jest.fn();
const mockUpdateWorkflowExecution = jest.fn().mockResolvedValue(undefined);
const mockTryRevertResumeContext = jest.fn();
jest.mock('./repositories/workflow_execution_repository', () => ({
  WorkflowExecutionRepository: jest.fn().mockImplementation(() => ({
    bulkCreateWorkflowExecutions: mockBulkCreateWorkflowExecutions,
    createWorkflowExecution: mockCreateWorkflowExecution,
    getWorkflowExecutionById: mockGetWorkflowExecutionById,
    updateWorkflowExecution: mockUpdateWorkflowExecution,
    tryRevertResumeContext: mockTryRevertResumeContext,
  })),
}));

const mockAreWorkflowsEnabled = jest.fn();
const mockGetWorkflow = jest.fn();
const mockGetWorkflowExecutionStates = jest.fn();
const mockIsWorkflowEnabled = jest.fn().mockResolvedValue(true);
jest.mock('@kbn/workflows', () => {
  const actual = jest.requireActual('@kbn/workflows');
  return {
    ...actual,
    WorkflowRepository: jest.fn().mockImplementation(() => ({
      areWorkflowsEnabled: mockAreWorkflowsEnabled,
      getWorkflow: mockGetWorkflow,
      getWorkflowExecutionStates: mockGetWorkflowExecutionStates,
      isWorkflowEnabled: mockIsWorkflowEnabled,
    })),
  };
});

const mockConcurrencyCheckConcurrency = jest.fn();
jest.mock('./concurrency/concurrency_manager', () => ({
  ConcurrencyManager: jest.fn().mockImplementation(() => ({
    checkConcurrency: mockConcurrencyCheckConcurrency,
    evaluateConcurrencyKey: jest.fn().mockReturnValue(null),
  })),
}));

const createWorkflow = (
  id: string,
  overrides: Partial<WorkflowExecutionEngineModel> = {}
): WorkflowExecutionEngineModel => ({
  id,
  name: `Workflow ${id}`,
  enabled: true,
  definition: {
    name: `Workflow ${id}`,
    enabled: true,
    version: '1',
    triggers: [{ type: 'manual' }],
    steps: [],
  },
  yaml: `name: Workflow ${id}`,
  isTestRun: false,
  ...overrides,
});

const scheduledPriority = (
  taskManager: ReturnType<typeof taskManagerMock.createStart>,
  callIndex = 0
): unknown => taskManager.schedule.mock.calls[callIndex]?.[0]?.priority;

describe('user-interactive task priority', () => {
  let pluginStart: Awaited<ReturnType<WorkflowsExecutionEnginePlugin['start']>>;
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  let workflowsExtensions: ReturnType<typeof workflowsExtensionsMock.createStart>;
  const request = {} as KibanaRequest;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockConcurrencyCheckConcurrency.mockResolvedValue(true);
    mockAreWorkflowsEnabled.mockResolvedValue(new Map<string, boolean>());
    mockGetWorkflow.mockResolvedValue(undefined);
    mockGetWorkflowExecutionStates.mockResolvedValue(new Map());
    mockIsWorkflowEnabled.mockResolvedValue(true);
    mockCreateWorkflowExecution.mockResolvedValue(undefined);
    mockUpdateWorkflowExecution.mockResolvedValue(undefined);

    const initializerContext = coreMock.createPluginInitializerContext({
      logging: { console: false },
      storage: { source: 'plain_index', dataRetention: '90d' },
      eventDriven: { enabled: true, logEvents: true, maxChainDepth: 10 },
    });
    const plugin = new WorkflowsExecutionEnginePlugin(initializerContext);

    const coreSetup = coreMock.createSetup();
    plugin.setup(coreSetup as any, {
      taskManager: taskManagerMock.createSetup(),
      cloud: {} as any,
      workflowsExtensions: { registerConnectorAdapter: jest.fn() } as any,
    });

    const coreStart = coreMock.createStart();
    taskManager = taskManagerMock.createStart();
    taskManager.schedule.mockImplementation(async (task) => task as any);
    taskManager.bulkSchedule.mockImplementation(async (tasks) => tasks as any);
    taskManager.ensureScheduled.mockResolvedValue({ id: 'scheduled-task' } as any);
    taskManager.runSoon.mockResolvedValue({ id: 'scheduled-task', conflict: false } as any);
    taskManager.bulkGet.mockResolvedValue([]);
    workflowsExtensions = workflowsExtensionsMock.createStart();
    pluginStart = plugin.start(coreStart, {
      taskManager,
      actions: {} as any,
      cloud: {} as any,
      workflowsExtensions,
      licensing: licensingMock.createStart(),
    });
  });

  describe('workflow:run', () => {
    it('schedules a user-interactive executeWorkflow at UserInteractive priority', async () => {
      await pluginStart.executeWorkflow(
        createWorkflow('wf-ui'),
        { spaceId: 'default', isUserInteractive: true },
        request
      );

      expect(taskManager.schedule).toHaveBeenCalledTimes(1);
      expect(scheduledPriority(taskManager)).toBe(TaskPriority.UserInteractive);
      expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          context: expect.objectContaining({ isUserInteractive: true }),
        }),
        expect.anything()
      );
    });

    it('schedules executeWorkflow at Standard priority when the flag is omitted', async () => {
      await pluginStart.executeWorkflow(
        createWorkflow('wf-default'),
        { spaceId: 'default' },
        request
      );

      expect(taskManager.schedule).toHaveBeenCalledTimes(1);
      expect(scheduledPriority(taskManager)).toBe(TaskPriority.Standard);
    });

    it('schedules child workflow-step executions at Standard priority', async () => {
      await pluginStart.executeWorkflow(
        createWorkflow('wf-child'),
        { spaceId: 'default', triggeredBy: 'workflow-step' },
        request
      );

      expect(taskManager.schedule).toHaveBeenCalledTimes(1);
      expect(scheduledPriority(taskManager)).toBe(TaskPriority.Standard);
    });

    it('schedules a fast-resume child at UserInteractive priority and requests an immediate claim', async () => {
      await pluginStart.executeWorkflow(
        createWorkflow('wf-fast-child'),
        {
          spaceId: 'default',
          triggeredBy: 'workflow-step',
          fastResumeUntil: Date.now() + 60_000,
        },
        request
      );

      expect(scheduledPriority(taskManager)).toBe(TaskPriority.UserInteractive);
      expect(taskManager.schedule.mock.calls[0][1]).toEqual(
        expect.objectContaining({ requestImmediateClaim: true })
      );
      expect(taskManager.runSoon).not.toHaveBeenCalled();
    });

    it('does not request an immediate claim for a child outside a fast resume', async () => {
      await pluginStart.executeWorkflow(
        createWorkflow('wf-child-no-nudge'),
        { spaceId: 'default', triggeredBy: 'workflow-step' },
        request
      );

      expect(taskManager.schedule.mock.calls[0][1]).not.toHaveProperty('requestImmediateClaim');
      expect(taskManager.runSoon).not.toHaveBeenCalled();
    });

    it('schedules alert scheduleWorkflow at Standard priority', async () => {
      await pluginStart.scheduleWorkflow(
        createWorkflow('wf-alert'),
        { spaceId: 'default' },
        request
      );

      expect(taskManager.schedule).toHaveBeenCalledTimes(1);
      expect(scheduledPriority(taskManager)).toBe(TaskPriority.Standard);
    });

    it('schedules bulkScheduleWorkflow at Standard priority', async () => {
      mockGetWorkflowExecutionStates.mockResolvedValue(
        new Map([['default:wf-bulk', { enabled: true }]])
      );
      mockBulkCreateWorkflowExecutions.mockImplementation(
        async (executions: Array<{ id: string }>) => executions.map(({ id }) => ({ id }))
      );

      await pluginStart.bulkScheduleWorkflow(
        [{ workflow: createWorkflow('wf-bulk'), context: { spaceId: 'default' } }],
        request
      );

      expect(taskManager.bulkSchedule).toHaveBeenCalledTimes(1);
      const [scheduledTasks] = taskManager.bulkSchedule.mock.calls[0];
      expect(scheduledTasks).toHaveLength(1);
      expect(scheduledTasks[0].priority).toBe(TaskPriority.Standard);
    });

    it('schedules executeWorkflowStep at UserInteractive priority', async () => {
      await pluginStart.executeWorkflowStep(
        createWorkflow(INTERNAL_TEST_WORKFLOW_ID, { spaceId: 'default', isEphemeral: true }),
        'step-1',
        undefined,
        {},
        request
      );

      expect(taskManager.schedule).toHaveBeenCalledTimes(1);
      expect(scheduledPriority(taskManager)).toBe(TaskPriority.UserInteractive);
      expect(mockGetWorkflow).not.toHaveBeenCalled();
    });

    it('checks whether the stored workflow is paused before starting a step test', async () => {
      const workflow = createWorkflow('wf-step', {
        spaceId: 'test-space',
        isTestRun: true,
        isEphemeral: true,
      });
      const storedWorkflow = {
        managed: true,
        managedBy: 'owner',
        originManagedWorkflowId: 'managed-definition',
      };
      mockGetWorkflow.mockResolvedValue(storedWorkflow);
      workflowsExtensions.canStartManagedWorkflow.mockResolvedValueOnce(false);

      await expect(
        pluginStart.executeWorkflowStep(workflow, 'step-1', undefined, {}, request)
      ).rejects.toMatchObject({ output: { statusCode: 409 } });
      expect(mockGetWorkflow).toHaveBeenCalledWith('wf-step', 'test-space', {
        includeGlobal: true,
      });
      expect(workflowsExtensions.canStartManagedWorkflow).toHaveBeenCalledWith(
        storedWorkflow,
        'test-space'
      );
      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
      expect(taskManager.schedule).not.toHaveBeenCalled();

      await pluginStart.executeWorkflowStep(workflow, 'step-1', undefined, {}, request);
      const [[execution]] = mockCreateWorkflowExecution.mock.calls;
      expect(execution).toMatchObject({ isTestRun: true });
      expect(execution.managed).not.toBe(true);
      expect(execution.originManagedWorkflowId).toBeFalsy();
      expect(taskManager.schedule).toHaveBeenCalledTimes(1);
    });
  });

  describe('workflow:resume', () => {
    const waitingExecution = {
      id: 'exec-hitl',
      spaceId: 'default',
      status: ExecutionStatus.WAITING_FOR_INPUT,
      context: {},
    };

    it('schedules HITL resume at UserInteractive priority when a request is present', async () => {
      mockGetWorkflowExecutionById.mockResolvedValue(waitingExecution);

      await pluginStart.resumeWorkflowExecution(
        'exec-hitl',
        'default',
        { approved: true },
        request
      );

      expect(taskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({
          taskType: 'workflow:resume',
          priority: TaskPriority.UserInteractive,
        }),
        expect.objectContaining({ request, cloneApiKey: true, regenerateApiKey: true })
      );
      expect(taskManager.runSoon).toHaveBeenCalled();
      expect(mockUpdateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          context: expect.objectContaining({ pendingInteractiveResume: true }),
        })
      );
    });

    it('reverts the response when the resume cannot be handed to Task Manager', async () => {
      mockGetWorkflowExecutionById.mockResolvedValue(waitingExecution);
      mockTryRevertResumeContext.mockResolvedValue('reverted');
      taskManager.ensureScheduled.mockRejectedValue(new Error('the API key could not be granted'));
      taskManager.bulkGet.mockResolvedValue([]);

      await expect(
        pluginStart.resumeWorkflowExecution('exec-hitl', 'default', { approved: true }, request)
      ).rejects.toBeInstanceOf(WorkflowResumeNotAppliedError);

      expect(taskManager.ensureScheduled).toHaveBeenCalledTimes(3);
      expect(mockTryRevertResumeContext).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowExecutionId: 'exec-hitl',
          spaceId: 'default',
          resumedBy: 'test-user',
        })
      );
    });

    it('does not schedule a UserInteractive resume when HITL has no request', async () => {
      mockGetWorkflowExecutionById.mockResolvedValue(waitingExecution);

      await pluginStart.resumeWorkflowExecution('exec-hitl', 'default', { approved: true });

      expect(taskManager.ensureScheduled).not.toHaveBeenCalled();
      expect(mockUpdateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          context: expect.objectContaining({ pendingInteractiveResume: false }),
        })
      );
      expect(taskManager.runSoon).toHaveBeenCalledWith(getWorkflowWakeTaskId('exec-hitl'));
    });
  });
});
