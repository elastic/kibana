/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { coreMock, httpServerMock, securityServiceMock } from '@kbn/core/server/mocks';
import { LockAcquisitionError } from '@kbn/lock-manager';
import type {
  ConcreteTaskInstance,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import { TaskAlreadyRunningError, TaskPriority, TaskStatus } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { type EsWorkflowExecution, ExecutionStatus } from '@kbn/workflows';
import { WORKFLOW_RESUME_TASK_TYPE } from './types';
import type { ResumeWorkflowExecutionParams } from './types';
import {
  buildChildFastResumeContext,
  getTaskPriority,
  getWorkflowGlobalTimeoutResumeTaskId,
  getWorkflowImmediateResumeTaskId,
  getWorkflowWakeTaskId,
  inlineExecutionLockId,
  type InlineExecutionLockManager,
  ORPHANED_RUNNING_CANCEL_GRACE_MS,
  trackActiveInlineExecution,
  withInlineExecutionLease,
  WorkflowTaskManager,
} from './workflow_task_manager';
import { withWorkflowExecutionIdentity } from '../service_account_execution';
import { generateExecutionTaskScope } from '../utils';

// Mock uuid
jest.mock('uuid', () => ({
  v4: jest.fn(() => 'mocked-uuid'),
}));
jest.mock('../utils', () => ({
  generateExecutionTaskScope: jest.fn(() => [
    'workflow',
    'workflow:test-workflow-id',
    'workflow:execution:test-execution-id',
  ]),
}));

describe('getTaskPriority', () => {
  it('returns UserInteractive when context.isUserInteractive is true', () => {
    expect(getTaskPriority({ isUserInteractive: true })).toBe(TaskPriority.UserInteractive);
  });

  it('returns Standard unless the flag is an explicit true', () => {
    expect(getTaskPriority({ isUserInteractive: false })).toBe(TaskPriority.Standard);
    expect(getTaskPriority({ isUserInteractive: 'true' })).toBe(TaskPriority.Standard);
    expect(getTaskPriority({})).toBe(TaskPriority.Standard);
    expect(getTaskPriority(undefined)).toBe(TaskPriority.Standard);
    expect(getTaskPriority(null)).toBe(TaskPriority.Standard);
  });

  it('returns UserInteractive for a fast-resume chain until its deadline', () => {
    const now = Date.now();
    expect(getTaskPriority({ fastResumeUntil: now + 1_000 })).toBe(TaskPriority.UserInteractive);
    expect(getTaskPriority({ fastResumeUntil: now - 1 })).toBe(TaskPriority.Standard);
    expect(getTaskPriority({ fastResumeUntil: String(now + 1_000) })).toBe(TaskPriority.Standard);
  });
});

describe('buildChildFastResumeContext', () => {
  it('passes an unexpired deadline on unchanged', () => {
    const fastResumeUntil = Date.now() + 1_000;
    expect(buildChildFastResumeContext({ fastResumeUntil })).toEqual({ fastResumeUntil });
  });

  it('passes nothing on once the deadline has passed or when there is none', () => {
    expect(buildChildFastResumeContext({ fastResumeUntil: Date.now() - 1 })).toEqual({});
    expect(buildChildFastResumeContext({})).toEqual({});
    expect(buildChildFastResumeContext(undefined)).toEqual({});
  });
});

describe('WorkflowTaskManager', () => {
  let mockTaskManager: jest.Mocked<TaskManagerStartContract>;
  let workflowTaskManager: WorkflowTaskManager;
  let fakeRequest: jest.Mocked<KibanaRequest>;

  const createMockWorkflowExecution = (
    overrides?: Partial<EsWorkflowExecution>
  ): EsWorkflowExecution => ({
    id: 'test-execution-id',
    workflowId: 'test-workflow-id',
    spaceId: 'default',
    isTestRun: false,
    status: ExecutionStatus.RUNNING,
    context: {},
    workflowDefinition: {
      name: 'Test Workflow',
      enabled: false,
      version: '1',
      triggers: [],
      steps: [],
    },
    yaml: '',
    scopeStack: [],
    createdAt: new Date().toISOString(),
    error: null,
    createdBy: 'test-user',
    startedAt: new Date().toISOString(),
    finishedAt: '',
    cancelRequested: false,
    duration: 0,
    ...overrides,
  });

  beforeEach(() => {
    mockTaskManager = {
      schedule: jest.fn(),
      ensureScheduled: jest.fn(),
      fetch: jest.fn(),
      runSoon: jest.fn().mockResolvedValue({ id: 'resume-task', forced: false }),
      removeIfExists: jest.fn().mockResolvedValue(undefined),
      bulkGet: jest.fn().mockResolvedValue([]),
      bulkRemove: jest.fn().mockResolvedValue({ statuses: [] }),
      get: jest
        .fn()
        .mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'missing')),
    } as any;
    fakeRequest = jest.mocked({} as KibanaRequest);

    workflowTaskManager = new WorkflowTaskManager(mockTaskManager);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it.each(['delay', 'idle timeout', 'immediate', 'wake', 'queued'] as const)(
    'schedules %s tasks with the original credentials during service-account execution',
    async (kind) => {
      const core = { ...coreMock.createStart(), security: securityServiceMock.createStart() };
      core.security.serviceAccounts.isEnabled.mockReturnValue(true);
      const originalRequest = httpServerMock.createKibanaRequest({
        headers: { authorization: 'ApiKey original-task-key' },
      });
      const serviceAccountRequest = httpServerMock.createKibanaRequest({
        headers: { authorization: 'Bearer short-lived-service-account-token' },
      });
      core.security.serviceAccounts.withScopedRequestForWorkload.mockImplementation(
        async (_, execute) => execute(serviceAccountRequest)
      );
      mockTaskManager.schedule.mockResolvedValue(taskManagerMock.createTask());
      const workflowExecution = createMockWorkflowExecution();
      workflowExecution.workflowDefinition.settings = { run_as: 'account-a' };

      await withWorkflowExecutionIdentity(
        core,
        workflowExecution,
        originalRequest,
        async (request) => {
          const params = {
            workflowExecution,
            executionId: workflowExecution.id,
            spaceId: workflowExecution.spaceId,
            resumeAt: new Date(),
            fakeRequest: request,
          };
          switch (kind) {
            case 'delay':
              await workflowTaskManager.scheduleResumeTask(params);
              break;
            case 'idle timeout':
              await workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask(params);
              break;
            case 'immediate':
              await workflowTaskManager.scheduleImmediateResume(params);
              break;
            case 'wake':
              await workflowTaskManager.ensureWakeTask(params);
              break;
            case 'queued':
              await workflowTaskManager.scheduleDormantQueuedRunTask({
                workflowExecution,
                request,
              });
              break;
          }
        }
      );

      const calls = [
        ...mockTaskManager.schedule.mock.calls,
        ...mockTaskManager.ensureScheduled.mock.calls,
      ];
      expect(calls.length).toBeGreaterThan(0);
      for (const [, options] of calls) {
        expect(options?.request).toBe(originalRequest);
        expect(options?.cloneApiKey).toBe(true);
      }
    }
  );

  it.each(['delay', 'idle timeout', 'immediate', 'wake', 'queued'] as const)(
    'schedules %s tasks as the workflow binding when a service account started the execution',
    async (kind) => {
      const core = { ...coreMock.createStart(), security: securityServiceMock.createStart() };
      core.security.serviceAccounts.isEnabled.mockReturnValue(true);
      const callerRequest = httpServerMock.createKibanaRequest({
        headers: { authorization: 'Bearer agent-service-account-token' },
      });
      const workflowRequest = httpServerMock.createKibanaRequest({
        headers: { authorization: 'Bearer workflow-service-account-token' },
      });
      core.security.authc.getPrincipal.mockImplementation((actual) =>
        actual === callerRequest
          ? { type: 'service_account', serviceAccountId: 'agent-account', variant: 'uiam' }
          : null
      );
      core.security.serviceAccounts.withScopedRequestForWorkload.mockImplementation(
        async (_, execute) => execute(workflowRequest)
      );
      mockTaskManager.schedule.mockResolvedValue(taskManagerMock.createTask());
      const workflowExecution = createMockWorkflowExecution();
      workflowExecution.workflowDefinition.settings = { run_as: 'account-a' };

      await withWorkflowExecutionIdentity(
        core,
        workflowExecution,
        callerRequest,
        async (request) => {
          const params = {
            workflowExecution,
            executionId: workflowExecution.id,
            spaceId: workflowExecution.spaceId,
            resumeAt: new Date(),
            fakeRequest: request,
          };
          switch (kind) {
            case 'delay':
              await workflowTaskManager.scheduleResumeTask(params);
              break;
            case 'idle timeout':
              await workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask(params);
              break;
            case 'immediate':
              await workflowTaskManager.scheduleImmediateResume({
                ...params,
                regenerateApiKey: true,
              });
              break;
            case 'wake':
              await workflowTaskManager.ensureWakeTask(params);
              break;
            case 'queued':
              await workflowTaskManager.scheduleDormantQueuedRunTask({
                workflowExecution,
                request,
              });
              break;
          }
        }
      );

      const calls = [
        ...mockTaskManager.schedule.mock.calls,
        ...mockTaskManager.ensureScheduled.mock.calls,
      ];
      expect(calls.length).toBeGreaterThan(0);
      for (const [task, options] of calls) {
        expect(task.runAs).toEqual({
          workloadType: 'workflow',
          workloadId: 'test-workflow-id',
          spaceId: 'default',
          expectedServiceAccountId: 'account-a',
        });
        expect(options).toBeUndefined();
      }
    }
  );

  it('clones the caller credential once the service account execution has settled', async () => {
    const core = { ...coreMock.createStart(), security: securityServiceMock.createStart() };
    core.security.serviceAccounts.isEnabled.mockReturnValue(true);
    const callerRequest = httpServerMock.createKibanaRequest();
    const workflowRequest = httpServerMock.createKibanaRequest();
    core.security.authc.getPrincipal.mockReturnValue({
      type: 'service_account',
      serviceAccountId: 'agent-account',
      variant: 'stack',
    });
    core.security.serviceAccounts.withScopedRequestForWorkload.mockImplementation(
      async (_, execute) => execute(workflowRequest)
    );
    mockTaskManager.schedule.mockResolvedValue(taskManagerMock.createTask());
    const workflowExecution = createMockWorkflowExecution();
    workflowExecution.workflowDefinition.settings = { run_as: 'account-a' };

    await withWorkflowExecutionIdentity(core, workflowExecution, callerRequest, async () => {});
    await workflowTaskManager.scheduleResumeTask({
      workflowExecution,
      resumeAt: new Date(),
      fakeRequest: workflowRequest,
    });

    const [[task, options]] = mockTaskManager.schedule.mock.calls;
    expect(task.runAs).toBeUndefined();
    expect(options).toEqual({ request: workflowRequest, cloneApiKey: true });
  });

  it('schedules a queued run as the given runAs instead of the caller credential', async () => {
    mockTaskManager.schedule.mockResolvedValue(taskManagerMock.createTask());
    const runAs = {
      workloadType: 'workflow',
      workloadId: 'test-workflow-id',
      spaceId: 'default',
      expectedServiceAccountId: 'account-a',
    };

    await workflowTaskManager.scheduleDormantQueuedRunTask({
      workflowExecution: createMockWorkflowExecution(),
      request: fakeRequest,
      runAs,
    });

    const [[task, options]] = mockTaskManager.schedule.mock.calls;
    expect(task.runAs).toEqual(runAs);
    expect(options).toBeUndefined();
  });

  describe('scheduleResumeTask', () => {
    it('should schedule a resume task with correct parameters', async () => {
      const workflowExecution = createMockWorkflowExecution();
      const resumeAt = new Date('2025-11-17T12:00:00.000Z');
      const mockTaskId = 'scheduled-task-id';

      mockTaskManager.schedule.mockResolvedValue({ id: mockTaskId } as any);

      const result = await workflowTaskManager.scheduleResumeTask({
        workflowExecution,
        resumeAt,
        fakeRequest,
      });

      expect(result).toEqual({ taskId: mockTaskId });
      expect(generateExecutionTaskScope).toHaveBeenCalledWith(workflowExecution);
      expect(mockTaskManager.schedule).toHaveBeenCalledTimes(1);
      expect(mockTaskManager.schedule).toHaveBeenCalledWith(
        {
          id: 'mocked-uuid',
          taskType: 'workflow:resume',
          timeoutOverride: '1m',
          params: {
            workflowRunId: 'test-execution-id',
            spaceId: 'default',
          } as ResumeWorkflowExecutionParams,
          state: {},
          runAt: resumeAt,
          scope: ['workflow', 'workflow:test-workflow-id', 'workflow:execution:test-execution-id'],
        },
        {
          request: fakeRequest,
          cloneApiKey: true,
        }
      );
      expect(mockTaskManager.schedule.mock.calls[0][0].priority).toBeUndefined();
    });

    it('should include stepId in scope when present', async () => {
      const workflowExecution = createMockWorkflowExecution({
        stepId: 'test-step-id',
      });
      const resumeAt = new Date('2025-11-17T12:00:00.000Z');

      mockTaskManager.schedule.mockResolvedValue({ id: 'task-id' } as any);

      await workflowTaskManager.scheduleResumeTask({
        workflowExecution,
        resumeAt,
        fakeRequest,
      });

      expect(generateExecutionTaskScope).toHaveBeenCalledWith(workflowExecution);
      expect(mockTaskManager.schedule).toHaveBeenCalledWith(
        expect.objectContaining({
          scope: ['workflow', 'workflow:test-workflow-id', 'workflow:execution:test-execution-id'],
        }),
        expect.anything()
      );
    });

    it('should handle different space IDs', async () => {
      const workflowExecution = createMockWorkflowExecution({
        spaceId: 'custom-space',
      });
      const resumeAt = new Date('2025-11-17T12:00:00.000Z');

      mockTaskManager.schedule.mockResolvedValue({ id: 'task-id' } as any);

      await workflowTaskManager.scheduleResumeTask({
        workflowExecution,
        resumeAt,
        fakeRequest,
      });

      expect(mockTaskManager.schedule).toHaveBeenCalledWith(
        expect.objectContaining({
          params: expect.objectContaining({
            spaceId: 'custom-space',
          }),
        }),
        expect.anything()
      );
    });

    it('should propagate errors from task manager', async () => {
      const workflowExecution = createMockWorkflowExecution();
      const resumeAt = new Date('2025-11-17T12:00:00.000Z');
      const mockError = new Error('Task scheduling failed');

      mockTaskManager.schedule.mockRejectedValue(mockError);

      await expect(
        workflowTaskManager.scheduleResumeTask({
          workflowExecution,
          resumeAt,
          fakeRequest,
        })
      ).rejects.toThrow('Task scheduling failed');
    });
  });

  describe('scheduleWorkflowGlobalTimeoutResumeTask', () => {
    it('removes and schedules when no matching task exists (get returns not found)', async () => {
      const workflowExecution = createMockWorkflowExecution();
      const resumeAt = new Date('2025-11-17T12:00:00.000Z');
      const stableId = getWorkflowGlobalTimeoutResumeTaskId(workflowExecution.id);

      mockTaskManager.schedule.mockResolvedValue({ id: stableId } as any);

      const result = await workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask({
        workflowExecution,
        resumeAt,
        fakeRequest,
      });

      expect(result).toEqual({ taskId: stableId });
      expect(mockTaskManager.get).toHaveBeenCalledWith(stableId);
      expect(mockTaskManager.removeIfExists).toHaveBeenCalledTimes(1);
      expect(mockTaskManager.removeIfExists).toHaveBeenCalledWith(stableId);
      expect(mockTaskManager.schedule).toHaveBeenCalledTimes(1);
      expect(mockTaskManager.schedule).toHaveBeenCalledWith(
        {
          id: stableId,
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          timeoutOverride: '1m',
          params: {
            workflowRunId: 'test-execution-id',
            spaceId: 'default',
          } as ResumeWorkflowExecutionParams,
          state: {},
          runAt: resumeAt,
          scope: ['workflow', 'workflow:test-workflow-id', 'workflow:execution:test-execution-id'],
        },
        { request: fakeRequest, cloneApiKey: true }
      );
      expect(mockTaskManager.schedule.mock.calls[0][0].priority).toBeUndefined();
    });

    it('skips remove and schedule when an equivalent task already exists', async () => {
      const workflowExecution = createMockWorkflowExecution();
      const resumeAt = new Date('2025-11-17T12:00:00.000Z');
      const stableId = getWorkflowGlobalTimeoutResumeTaskId(workflowExecution.id);

      mockTaskManager.get.mockResolvedValue({
        id: stableId,
        taskType: WORKFLOW_RESUME_TASK_TYPE,
        runAt: resumeAt,
        params: {
          workflowRunId: workflowExecution.id,
          spaceId: workflowExecution.spaceId,
        },
      } as any);

      const result = await workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask({
        workflowExecution,
        resumeAt,
        fakeRequest,
      });

      expect(result).toEqual({ taskId: stableId });
      expect(mockTaskManager.removeIfExists).not.toHaveBeenCalled();
      expect(mockTaskManager.schedule).not.toHaveBeenCalled();
    });

    it('preserves a claimed notification and schedules the next deadline separately', async () => {
      const workflowExecution = createMockWorkflowExecution();
      const resumeAt = new Date('2025-11-17T12:00:00.000Z');
      const stableId = getWorkflowGlobalTimeoutResumeTaskId(workflowExecution.id);

      mockTaskManager.get.mockResolvedValue({
        id: stableId,
        taskType: WORKFLOW_RESUME_TASK_TYPE,
        status: TaskStatus.Running,
        runAt: new Date('2020-01-01T00:00:00.000Z'),
        params: {
          workflowRunId: workflowExecution.id,
          spaceId: workflowExecution.spaceId,
        },
      } as any);

      mockTaskManager.schedule.mockResolvedValue({ id: 'next-deadline' } as never);
      const result = await workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask({
        workflowExecution,
        resumeAt,
        fakeRequest,
      });

      expect(result).toEqual({ taskId: 'next-deadline' });
      expect(mockTaskManager.removeIfExists).not.toHaveBeenCalled();
      expect(mockTaskManager.schedule).toHaveBeenCalledWith(
        expect.objectContaining({ runAt: resumeAt }),
        { request: fakeRequest, cloneApiKey: true }
      );
    });

    it('removes and reschedules when existing task has a different runAt', async () => {
      const workflowExecution = createMockWorkflowExecution();
      const resumeAt = new Date('2025-11-17T12:00:00.000Z');
      const stableId = getWorkflowGlobalTimeoutResumeTaskId(workflowExecution.id);

      mockTaskManager.get.mockResolvedValue({
        id: stableId,
        taskType: WORKFLOW_RESUME_TASK_TYPE,
        runAt: new Date('2020-01-01T00:00:00.000Z'),
        params: {
          workflowRunId: workflowExecution.id,
          spaceId: workflowExecution.spaceId,
        },
      } as any);
      mockTaskManager.schedule.mockResolvedValue({ id: stableId } as any);

      await workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask({
        workflowExecution,
        resumeAt,
        fakeRequest,
      });

      expect(mockTaskManager.removeIfExists).toHaveBeenCalledWith(stableId);
      expect(mockTaskManager.schedule).toHaveBeenCalledTimes(1);
    });

    it('propagates non-not-found errors from get', async () => {
      const workflowExecution = createMockWorkflowExecution();
      const resumeAt = new Date('2025-11-17T12:00:00.000Z');
      mockTaskManager.get.mockRejectedValue(new Error('cluster unavailable'));

      await expect(
        workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask({
          workflowExecution,
          resumeAt,
          fakeRequest,
        })
      ).rejects.toThrow('cluster unavailable');
    });
  });

  describe('scheduleImmediateResume', () => {
    it('preserves the stable immediate-resume claim when ensuring the task', async () => {
      const executionId = 'exec-789';
      const stableId = getWorkflowImmediateResumeTaskId(executionId);
      mockTaskManager.ensureScheduled.mockResolvedValue({ id: stableId } as any);

      const result = await workflowTaskManager.scheduleImmediateResume({
        executionId,
        spaceId: 'default',
        fakeRequest,
      });

      expect(result).toEqual({ taskId: stableId });
      expect(mockTaskManager.removeIfExists).not.toHaveBeenCalled();
      expect(mockTaskManager.ensureScheduled).toHaveBeenCalledWith(
        {
          id: stableId,
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: {
            workflowRunId: executionId,
            spaceId: 'default',
          } as ResumeWorkflowExecutionParams,
          state: {},
          scope: [`workflow:execution:${executionId}`],
          priority: TaskPriority.Standard,
        },
        { request: fakeRequest, cloneApiKey: true }
      );
      // runAt must not be set — task runs at the next available slot
      const scheduledTask = (mockTaskManager.ensureScheduled as jest.Mock).mock.calls[0][0];
      expect(scheduledTask.runAt).toBeUndefined();
      expect(scheduledTask.priority).toBe(TaskPriority.Standard);
    });

    it('sets UserInteractive priority when isUserInteractive is true', async () => {
      const executionId = 'exec-hitl';
      const stableId = getWorkflowImmediateResumeTaskId(executionId);
      mockTaskManager.ensureScheduled.mockResolvedValue({ id: stableId } as any);

      await workflowTaskManager.scheduleImmediateResume({
        executionId,
        spaceId: 'default',
        fakeRequest,
        isUserInteractive: true,
      });

      expect(mockTaskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({
          id: stableId,
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          priority: TaskPriority.UserInteractive,
        }),
        { request: fakeRequest, cloneApiKey: true }
      );
    });

    it('does not remove an existing claim before scheduling', async () => {
      const executionId = 'exec-order-check';
      const stableId = getWorkflowImmediateResumeTaskId(executionId);
      const callOrder: string[] = [];

      mockTaskManager.removeIfExists.mockImplementation(async () => {
        callOrder.push('removeIfExists');
      });
      mockTaskManager.ensureScheduled.mockImplementation(async () => {
        callOrder.push('schedule');
        return { id: stableId } as any;
      });

      await workflowTaskManager.scheduleImmediateResume({
        executionId,
        spaceId: 'default',
        fakeRequest,
      });

      expect(callOrder).toEqual(['schedule']);
    });

    it('uses executionId-scoped scope string and correct spaceId', async () => {
      const executionId = 'exec-abc';
      const stableId = getWorkflowImmediateResumeTaskId(executionId);
      mockTaskManager.ensureScheduled.mockResolvedValue({ id: stableId } as any);

      await workflowTaskManager.scheduleImmediateResume({
        executionId,
        spaceId: 'space-x',
        fakeRequest,
      });

      const scheduledTask = (mockTaskManager.ensureScheduled as jest.Mock).mock.calls[0][0];
      expect(scheduledTask.scope).toEqual([`workflow:execution:${executionId}`]);
      expect(scheduledTask.params.spaceId).toBe('space-x');
    });

    it('propagates scheduling errors', async () => {
      mockTaskManager.ensureScheduled.mockRejectedValue(new Error('Task manager unavailable'));

      await expect(
        workflowTaskManager.scheduleImmediateResume({
          executionId: 'exec-fail',
          spaceId: 'default',
          fakeRequest,
        })
      ).rejects.toThrow('Task manager unavailable');
    });

    it('schedules without request when fakeRequest is omitted', async () => {
      const executionId = 'exec-no-req';
      const stableId = getWorkflowImmediateResumeTaskId(executionId);
      mockTaskManager.ensureScheduled.mockResolvedValue({ id: stableId } as any);

      await workflowTaskManager.scheduleImmediateResume({
        executionId,
        spaceId: 'default',
      });

      expect(mockTaskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({
          params: { workflowRunId: executionId, spaceId: 'default' },
        }),
        undefined
      );
    });

    it('concurrent callers ensure the same task without replacing its claim', async () => {
      const executionId = 'exec-concurrent';
      const stableId = getWorkflowImmediateResumeTaskId(executionId);

      mockTaskManager.ensureScheduled.mockResolvedValue({ id: stableId } as any);

      await Promise.all([
        workflowTaskManager.scheduleImmediateResume({
          executionId,
          spaceId: 'default',
          fakeRequest,
        }),
        workflowTaskManager.scheduleImmediateResume({
          executionId,
          spaceId: 'default',
          fakeRequest,
        }),
      ]);

      const scheduledIds = (mockTaskManager.ensureScheduled as jest.Mock).mock.calls.map(
        ([taskDef]) => taskDef.id
      );
      // Both calls must target the same stable id — never a random uuid
      expect(scheduledIds).toEqual([stableId, stableId]);
    });

    describe("when an approver's request hands off the resume", () => {
      const executionId = 'exec-bound-approval';
      const runAs = {
        workloadType: 'workflow',
        workloadId: 'test-workflow-id',
        spaceId: 'default',
        expectedServiceAccountId: 'account-a',
      };
      const storedTask = (id: string, credential: Record<string, unknown>) => ({
        tag: 'ok' as const,
        value: { ...taskManagerMock.createTask(), id, credential },
      });
      const notFound = (id: string) => ({
        tag: 'err' as const,
        error: { id, type: 'task', error: { statusCode: 404, error: 'Not Found', message: '' } },
      });

      it('creates the immediate runner with the binding of the tasks the wait armed', async () => {
        mockTaskManager.bulkGet.mockResolvedValue([
          notFound(getWorkflowImmediateResumeTaskId(executionId)),
          storedTask(getWorkflowWakeTaskId(executionId), { type: 'service_account', ...runAs }),
          storedTask(getWorkflowGlobalTimeoutResumeTaskId(executionId), {
            type: 'service_account',
            ...runAs,
          }),
        ] as never);

        await workflowTaskManager.scheduleImmediateResume({
          executionId,
          spaceId: 'default',
          fakeRequest,
          isUserInteractive: true,
          regenerateApiKey: true,
        });

        expect(mockTaskManager.bulkGet).toHaveBeenCalledWith([
          getWorkflowImmediateResumeTaskId(executionId),
          getWorkflowWakeTaskId(executionId),
          getWorkflowGlobalTimeoutResumeTaskId(executionId),
        ]);
        expect(mockTaskManager.ensureScheduled).toHaveBeenCalledWith(
          expect.objectContaining({ id: getWorkflowImmediateResumeTaskId(executionId), runAs }),
          undefined
        );
      });

      it('fails the handoff when a task cannot be read, rather than falling back to an API key', async () => {
        mockTaskManager.bulkGet.mockResolvedValue([
          notFound(getWorkflowImmediateResumeTaskId(executionId)),
          {
            tag: 'err' as const,
            error: {
              id: getWorkflowWakeTaskId(executionId),
              type: 'task',
              error: { statusCode: 503, error: 'Service Unavailable', message: '' },
            },
          },
          storedTask(getWorkflowGlobalTimeoutResumeTaskId(executionId), {
            type: 'service_account',
            ...runAs,
          }),
        ] as never);

        await expect(
          workflowTaskManager.scheduleImmediateResume({
            executionId,
            spaceId: 'default',
            fakeRequest,
            isUserInteractive: true,
            regenerateApiKey: true,
          })
        ).rejects.toThrow(
          `Failed to read task ${getWorkflowWakeTaskId(executionId)} while resolving its identity`
        );
        expect(mockTaskManager.ensureScheduled).not.toHaveBeenCalled();
      });

      it('keeps the binding on the wake task when the runner is busy', async () => {
        mockTaskManager.bulkGet.mockResolvedValue([
          notFound(getWorkflowImmediateResumeTaskId(executionId)),
          storedTask(getWorkflowWakeTaskId(executionId), { type: 'service_account', ...runAs }),
          notFound(getWorkflowGlobalTimeoutResumeTaskId(executionId)),
        ] as never);
        mockTaskManager.runSoon
          .mockRejectedValueOnce(new TaskAlreadyRunningError('runner'))
          .mockResolvedValue({ id: getWorkflowWakeTaskId(executionId), forced: false });

        await workflowTaskManager.scheduleAndRunImmediateResume({
          executionId,
          spaceId: 'default',
          fakeRequest,
          isUserInteractive: true,
          regenerateApiKey: true,
        });

        expect(mockTaskManager.bulkGet).toHaveBeenCalledTimes(1);
        expect(
          mockTaskManager.ensureScheduled.mock.calls.map(([task, options]) => [
            task.id,
            task.runAs,
            options,
          ])
        ).toEqual([
          [getWorkflowImmediateResumeTaskId(executionId), runAs, undefined],
          [getWorkflowWakeTaskId(executionId), runAs, undefined],
        ]);
      });

      it("clones the approver's key when the execution's tasks have API keys", async () => {
        mockTaskManager.bulkGet.mockResolvedValue([
          notFound(getWorkflowImmediateResumeTaskId(executionId)),
          storedTask(getWorkflowWakeTaskId(executionId), { type: 'api_key' }),
          notFound(getWorkflowGlobalTimeoutResumeTaskId(executionId)),
        ] as never);

        await workflowTaskManager.scheduleImmediateResume({
          executionId,
          spaceId: 'default',
          fakeRequest,
          regenerateApiKey: true,
        });

        const [[task, options]] = mockTaskManager.ensureScheduled.mock.calls;
        expect(task.runAs).toBeUndefined();
        expect(options).toEqual({
          request: fakeRequest,
          cloneApiKey: true,
          regenerateApiKey: true,
        });
      });

      it('skips the lookup when the caller passes the identity', async () => {
        await workflowTaskManager.scheduleImmediateResume({
          executionId,
          spaceId: 'default',
          fakeRequest,
          runAs: undefined,
        });

        expect(mockTaskManager.bulkGet).not.toHaveBeenCalled();
        expect(mockTaskManager.ensureScheduled).toHaveBeenCalledWith(expect.anything(), {
          request: fakeRequest,
          cloneApiKey: true,
        });
      });
    });
  });

  describe('removeTasksForExecution', () => {
    const executionId = 'exec-finished';
    const runnerId = getWorkflowImmediateResumeTaskId(executionId);
    const wakeId = getWorkflowWakeTaskId(executionId);
    const timerId = getWorkflowGlobalTimeoutResumeTaskId(executionId);
    const task = (id: string, status: TaskStatus, attempts = 0) =>
      ({ id, status, attempts }) as any;
    const mockSearch = (...docs: any[]) =>
      mockTaskManager.fetch.mockResolvedValue({ docs, versionMap: new Map() } as any);
    const mockFreshRead = (...docs: any[]) =>
      mockTaskManager.bulkGet.mockImplementation(async (ids: string[]) =>
        docs.filter(({ id }) => ids.includes(id)).map((value) => ({ tag: 'ok', value }))
      );

    it('removes every idle task scoped to the execution in one call', async () => {
      const docs = [task(runnerId, TaskStatus.Idle), task(timerId, TaskStatus.Idle)];
      mockSearch(...docs);
      mockFreshRead(...docs);

      await workflowTaskManager.removeTasksForExecution(executionId);

      expect(mockTaskManager.fetch).toHaveBeenCalledWith({
        size: 100,
        query: {
          bool: {
            filter: [{ term: { 'task.scope': `workflow:execution:${executionId}` } }],
            must_not: [{ terms: { 'task.status': [TaskStatus.Running, TaskStatus.Claiming] } }],
          },
        },
      });
      expect(mockTaskManager.bulkRemove).toHaveBeenCalledWith([runnerId, timerId]);
    });

    it('skips the excepted task', async () => {
      const docs = [task(wakeId, TaskStatus.Idle), task(timerId, TaskStatus.Idle)];
      mockSearch(...docs);
      mockFreshRead(...docs);

      await workflowTaskManager.removeTasksForExecution(executionId, { exceptTaskId: wakeId });

      expect(mockTaskManager.bulkGet).toHaveBeenCalledWith([timerId]);
      expect(mockTaskManager.bulkRemove).toHaveBeenCalledWith([timerId]);
    });

    it.each([TaskStatus.Claiming, TaskStatus.Running])(
      'does not remove a task the search reports idle but is %s on a fresh read',
      async (status) => {
        mockSearch(task(runnerId, TaskStatus.Idle), task(timerId, TaskStatus.Idle));
        mockFreshRead(task(runnerId, status), task(timerId, TaskStatus.Idle));

        await workflowTaskManager.removeTasksForExecution(executionId);

        expect(mockTaskManager.bulkRemove).toHaveBeenCalledWith([timerId]);
      }
    );

    it('does not remove a task awaiting a retry of a failed attempt', async () => {
      const docs = [task(runnerId, TaskStatus.Idle, 1), task(timerId, TaskStatus.Idle)];
      mockSearch(...docs);
      mockFreshRead(...docs);

      await workflowTaskManager.removeTasksForExecution(executionId);

      expect(mockTaskManager.bulkRemove).toHaveBeenCalledWith([timerId]);
    });

    it('ignores tasks deleted between the search and the fresh read', async () => {
      mockSearch(task(runnerId, TaskStatus.Idle));
      mockTaskManager.bulkGet.mockResolvedValue([
        { tag: 'err', error: { type: 'task', id: runnerId, error: {} } },
      ] as any);

      await workflowTaskManager.removeTasksForExecution(executionId);

      expect(mockTaskManager.bulkRemove).not.toHaveBeenCalled();
    });

    it('is a no-op when no task is scoped to the execution', async () => {
      mockSearch();

      await workflowTaskManager.removeTasksForExecution(executionId);

      expect(mockTaskManager.bulkGet).not.toHaveBeenCalled();
      expect(mockTaskManager.bulkRemove).not.toHaveBeenCalled();
    });
  });

  describe('scheduleAndRunImmediateResume', () => {
    it('should call scheduleImmediateResume and then runSoon on the returned taskId', async () => {
      const executionId = 'exec-and-run';
      const stableId = getWorkflowImmediateResumeTaskId(executionId);
      mockTaskManager.ensureScheduled.mockResolvedValue({ id: stableId } as any);

      await workflowTaskManager.scheduleAndRunImmediateResume({
        executionId,
        spaceId: 'default',
        fakeRequest,
      });

      expect(mockTaskManager.removeIfExists).not.toHaveBeenCalled();
      expect(mockTaskManager.ensureScheduled).toHaveBeenCalledTimes(1);
      expect(mockTaskManager.ensureScheduled.mock.calls[0][0].priority).toBe(TaskPriority.Standard);
      expect(mockTaskManager.runSoon).toHaveBeenCalledWith(stableId);
    });

    it('requests UserInteractive priority when creating or waking the immediate resume task', async () => {
      const executionId = 'exec-and-run-ui';
      const stableId = getWorkflowImmediateResumeTaskId(executionId);
      mockTaskManager.ensureScheduled.mockResolvedValue({ id: stableId } as any);

      await workflowTaskManager.scheduleAndRunImmediateResume({
        executionId,
        spaceId: 'default',
        fakeRequest,
        isUserInteractive: true,
      });

      expect(mockTaskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({
          id: stableId,
          priority: TaskPriority.UserInteractive,
        }),
        { request: fakeRequest, cloneApiKey: true }
      );
      expect(mockTaskManager.runSoon).toHaveBeenCalledWith(stableId, {
        priority: TaskPriority.UserInteractive,
      });
    });

    it('requests an immediate claim when waking the immediate resume task of a fast resume', async () => {
      const executionId = 'exec-and-run-fast';
      const stableId = getWorkflowImmediateResumeTaskId(executionId);
      mockTaskManager.ensureScheduled.mockResolvedValue({ id: stableId } as any);

      await workflowTaskManager.scheduleAndRunImmediateResume({
        executionId,
        spaceId: 'default',
        fakeRequest,
        isUserInteractive: true,
        requestImmediateClaim: true,
      });

      expect(mockTaskManager.runSoon).toHaveBeenCalledWith(stableId, {
        priority: TaskPriority.UserInteractive,
        requestImmediateClaim: true,
      });
    });

    it('asks ensureScheduled to replace the parked runner key on approval', async () => {
      const executionId = 'exec-and-run-rekey';
      const stableId = getWorkflowImmediateResumeTaskId(executionId);
      mockTaskManager.ensureScheduled.mockResolvedValue({ id: stableId } as any);

      await workflowTaskManager.scheduleAndRunImmediateResume({
        executionId,
        spaceId: 'default',
        fakeRequest,
        isUserInteractive: true,
        regenerateApiKey: true,
      });

      expect(mockTaskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ id: stableId }),
        { request: fakeRequest, cloneApiKey: true, regenerateApiKey: true }
      );
    });

    it('should propagate errors from scheduleImmediateResume', async () => {
      mockTaskManager.ensureScheduled.mockRejectedValue(new Error('TM unavailable'));

      await expect(
        workflowTaskManager.scheduleAndRunImmediateResume({
          executionId: 'exec-fail',
          spaceId: 'default',
          fakeRequest,
        })
      ).rejects.toThrow('TM unavailable');

      expect(mockTaskManager.runSoon).not.toHaveBeenCalled();
    });

    it('should propagate errors from runSoon', async () => {
      const executionId = 'exec-runsoon-fail';
      const stableId = getWorkflowImmediateResumeTaskId(executionId);
      mockTaskManager.ensureScheduled.mockResolvedValue({ id: stableId } as any);
      mockTaskManager.runSoon.mockRejectedValue(new Error('runSoon failed'));

      await expect(
        workflowTaskManager.scheduleAndRunImmediateResume({
          executionId,
          spaceId: 'default',
          fakeRequest,
        })
      ).rejects.toThrow('runSoon failed');
    });
  });

  describe('busy resume wake-ups', () => {
    const params = { executionId: 'exec-busy', spaceId: 'default' };

    it.each(['running', 'conflict'])(
      'promotes the fallback wake after %s and retries conflicts with priority',
      async (failure) => {
        if (failure === 'running') {
          mockTaskManager.runSoon.mockRejectedValueOnce(new TaskAlreadyRunningError('runner'));
        } else {
          mockTaskManager.runSoon.mockResolvedValueOnce({
            id: 'runner',
            forced: false,
            conflict: true,
          });
        }
        mockTaskManager.runSoon.mockResolvedValueOnce({
          id: 'wake',
          forced: false,
          conflict: true,
        });

        await workflowTaskManager.scheduleAndRunImmediateResume({
          ...params,
          fakeRequest,
          isUserInteractive: true,
        });

        for (const call of [2, 3]) {
          expect(mockTaskManager.runSoon).toHaveBeenNthCalledWith(
            call,
            getWorkflowWakeTaskId(params.executionId),
            { priority: TaskPriority.UserInteractive }
          );
        }
        expect(mockTaskManager.removeIfExists).not.toHaveBeenCalled();
      }
    );

    it.each([
      ['task already running', new TaskAlreadyRunningError('runner')],
      ['task not found', SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'runner')],
    ])('persists a request when runSoon cannot consume the wake-up: %s', async (_name, error) => {
      mockTaskManager.runSoon.mockRejectedValueOnce(error);
      await workflowTaskManager.scheduleAndRunImmediateResume({ ...params, fakeRequest });
      expect(mockTaskManager.removeIfExists).not.toHaveBeenCalled();
      expect(mockTaskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({
          params: { workflowRunId: params.executionId, spaceId: 'default' },
          runAt: expect.any(Date),
        }),
        { request: fakeRequest, cloneApiKey: true }
      );
    });

    it('retains a notification when runSoon loses an optimistic-concurrency race', async () => {
      mockTaskManager.runSoon.mockResolvedValueOnce({
        id: 'runner',
        forced: false,
        conflict: true,
      });
      await workflowTaskManager.scheduleAndRunImmediateResume(params);
      expect(mockTaskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ id: getWorkflowWakeTaskId(params.executionId) }),
        undefined
      );
    });

    it('requests an immediate claim for the fallback wake of a fast resume', async () => {
      mockTaskManager.runSoon.mockRejectedValueOnce(new TaskAlreadyRunningError('runner'));

      await workflowTaskManager.scheduleAndRunImmediateResume({
        ...params,
        fakeRequest,
        isUserInteractive: true,
        requestImmediateClaim: true,
      });

      expect(mockTaskManager.runSoon).toHaveBeenLastCalledWith(
        getWorkflowWakeTaskId(params.executionId),
        { priority: TaskPriority.UserInteractive, requestImmediateClaim: true }
      );
    });

    it('allows the persisted request to wake the runner after its previous claim finishes', async () => {
      mockTaskManager.runSoon.mockRejectedValueOnce(new TaskAlreadyRunningError('runner'));
      expect(await workflowTaskManager.tryRunImmediateResume(params)).toBe(false);
      mockTaskManager.runSoon.mockResolvedValue({ id: 'runner', forced: false });
      expect(await workflowTaskManager.tryRunImmediateResume(params)).toBe(true);
      expect(mockTaskManager.removeIfExists).not.toHaveBeenCalled();
    });
  });

  it('coalesces concurrent busy callbacks into one retained wake task', async () => {
    const ids = new Set<string>();
    mockTaskManager.ensureScheduled.mockImplementation(async (task) => {
      ids.add(task.id);
      return task;
    });
    mockTaskManager.runSoon.mockRejectedValue(new TaskAlreadyRunningError('claimed'));
    await Promise.all(
      Array.from({ length: 20 }, () =>
        workflowTaskManager.scheduleAndRunImmediateResume({
          executionId: 'parent',
          spaceId: 'default',
          fakeRequest,
        })
      )
    );
    expect(ids).toEqual(
      new Set([getWorkflowImmediateResumeTaskId('parent'), getWorkflowWakeTaskId('parent')])
    );
    expect(mockTaskManager.schedule).not.toHaveBeenCalled();
    expect(mockTaskManager.removeIfExists).not.toHaveBeenCalled();
  });

  describe('external resumes after timer hand-off', () => {
    it('accepts an approval during an older timer claim that will install the retained wake', async () => {
      mockTaskManager.runSoon
        .mockRejectedValueOnce(SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'wake'))
        .mockRejectedValueOnce(new TaskAlreadyRunningError('global'));
      await expect(workflowTaskManager.runExistingResumeTask('exec')).resolves.toBeUndefined();
      expect(mockTaskManager.runSoon).toHaveBeenLastCalledWith(
        getWorkflowGlobalTimeoutResumeTaskId('exec')
      );
    });

    it('retains workflow credentials on a stable wake task before installing the HITL timer', async () => {
      mockTaskManager.schedule.mockResolvedValue({ id: 'global' } as never);
      await workflowTaskManager.scheduleWorkflowGlobalTimeoutResumeTask({
        workflowExecution: createMockWorkflowExecution(),
        resumeAt: new Date(Date.now() + 60_000),
        fakeRequest,
      });
      expect(mockTaskManager.ensureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({ id: getWorkflowWakeTaskId('test-execution-id') }),
        { request: fakeRequest, cloneApiKey: true }
      );
      expect(mockTaskManager.ensureScheduled.mock.invocationCallOrder[0]).toBeLessThan(
        mockTaskManager.schedule.mock.invocationCallOrder[0]
      );
    });

    it('wakes approval through the retained task even when the global timer is claimed', async () => {
      mockTaskManager.runSoon.mockImplementation(async (taskId) => {
        if (taskId === getWorkflowGlobalTimeoutResumeTaskId('exec')) {
          throw new TaskAlreadyRunningError(taskId);
        }
        return { id: taskId, forced: false };
      });
      await workflowTaskManager.runExistingResumeTask('exec');
      expect(mockTaskManager.runSoon).toHaveBeenCalledWith(getWorkflowWakeTaskId('exec'));
      expect(mockTaskManager.schedule).not.toHaveBeenCalled();
    });

    it.each([false, true])(
      'retries a conflicting external wake-up (fallback=%s)',
      async (fallback) => {
        if (fallback) {
          mockTaskManager.runSoon.mockRejectedValueOnce(
            SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'global')
          );
          mockTaskManager.runSoon.mockRejectedValueOnce(
            SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'wake')
          );
          mockTaskManager.fetch.mockResolvedValue({ docs: [{ id: 'next-deadline' }] } as never);
        }
        mockTaskManager.runSoon.mockResolvedValueOnce({
          id: 'resume-task',
          forced: false,
          conflict: true,
        });
        await workflowTaskManager.runExistingResumeTask('exec');
        expect(mockTaskManager.runSoon).toHaveBeenCalledTimes(fallback ? 4 : 2);
        expect(mockTaskManager.runSoon).toHaveBeenLastCalledWith(
          fallback ? 'next-deadline' : getWorkflowWakeTaskId('exec')
        );
      }
    );

    describe('when every external wake-up update conflicts', () => {
      beforeEach(() => {
        mockTaskManager.runSoon.mockResolvedValue({
          id: 'resume-task',
          forced: false,
          conflict: true,
        });
      });

      it('reports failure when the wake task is not due', async () => {
        mockTaskManager.get.mockResolvedValue({
          status: TaskStatus.Idle,
          runAt: new Date(Date.now() + 60 * 60 * 1000),
        } as ConcreteTaskInstance);
        await expect(workflowTaskManager.runExistingResumeTask('exec')).rejects.toMatchObject({
          output: { statusCode: 409 },
        });
        expect(mockTaskManager.runSoon).toHaveBeenCalledTimes(3);
        expect(mockTaskManager.get).toHaveBeenCalledWith(getWorkflowWakeTaskId('exec'));
      });

      it('accepts the wake-up when a concurrent caller already made the wake task due', async () => {
        mockTaskManager.get.mockResolvedValue({
          status: TaskStatus.Idle,
          runAt: new Date(),
        } as ConcreteTaskInstance);
        await expect(workflowTaskManager.runExistingResumeTask('exec')).resolves.toBeUndefined();
        expect(mockTaskManager.runSoon).toHaveBeenCalledTimes(3);
      });

      it.each([TaskStatus.Claiming, TaskStatus.Running])(
        'accepts the wake-up when the wake task is %s',
        async (status) => {
          mockTaskManager.get.mockResolvedValue({
            status,
            runAt: new Date(Date.now() + 60 * 60 * 1000),
          } as ConcreteTaskInstance);
          await expect(workflowTaskManager.runExistingResumeTask('exec')).resolves.toBeUndefined();
        }
      );
    });

    it('accepts an approval while the retained authenticated wake task is claimed', async () => {
      mockTaskManager.runSoon.mockRejectedValue(new TaskAlreadyRunningError('active'));
      await expect(workflowTaskManager.runExistingResumeTask('exec')).resolves.toBeUndefined();
      expect(mockTaskManager.runSoon).toHaveBeenCalledWith(getWorkflowWakeTaskId('exec'));
      expect(mockTaskManager.removeIfExists).not.toHaveBeenCalled();
      expect(mockTaskManager.schedule).not.toHaveBeenCalled();
    });

    it('wakes the remaining authenticated timer when the global notification has completed', async () => {
      mockTaskManager.runSoon.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'wake')
      );
      mockTaskManager.runSoon.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'global')
      );
      mockTaskManager.fetch.mockResolvedValue({ docs: [{ id: 'next-deadline' }] } as never);
      await workflowTaskManager.runExistingResumeTask('exec');
      expect(mockTaskManager.runSoon).toHaveBeenLastCalledWith('next-deadline');
      expect(mockTaskManager.schedule).not.toHaveBeenCalled();
    });

    it('requests an interactive immediate claim on every fallback when asked to', async () => {
      mockTaskManager.runSoon.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'wake')
      );
      mockTaskManager.runSoon.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'global')
      );
      mockTaskManager.fetch.mockResolvedValue({ docs: [{ id: 'next-deadline' }] } as never);

      await workflowTaskManager.runExistingResumeTask('exec', { requestImmediateClaim: true });

      const nudge = { priority: TaskPriority.UserInteractive, requestImmediateClaim: true };
      expect(mockTaskManager.runSoon.mock.calls).toEqual([
        [getWorkflowWakeTaskId('exec'), nudge],
        [getWorkflowGlobalTimeoutResumeTaskId('exec'), nudge],
        ['next-deadline', nudge],
      ]);
    });

    it('does not report a successful wake-up when no authenticated task remains', async () => {
      const error = SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'global');
      mockTaskManager.runSoon.mockRejectedValueOnce(error).mockRejectedValueOnce(error);
      mockTaskManager.fetch.mockResolvedValue({ docs: [] } as never);
      await expect(workflowTaskManager.runExistingResumeTask('exec')).rejects.toThrow(error);
    });
  });

  describe('isResumeInProgress', () => {
    const executionId = 'exec-waiting';
    const runnerId = getWorkflowImmediateResumeTaskId(executionId);
    const wakeId = getWorkflowWakeTaskId(executionId);
    const now = new Date('2026-10-23T10:00:00.000Z').getTime();
    const oneYearMs = 365 * 24 * 60 * 60 * 1000;
    const task = (id: string, status: TaskStatus, runAtOffsetMs: number) => ({
      tag: 'ok',
      value: { id, status, runAt: new Date(now + runAtOffsetMs) },
    });
    const readError = (id: string, statusCode: number) => ({
      tag: 'err',
      error: { type: 'task', id, error: { statusCode, error: 'error', message: 'error' } },
    });
    const mockFreshRead = (...results: unknown[]) =>
      mockTaskManager.bulkGet.mockResolvedValue(results as never);

    beforeEach(() => {
      jest.spyOn(Date, 'now').mockReturnValue(now);
    });

    afterEach(() => {
      jest.mocked(Date.now).mockRestore();
    });

    it('reads the immediate runner and the wake task in one call', async () => {
      mockFreshRead(readError(runnerId, 404), readError(wakeId, 404));

      await expect(workflowTaskManager.isResumeInProgress(executionId)).resolves.toBe(false);

      expect(mockTaskManager.bulkGet).toHaveBeenCalledWith([runnerId, wakeId]);
    });

    it.each([TaskStatus.Claiming, TaskStatus.Running])(
      'is true when the runner is %s',
      async (status) => {
        mockFreshRead(task(runnerId, status, oneYearMs), readError(wakeId, 404));

        await expect(workflowTaskManager.isResumeInProgress(executionId)).resolves.toBe(true);
      }
    );

    it.each([
      ['already due', -1_000],
      ['due within the grace period', 3_000],
    ])('is true when the idle runner is %s', async (_, runAtOffsetMs) => {
      mockFreshRead(task(runnerId, TaskStatus.Idle, runAtOffsetMs), readError(wakeId, 404));

      await expect(workflowTaskManager.isResumeInProgress(executionId)).resolves.toBe(true);
    });

    it('is false when the runner is parked and the wake task waits for a later deadline', async () => {
      mockFreshRead(
        task(runnerId, TaskStatus.Idle, oneYearMs),
        task(wakeId, TaskStatus.Idle, 60 * 60 * 1000)
      );

      await expect(workflowTaskManager.isResumeInProgress(executionId)).resolves.toBe(false);
    });

    it('is true when the idle wake task fires within its poll interval', async () => {
      mockFreshRead(
        task(runnerId, TaskStatus.Idle, oneYearMs),
        task(wakeId, TaskStatus.Idle, 20_000)
      );

      await expect(workflowTaskManager.isResumeInProgress(executionId)).resolves.toBe(true);
    });

    it('is true when the wake task is running', async () => {
      mockFreshRead(
        task(runnerId, TaskStatus.Idle, oneYearMs),
        task(wakeId, TaskStatus.Running, 60 * 60 * 1000)
      );

      await expect(workflowTaskManager.isResumeInProgress(executionId)).resolves.toBe(true);
    });

    it('throws when a task cannot be read and nothing else is in progress', async () => {
      mockFreshRead(task(runnerId, TaskStatus.Idle, oneYearMs), readError(wakeId, 500));

      await expect(workflowTaskManager.isResumeInProgress(executionId)).rejects.toThrow(
        `Failed to read task ${wakeId} while checking for a resume`
      );
    });

    it('is true when the runner is in progress even if the wake task cannot be read', async () => {
      mockFreshRead(task(runnerId, TaskStatus.Running, oneYearMs), readError(wakeId, 500));

      await expect(workflowTaskManager.isResumeInProgress(executionId)).resolves.toBe(true);
    });

    it('propagates a failing read', async () => {
      const error = new Error('cluster unavailable');
      mockTaskManager.bulkGet.mockRejectedValue(error);

      await expect(workflowTaskManager.isResumeInProgress(executionId)).rejects.toThrow(error);
    });
  });

  describe('hasActiveTaskForExecution', () => {
    const workflowExecutionId = 'test-execution-id';

    it('should return true when an idle, claiming, or running task exists for the execution scope', async () => {
      mockTaskManager.fetch.mockResolvedValue({ docs: [{ id: 't1' }] } as any);

      const hasActive = await workflowTaskManager.hasActiveTaskForExecution(workflowExecutionId);

      expect(hasActive).toBe(true);
      expect(mockTaskManager.fetch).toHaveBeenCalledWith({
        size: 1,
        query: {
          bool: {
            filter: [
              {
                terms: {
                  'task.status': [TaskStatus.Idle, TaskStatus.Claiming, TaskStatus.Running],
                },
              },
              {
                term: {
                  'task.scope': `workflow:execution:${workflowExecutionId}`,
                },
              },
            ],
          },
        },
      });
    });

    it('should return false when no matching tasks are found', async () => {
      mockTaskManager.fetch.mockResolvedValue({ docs: [] } as any);

      const hasActive = await workflowTaskManager.hasActiveTaskForExecution(workflowExecutionId);

      expect(hasActive).toBe(false);
    });
  });

  describe('hasActiveExecutionTask', () => {
    it('is true when a task for the execution is running or claiming', async () => {
      mockTaskManager.fetch.mockResolvedValue({
        docs: [{ id: 'running-1', status: TaskStatus.Running }],
      } as any);

      await expect(workflowTaskManager.hasActiveExecutionTask('exec-1')).resolves.toBe(true);
      expect(mockTaskManager.fetch).toHaveBeenCalledWith({
        query: {
          bool: {
            must: [
              {
                term: {
                  'task.scope': 'workflow:execution:exec-1',
                },
              },
              {
                terms: {
                  'task.status': [TaskStatus.Running, TaskStatus.Claiming],
                },
              },
            ],
          },
        },
      });
    });

    it('is false when no task is running or claiming', async () => {
      mockTaskManager.fetch.mockResolvedValue({ docs: [] } as any);

      await expect(workflowTaskManager.hasActiveExecutionTask('exec-1')).resolves.toBe(false);
    });
  });

  describe('forceRunIdleTasks', () => {
    const workflowExecutionId = 'test-execution-id';

    it('should fetch idle tasks with correct query', async () => {
      mockTaskManager.fetch.mockResolvedValue({ docs: [] } as any);

      await workflowTaskManager.forceRunIdleTasks(workflowExecutionId);

      expect(mockTaskManager.fetch).toHaveBeenCalledTimes(2);
      expect(mockTaskManager.fetch.mock.calls[0][0]).toEqual({
        query: {
          bool: {
            must: [
              {
                term: {
                  'task.status': TaskStatus.Idle,
                },
              },
              {
                term: {
                  'task.scope': `workflow:execution:${workflowExecutionId}`,
                },
              },
            ],
          },
        },
      });
    });

    it('ignores an idle task claimed before it is woken', async () => {
      mockTaskManager.fetch.mockResolvedValue({
        docs: [{ id: 'claimed-task' }, { id: 'idle-task' }],
      } as any);
      mockTaskManager.runSoon
        .mockRejectedValueOnce(new TaskAlreadyRunningError('claimed-task'))
        .mockResolvedValueOnce({ id: 'idle-task' } as any);

      await expect(
        workflowTaskManager.forceRunIdleTasks(workflowExecutionId)
      ).resolves.toBeUndefined();

      expect(mockTaskManager.runSoon).toHaveBeenCalledWith('idle-task');
    });

    it('rethrows other wake failures', async () => {
      mockTaskManager.fetch.mockResolvedValue({ docs: [{ id: 'idle-task' }] } as any);
      mockTaskManager.runSoon.mockRejectedValueOnce(new Error('TM unavailable'));

      await expect(workflowTaskManager.forceRunIdleTasks(workflowExecutionId)).rejects.toThrow(
        'TM unavailable'
      );
    });

    it('should not schedule when no idle tasks and no spaceId options', async () => {
      mockTaskManager.fetch.mockResolvedValue({ docs: [] } as any);

      await workflowTaskManager.forceRunIdleTasks(workflowExecutionId);

      expect(mockTaskManager.fetch).toHaveBeenCalledTimes(2);
      expect(mockTaskManager.schedule).not.toHaveBeenCalled();
      expect(mockTaskManager.runSoon).not.toHaveBeenCalled();
    });

    it('should not schedule when a running task exists for the execution scope', async () => {
      mockTaskManager.fetch
        .mockResolvedValueOnce({ docs: [] } as any)
        .mockResolvedValueOnce({ docs: [{ id: 'running-1', status: TaskStatus.Running }] } as any);

      await workflowTaskManager.forceRunIdleTasks(workflowExecutionId, {
        spaceId: 'default',
        fakeRequest,
      });

      expect(mockTaskManager.fetch).toHaveBeenCalledTimes(2);
      expect(mockTaskManager.schedule).not.toHaveBeenCalled();
      expect(mockTaskManager.runSoon).not.toHaveBeenCalled();
    });

    it('should schedule immediate resume and runSoon when no idle or active tasks and spaceId is set', async () => {
      mockTaskManager.fetch.mockResolvedValue({ docs: [] } as any);
      mockTaskManager.schedule.mockResolvedValue({ id: 'new-resume-task' } as any);

      await workflowTaskManager.forceRunIdleTasks(workflowExecutionId, {
        spaceId: 'default',
        fakeRequest,
      });

      expect(mockTaskManager.fetch).toHaveBeenCalledTimes(2);
      expect(mockTaskManager.ensureScheduled).toHaveBeenCalledTimes(1);
      expect(mockTaskManager.runSoon).toHaveBeenCalledWith(
        getWorkflowImmediateResumeTaskId('test-execution-id')
      );
    });

    it('should remove and reschedule idle tasks when found', async () => {
      const mockIdleTasks = [
        {
          id: 'task-1',
          taskType: 'workflow:resume',
          params: { workflowRunId: 'exec-1', spaceId: 'default' },
          state: {},
          scope: [`workflow:execution:${workflowExecutionId}`],
          runAt: new Date('2025-11-17T12:00:00.000Z'),
        },
        {
          id: 'task-2',
          taskType: 'workflow:resume',
          params: { workflowRunId: 'exec-2', spaceId: 'default' },
          state: {},
          scope: [`workflow:execution:${workflowExecutionId}`],
          runAt: new Date('2025-11-17T13:00:00.000Z'),
        },
      ];

      mockTaskManager.fetch.mockResolvedValue({ docs: mockIdleTasks } as any);

      await workflowTaskManager.forceRunIdleTasks(workflowExecutionId);

      ['task-1', 'task-2'].forEach((taskId) => {
        expect(mockTaskManager.runSoon).toHaveBeenCalledWith(taskId);
      });
      expect(mockTaskManager.runSoon).toHaveBeenCalledTimes(2);
    });

    it('should generate new UUIDs for each rescheduled task', async () => {
      const mockIdleTasks = [
        { id: 'task-1', params: {}, state: {}, scope: [] },
        { id: 'task-2', params: {}, state: {}, scope: [] },
      ];

      mockTaskManager.fetch.mockResolvedValue({ docs: mockIdleTasks } as any);

      await workflowTaskManager.forceRunIdleTasks(workflowExecutionId);

      mockIdleTasks.forEach((task) => {
        expect(mockTaskManager.runSoon).toHaveBeenCalledWith(task.id);
      });
    });

    it('should not runSoon workflow-global-timeout idle task', async () => {
      const globalTimeoutTaskId = getWorkflowGlobalTimeoutResumeTaskId(workflowExecutionId);
      const mockIdleTasks = [
        {
          id: globalTimeoutTaskId,
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: { workflowRunId: workflowExecutionId, spaceId: 'default' },
          state: {},
          scope: [`workflow:execution:${workflowExecutionId}`],
          runAt: new Date('2099-01-01T00:00:00.000Z'),
        },
        {
          id: 'immediate-resume-uuid',
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: { workflowRunId: workflowExecutionId, spaceId: 'default' },
          state: {},
          scope: [`workflow:execution:${workflowExecutionId}`],
        },
      ];

      mockTaskManager.fetch.mockResolvedValue({ docs: mockIdleTasks } as any);

      await workflowTaskManager.forceRunIdleTasks(workflowExecutionId);

      expect(mockTaskManager.runSoon).toHaveBeenCalledTimes(1);
      expect(mockTaskManager.runSoon).toHaveBeenCalledWith('immediate-resume-uuid');
      expect(mockTaskManager.runSoon).not.toHaveBeenCalledWith(globalTimeoutTaskId);
    });

    it('should schedule immediate resume when only workflow-global-timeout is idle', async () => {
      const globalTimeoutTaskId = getWorkflowGlobalTimeoutResumeTaskId(workflowExecutionId);
      mockTaskManager.fetch
        .mockResolvedValueOnce({
          docs: [
            {
              id: globalTimeoutTaskId,
              taskType: WORKFLOW_RESUME_TASK_TYPE,
              params: { workflowRunId: workflowExecutionId, spaceId: 'default' },
              state: {},
              scope: [`workflow:execution:${workflowExecutionId}`],
              runAt: new Date('2099-01-01T00:00:00.000Z'),
            },
          ],
        } as any)
        .mockResolvedValueOnce({ docs: [] } as any);
      mockTaskManager.schedule.mockResolvedValue({ id: 'new-resume-task' } as any);

      await workflowTaskManager.forceRunIdleTasks(workflowExecutionId, {
        spaceId: 'default',
        fakeRequest,
      });

      expect(mockTaskManager.runSoon).not.toHaveBeenCalledWith(globalTimeoutTaskId);
      expect(mockTaskManager.ensureScheduled).toHaveBeenCalledTimes(1);
      expect(mockTaskManager.runSoon).toHaveBeenCalledWith(
        getWorkflowImmediateResumeTaskId('test-execution-id')
      );
    });
  });

  describe('queued workflow run tasks', () => {
    it('scheduleDormantQueuedRunTask schedules workflow:run with queue TTL runAt and trigger request', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2025-08-05T20:00:00.000Z'));
      const workflowExecution = createMockWorkflowExecution({
        triggeredBy: 'alert',
      });
      mockTaskManager.schedule.mockResolvedValue({ id: 'workflow:exec-id:alert' } as any);

      await workflowTaskManager.scheduleDormantQueuedRunTask({
        workflowExecution,
        request: fakeRequest,
      });

      expect(mockTaskManager.removeIfExists).toHaveBeenCalledWith(
        'workflow:test-execution-id:alert'
      );
      expect(mockTaskManager.schedule).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'workflow:test-execution-id:alert',
          taskType: 'workflow:run',
          runAt: new Date('2025-08-06T20:00:00.000Z'),
        }),
        { request: fakeRequest, cloneApiKey: true }
      );
      expect(mockTaskManager.schedule.mock.calls[0][0].priority).toBe(TaskPriority.Standard);
      jest.useRealTimers();
    });

    it('scheduleDormantQueuedRunTask uses UserInteractive priority when context flag is set', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2025-08-05T20:00:00.000Z'));
      const workflowExecution = createMockWorkflowExecution({
        triggeredBy: 'manual',
        context: { isUserInteractive: true },
      });
      mockTaskManager.schedule.mockResolvedValue({
        id: 'workflow:test-execution-id:manual',
      } as any);

      await workflowTaskManager.scheduleDormantQueuedRunTask({
        workflowExecution,
        request: fakeRequest,
      });

      expect(mockTaskManager.schedule).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'workflow:test-execution-id:manual',
          taskType: 'workflow:run',
          priority: TaskPriority.UserInteractive,
        }),
        { request: fakeRequest, cloneApiKey: true }
      );
      jest.useRealTimers();
    });

    it('promoteQueuedRunTask calls runSoon on the dormant task id', async () => {
      await workflowTaskManager.promoteQueuedRunTask({
        executionId: 'exec-1',
        triggeredBy: 'manual',
      });

      expect(mockTaskManager.runSoon).toHaveBeenCalledWith('workflow:exec-1:manual');
    });

    it('removeQueuedRunTask removes the dormant task id', async () => {
      await workflowTaskManager.removeQueuedRunTask({
        executionId: 'exec-1',
        triggeredBy: 'manual',
      });

      expect(mockTaskManager.removeIfExists).toHaveBeenCalledWith('workflow:exec-1:manual');
    });
  });

  describe('hasActiveInitialRunner', () => {
    const nowMs = Date.parse('2026-12-16T08:00:00.000Z');
    const staleCancelledAt = new Date(
      nowMs - ORPHANED_RUNNING_CANCEL_GRACE_MS - 1000
    ).toISOString();
    const recentCancelledAt = new Date(nowMs - 1000).toISOString();

    const createInMemoryLockManager = (): InlineExecutionLockManager => {
      const heldLocks = new Map<
        string,
        { createdAt: string; expiresAt: string; metadata: Record<string, any>; token: string }
      >();
      return {
        withLock: jest.fn(async (lockId, callback, options) => {
          if (heldLocks.has(lockId)) {
            throw new LockAcquisitionError(`Lock "${lockId}" not acquired`);
          }
          heldLocks.set(lockId, {
            createdAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 30_000).toISOString(),
            metadata: options?.metadata ?? {},
            token: 'test-token',
          });
          try {
            return await callback();
          } finally {
            heldLocks.delete(lockId);
          }
        }),
        getLock: jest.fn(async (lockId) => heldLocks.get(lockId)),
      };
    };

    it('always returns true when cancelRequested is not set without querying Task Manager', async () => {
      const result = await workflowTaskManager.hasActiveInitialRunner(
        {
          id: 'exec-1',
          workflowId: 'wf-1',
          triggeredBy: 'manual',
          cancelRequested: false,
        },
        { nowMs }
      );

      expect(result).toBe(true);
      expect(mockTaskManager.get).not.toHaveBeenCalled();
    });

    it('returns true for a cancelled execution while its workflow:run task is runnable', async () => {
      mockTaskManager.get.mockResolvedValue({
        ...taskManagerMock.createTask(),
        id: 'workflow:exec-1:manual',
        status: TaskStatus.Running,
      });

      const result = await workflowTaskManager.hasActiveInitialRunner(
        {
          id: 'exec-1',
          workflowId: 'wf-1',
          triggeredBy: 'manual',
          cancelRequested: true,
          cancelledAt: staleCancelledAt,
        },
        { nowMs }
      );

      expect(result).toBe(true);
      expect(mockTaskManager.get).toHaveBeenCalledWith('workflow:exec-1:manual');
    });

    it.each([TaskStatus.Failed, TaskStatus.DeadLetter, TaskStatus.ShouldDelete])(
      'returns false when the workflow:run task is retained in non-runnable status %s',
      async (status) => {
        mockTaskManager.get.mockResolvedValue({
          ...taskManagerMock.createTask(),
          id: 'workflow:exec-failed-task:manual',
          status,
        });

        const result = await workflowTaskManager.hasActiveInitialRunner(
          {
            id: 'exec-failed-task',
            workflowId: 'wf-1',
            triggeredBy: 'manual',
            cancelRequested: true,
            cancelledAt: staleCancelledAt,
          },
          { nowMs }
        );

        expect(result).toBe(false);
      }
    );

    it('returns true when workflow:run is missing but cancelledAt is within grace window', async () => {
      mockTaskManager.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());

      const result = await workflowTaskManager.hasActiveInitialRunner(
        {
          id: 'exec-inline',
          workflowId: 'wf-1',
          triggeredBy: 'manual',
          cancelRequested: true,
          cancelledAt: recentCancelledAt,
        },
        { nowMs }
      );

      expect(result).toBe(true);
    });

    it('returns true while an inline execution is tracked in-process even past the grace window', async () => {
      mockTaskManager.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());

      const release = trackActiveInlineExecution('exec-inline-stalled');
      try {
        const whileActive = await workflowTaskManager.hasActiveInitialRunner(
          {
            id: 'exec-inline-stalled',
            workflowId: 'wf-1',
            triggeredBy: 'manual',
            cancelRequested: true,
            cancelledAt: staleCancelledAt,
          },
          { nowMs }
        );
        expect(whileActive).toBe(true);
        expect(mockTaskManager.get).not.toHaveBeenCalled();
      } finally {
        release();
      }

      const afterRelease = await workflowTaskManager.hasActiveInitialRunner(
        {
          id: 'exec-inline-stalled',
          workflowId: 'wf-1',
          triggeredBy: 'manual',
          cancelRequested: true,
          cancelledAt: staleCancelledAt,
        },
        { nowMs }
      );
      expect(afterRelease).toBe(false);
    });

    it('returns false for an orphaned cancelled execution once workflow:run is missing and grace window elapsed', async () => {
      mockTaskManager.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());

      const result = await workflowTaskManager.hasActiveInitialRunner(
        {
          id: 'exec-orphan',
          workflowId: 'wf-1',
          triggeredBy: 'manual',
          cancelRequested: true,
          cancelledAt: staleCancelledAt,
        },
        { nowMs }
      );

      expect(result).toBe(false);
      expect(mockTaskManager.get).toHaveBeenCalledWith('workflow:exec-orphan:manual');
    });

    it('returns true for a promoted queued scheduled execution while its execution-scoped task is active even if recurring task is idle', async () => {
      mockTaskManager.get.mockImplementation(async (id) => {
        if (id === 'workflow:exec-promoted:scheduled') {
          return {
            ...taskManagerMock.createTask(),
            id,
            status: TaskStatus.Running,
          };
        }
        return {
          ...taskManagerMock.createTask(),
          id,
          status: TaskStatus.Idle,
        };
      });

      const result = await workflowTaskManager.hasActiveInitialRunner(
        {
          id: 'exec-promoted',
          workflowId: 'wf-alertzero',
          triggeredBy: 'scheduled',
          cancelRequested: true,
          cancelledAt: staleCancelledAt,
          taskRunAt: '2026-12-16T07:00:00.000Z',
        },
        { nowMs }
      );

      expect(result).toBe(true);
      expect(mockTaskManager.get).toHaveBeenCalledWith('workflow:exec-promoted:scheduled');
    });

    it('returns true for a cancelled scheduled execution while workflow:scheduled is running the matching tick', async () => {
      const tickRunAt = new Date('2026-12-16T07:55:00.000Z');
      mockTaskManager.get.mockImplementation(async (id) => {
        if (id === 'workflow:wf-alertzero:scheduled') {
          return {
            ...taskManagerMock.createTask(),
            id,
            status: TaskStatus.Running,
            runAt: tickRunAt,
          };
        }
        throw SavedObjectsErrorHelpers.createGenericNotFoundError();
      });

      const result = await workflowTaskManager.hasActiveInitialRunner(
        {
          id: 'exec-sched-1',
          workflowId: 'wf-alertzero',
          triggeredBy: 'scheduled',
          cancelRequested: true,
          cancelledAt: staleCancelledAt,
          taskRunAt: tickRunAt.toISOString(),
        },
        { nowMs }
      );

      expect(result).toBe(true);
      expect(mockTaskManager.get).toHaveBeenCalledWith('workflow:exec-sched-1:scheduled');
      expect(mockTaskManager.get).toHaveBeenCalledWith('workflow:wf-alertzero:scheduled');
    });

    it('returns false for an older orphaned scheduled execution when workflow:scheduled is running a newer tick', async () => {
      const olderTick = '2026-12-16T07:00:00.000Z';
      const newerTick = new Date('2026-12-16T07:59:00.000Z');
      mockTaskManager.get.mockImplementation(async (id) => {
        if (id === 'workflow:wf-alertzero:scheduled') {
          return {
            ...taskManagerMock.createTask(),
            id,
            status: TaskStatus.Running,
            runAt: newerTick,
          };
        }
        throw SavedObjectsErrorHelpers.createGenericNotFoundError();
      });

      const result = await workflowTaskManager.hasActiveInitialRunner(
        {
          id: 'exec-sched-old-orphan',
          workflowId: 'wf-alertzero',
          triggeredBy: 'scheduled',
          cancelRequested: true,
          cancelledAt: staleCancelledAt,
          taskRunAt: olderTick,
        },
        { nowMs }
      );

      expect(result).toBe(false);
    });

    it('fails safe and returns true when Task Manager get throws a non-404 error', async () => {
      mockTaskManager.get.mockRejectedValue(new Error('ES unavailable'));

      const result = await workflowTaskManager.hasActiveInitialRunner(
        {
          id: 'exec-1',
          workflowId: 'wf-1',
          triggeredBy: 'manual',
          cancelRequested: true,
          cancelledAt: staleCancelledAt,
        },
        { nowMs }
      );

      expect(result).toBe(true);
    });

    it('makes zero lock-index writes for short or uncancelled inline executions', async () => {
      const sharedLockManager = createInMemoryLockManager();
      const getCancelState = jest.fn().mockResolvedValue({ cancelRequested: false });

      // Short inline run: finishes before the first poll tick (0 reads, 0 lock writes).
      await withInlineExecutionLease('exec-short-inline', async () => 'fast', {
        lockManager: sharedLockManager,
        getCancelState,
        pollIntervalMs: 50,
      });
      expect(getCancelState).not.toHaveBeenCalled();
      expect(sharedLockManager.withLock).not.toHaveBeenCalled();

      // Long uncancelled inline run: polls cancel state, never acquires a lock.
      await withInlineExecutionLease(
        'exec-long-uncancelled-inline',
        () => new Promise((resolve) => setTimeout(resolve, 45)),
        {
          lockManager: sharedLockManager,
          getCancelState,
          pollIntervalMs: 10,
        }
      );
      expect(getCancelState).toHaveBeenCalled();
      expect(sharedLockManager.withLock).not.toHaveBeenCalled();
    });

    it('acquires the cross-node lease on Node A once cancelRequested is observed and defers on Node B past the grace window', async () => {
      mockTaskManager.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());
      const sharedLockManager = createInMemoryLockManager();
      let cancelRequested = false;

      let nodeA!: typeof import('./workflow_task_manager');
      let nodeB!: typeof import('./workflow_task_manager');
      jest.isolateModules(() => {
        nodeA = require('./workflow_task_manager');
      });
      jest.isolateModules(() => {
        nodeB = require('./workflow_task_manager');
      });

      let finishNodeA!: () => void;
      const nodeARunning = new Promise<void>((resolve) => {
        finishNodeA = resolve;
      });
      let leaseAcquired!: () => void;
      const waitForLeaseAcquired = new Promise<void>((resolve) => {
        leaseAcquired = resolve;
      });
      const baseWithLock = sharedLockManager.withLock;
      sharedLockManager.withLock = jest.fn(async (lockId, callback, options) =>
        baseWithLock(
          lockId,
          async () => {
            leaseAcquired();
            return await callback();
          },
          options
        )
      );

      const nodeAPromise = nodeA.withInlineExecutionLease(
        'exec-inline-cross-node',
        async () => {
          await nodeARunning;
        },
        {
          lockManager: sharedLockManager,
          getCancelState: async () => ({ cancelRequested, cancelledAt: recentCancelledAt }),
          pollIntervalMs: 5,
        }
      );

      // Before cancel is requested, no lock write has occurred.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(sharedLockManager.withLock).not.toHaveBeenCalled();

      // Once cancelRequested is set, Node A acquires the cross-node lease on its next poll.
      cancelRequested = true;
      await waitForLeaseAcquired;

      const nodeBTaskManager = new nodeB.WorkflowTaskManager(mockTaskManager);
      const whileActiveOnNodeA = await nodeBTaskManager.hasActiveInitialRunner(
        {
          id: 'exec-inline-cross-node',
          workflowId: 'wf-1',
          triggeredBy: 'manual',
          cancelRequested: true,
          cancelledAt: staleCancelledAt,
        },
        { nowMs, lockManager: sharedLockManager }
      );
      expect(whileActiveOnNodeA).toBe(true);
      expect(sharedLockManager.getLock).toHaveBeenCalledWith(
        inlineExecutionLockId('exec-inline-cross-node')
      );

      finishNodeA();
      await nodeAPromise;

      const afterNodeAFinished = await nodeBTaskManager.hasActiveInitialRunner(
        {
          id: 'exec-inline-cross-node',
          workflowId: 'wf-1',
          triggeredBy: 'manual',
          cancelRequested: true,
          cancelledAt: staleCancelledAt,
        },
        { nowMs, lockManager: sharedLockManager }
      );
      expect(afterNodeAFinished).toBe(false);
    });

    it('retries after a transient first lock failure so Node B still sees an active runner past the grace window', async () => {
      mockTaskManager.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());
      const sharedLockManager = createInMemoryLockManager();
      const baseWithLock = sharedLockManager.withLock;
      let acquireAttempts = 0;
      let secondAcquireSucceeded!: () => void;
      const waitForSecondAcquire = new Promise<void>((resolve) => {
        secondAcquireSucceeded = resolve;
      });
      sharedLockManager.withLock = jest.fn(async (lockId, callback, options) => {
        acquireAttempts += 1;
        if (acquireAttempts === 1) {
          throw new LockAcquisitionError('transient first acquire failure');
        }
        return baseWithLock(
          lockId,
          async () => {
            secondAcquireSucceeded();
            return await callback();
          },
          options
        );
      });

      let nodeA!: typeof import('./workflow_task_manager');
      let nodeB!: typeof import('./workflow_task_manager');
      jest.isolateModules(() => {
        nodeA = require('./workflow_task_manager');
      });
      jest.isolateModules(() => {
        nodeB = require('./workflow_task_manager');
      });

      let finishNodeA!: () => void;
      const nodeARunning = new Promise<void>((resolve) => {
        finishNodeA = resolve;
      });
      const logger = { warn: jest.fn() };
      let observedSignal!: AbortSignal;

      const nodeAPromise = nodeA.withInlineExecutionLease(
        'exec-transient-lock-fail',
        async (signal) => {
          observedSignal = signal;
          await nodeARunning;
        },
        {
          lockManager: sharedLockManager,
          getCancelState: async () => ({ cancelRequested: true, cancelledAt: recentCancelledAt }),
          pollIntervalMs: 5,
          retryIntervalMs: 5,
          now: () => nowMs,
          logger,
        }
      );

      await waitForSecondAcquire;
      expect(acquireAttempts).toBe(2);
      expect(observedSignal.aborted).toBe(false);

      const nodeBTaskManager = new nodeB.WorkflowTaskManager(mockTaskManager);
      const activePastGrace = await nodeBTaskManager.hasActiveInitialRunner(
        {
          id: 'exec-transient-lock-fail',
          workflowId: 'wf-1',
          triggeredBy: 'manual',
          cancelRequested: true,
          cancelledAt: staleCancelledAt,
        },
        { nowMs, lockManager: sharedLockManager }
      );
      expect(activePastGrace).toBe(true);

      finishNodeA();
      await nodeAPromise;
    });

    it('re-acquires the cross-node lease if renewal lapses while the inline execution is still running', async () => {
      mockTaskManager.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());
      const heldLocks = new Map<
        string,
        { createdAt: string; expiresAt: string; metadata: Record<string, any>; token: string }
      >();
      let acquireCount = 0;
      let firstAcquired!: () => void;
      const waitForFirstAcquire = new Promise<void>((resolve) => {
        firstAcquired = resolve;
      });
      let reacquired!: () => void;
      const waitForReacquire = new Promise<void>((resolve) => {
        reacquired = resolve;
      });
      const lockManager: InlineExecutionLockManager = {
        withLock: jest.fn(async (lockId, callback) => {
          acquireCount += 1;
          const token = `token-${acquireCount}`;
          heldLocks.set(lockId, {
            createdAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 30_000).toISOString(),
            metadata: {},
            token,
          });
          if (acquireCount === 1) firstAcquired();
          if (acquireCount === 2) reacquired();
          try {
            return await callback();
          } finally {
            if (heldLocks.get(lockId)?.token === token) {
              heldLocks.delete(lockId);
            }
          }
        }),
        getLock: jest.fn(async (lockId) => heldLocks.get(lockId)),
      };

      let finishRun!: () => void;
      const runDone = new Promise<void>((resolve) => {
        finishRun = resolve;
      });
      const logger = { warn: jest.fn() };

      const runPromise = withInlineExecutionLease(
        'exec-renewal-lapse',
        async () => {
          await runDone;
        },
        {
          lockManager,
          getCancelState: async () => ({ cancelRequested: true, cancelledAt: recentCancelledAt }),
          pollIntervalMs: 5,
          retryIntervalMs: 5,
          now: () => nowMs,
          logger,
        }
      );

      await waitForFirstAcquire;
      // Simulate the lock expiring / disappearing due to a renewal lapse.
      heldLocks.delete(inlineExecutionLockId('exec-renewal-lapse'));

      await waitForReacquire;
      expect(acquireCount).toBe(2);
      expect(await lockManager.getLock(inlineExecutionLockId('exec-renewal-lapse'))).toBeDefined();

      finishRun();
      await runPromise;
    });

    it('aborts the inline runner signal if lock acquisition keeps failing past the cancel grace window', async () => {
      const logger = { warn: jest.fn() };
      const lockManager: InlineExecutionLockManager = {
        withLock: jest.fn().mockRejectedValue(new LockAcquisitionError('lock unavailable')),
        getLock: jest.fn().mockResolvedValue(undefined),
      };
      let abortedObserved = false;

      const result = await withInlineExecutionLease(
        'exec-lock-acquire-fail-past-grace',
        (signal) =>
          new Promise<string>((resolve) => {
            if (signal.aborted) {
              abortedObserved = true;
              resolve('aborted');
              return;
            }
            signal.addEventListener(
              'abort',
              () => {
                abortedObserved = true;
                resolve('aborted');
              },
              { once: true }
            );
          }),
        {
          lockManager,
          getCancelState: async () => ({ cancelRequested: true, cancelledAt: staleCancelledAt }),
          pollIntervalMs: 5,
          retryIntervalMs: 5,
          now: () => nowMs,
          logger,
        }
      );

      expect(result).toBe('aborted');
      expect(abortedObserved).toBe(true);
      expect(logger.warn).toHaveBeenCalled();
    });

    it('fails safe and returns true when checking the cross-node inline lease throws', async () => {
      mockTaskManager.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());
      const lockManager: Pick<InlineExecutionLockManager, 'getLock'> = {
        getLock: jest.fn().mockRejectedValue(new Error('lock index unavailable')),
      };

      const result = await workflowTaskManager.hasActiveInitialRunner(
        {
          id: 'exec-lock-read-error',
          workflowId: 'wf-1',
          triggeredBy: 'manual',
          cancelRequested: true,
          cancelledAt: staleCancelledAt,
        },
        { nowMs, lockManager }
      );

      expect(result).toBe(true);
    });

    it('propagates errors from fn and releases the lease when inline execution throws after acquiring it', async () => {
      const sharedLockManager = createInMemoryLockManager();
      let leaseAcquired!: () => void;
      const waitForLeaseAcquired = new Promise<void>((resolve) => {
        leaseAcquired = resolve;
      });
      const baseWithLock = sharedLockManager.withLock;
      sharedLockManager.withLock = jest.fn(async (lockId, callback, options) =>
        baseWithLock(
          lockId,
          async () => {
            leaseAcquired();
            return await callback();
          },
          options
        )
      );
      const fn = jest.fn(async () => {
        await waitForLeaseAcquired;
        throw new Error('step failed');
      });

      await expect(
        withInlineExecutionLease('exec-fn-throws', fn, {
          lockManager: sharedLockManager,
          getCancelState: async () => ({ cancelRequested: true, cancelledAt: recentCancelledAt }),
          pollIntervalMs: 5,
        })
      ).rejects.toThrow('step failed');

      expect(fn).toHaveBeenCalledTimes(1);
      expect(
        await sharedLockManager.getLock(inlineExecutionLockId('exec-fn-throws'))
      ).toBeUndefined();
    });
  });
});
