/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import type { KibanaRequest } from '@kbn/core/server';
import { coreMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import {
  isUnrecoverableError,
  TaskAlreadyRunningError,
  TaskPriority,
  TaskStatus,
} from '@kbn/task-manager-plugin/server';
import type { ConcreteTaskInstance, TaskRegisterDefinition } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { getErrorSource, TaskErrorSource } from '@kbn/task-manager-plugin/server/task_running';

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
jest.mock('elastic-apm-node', () => ({
  default: {
    currentTransaction: null,
    startSpan: jest.fn(),
  },
}));

const mockResolveInterruptedWorkflowResumeTask = jest.fn();
const mockResolveExhaustedWorkflowRunTask = jest.fn().mockResolvedValue(undefined);
const mockFailExecutionMissingIdentity = jest.fn().mockResolvedValue(undefined);
jest.mock('./lib/task_recovery', () => {
  const actual = jest.requireActual('./lib/task_recovery');
  return {
    ...actual,
    resolveInterruptedWorkflowResumeTask: (...args: unknown[]) =>
      mockResolveInterruptedWorkflowResumeTask(...args),
    resolveExhaustedWorkflowRunTask: (...args: unknown[]) =>
      mockResolveExhaustedWorkflowRunTask(...args),
    failExecutionMissingIdentity: (...args: unknown[]) => mockFailExecutionMissingIdentity(...args),
  };
});

const mockHandlePostExecutionLoop = jest.fn().mockResolvedValue(undefined);
jest.mock('./execution_functions/handle_post_execution_loop', () => ({
  handlePostExecutionLoop: (...args: unknown[]) => mockHandlePostExecutionLoop(...args),
}));

const mockFinalizeWorkflowStartFailure = jest.fn();
jest.mock('./execution_functions/finalize_workflow_start_failure', () => ({
  finalizeWorkflowStartFailure: (...args: unknown[]) => mockFinalizeWorkflowStartFailure(...args),
}));

const mockCompleteStartFailureCleanup = jest.fn().mockResolvedValue(undefined);
jest.mock('./execution_functions/complete_start_failure_cleanup', () => ({
  completeStartFailureCleanup: (...args: unknown[]) => mockCompleteStartFailureCleanup(...args),
}));

const mockResumeWorkflow = jest.fn();
const mockRunWorkflow = jest.fn();
jest.mock('./execution_functions', () => {
  const actual = jest.requireActual('./execution_functions');
  return {
    ...actual,
    resumeWorkflow: (...args: unknown[]) => mockResumeWorkflow(...args),
    runWorkflow: (...args: unknown[]) => mockRunWorkflow(...args),
  };
});

const mockGetWorkflowExecutionById = jest.fn();
const mockUpdateWorkflowExecution = jest.fn();
jest.mock('./repositories/workflow_execution_repository', () => ({
  WorkflowExecutionRepository: jest.fn().mockImplementation(() => ({
    getWorkflowExecutionById: mockGetWorkflowExecutionById,
    updateWorkflowExecution: mockUpdateWorkflowExecution,
  })),
}));

const mockGetStepExecutionsByWorkflowExecution = jest.fn();
const mockStepBulkUpsert = jest.fn();
jest.mock('./repositories/step_execution_repository', () => ({
  StepExecutionRepository: jest.fn().mockImplementation(() => ({
    getStepExecutionsByWorkflowExecution: mockGetStepExecutionsByWorkflowExecution,
    bulkUpsert: mockStepBulkUpsert,
  })),
}));

const mockPublishFinishedWorkflowExecution = jest.fn();
jest.mock('./topics/publish_finished_workflow_execution', () => ({
  publishFinishedWorkflowExecution: (...args: unknown[]) =>
    mockPublishFinishedWorkflowExecution(...args),
}));

import { ExecutionStatus } from '@kbn/workflows';
import { ConcurrencyManager } from './concurrency/concurrency_manager';
import { toWorkflowIdentityTaskError } from './lib/workflow_identity_task_error';
import { WorkflowsExecutionEnginePlugin } from './plugin';
import { WORKFLOW_RESUME_TASK_TYPE, WORKFLOW_RUN_TASK_TYPE } from './workflow_task_manager/types';
import {
  getWorkflowGlobalTimeoutResumeTaskId,
  getWorkflowImmediateResumeTaskId,
  getWorkflowWakeTaskId,
  WORKFLOW_PARKED_RUNNER_DELAY_MS,
  WorkflowTaskManager,
} from './workflow_task_manager/workflow_task_manager';

describe('workflow:resume task runner event fields', () => {
  let taskDefinitions: Record<string, TaskRegisterDefinition>;
  let taskManagerStart: ReturnType<typeof taskManagerMock.createStart>;

  const setupPlugin = () => {
    taskDefinitions = {};
    const initializerContext = coreMock.createPluginInitializerContext({
      logging: { console: false },
      eventDriven: { enabled: true, logEvents: true, maxChainDepth: 10 },
      storage: { source: 'plain_index', dataRetention: '90d' },
    });
    const plugin = new WorkflowsExecutionEnginePlugin(initializerContext);
    const coreSetup = coreMock.createSetup();
    const coreStart = coreMock.createStart();
    taskManagerStart = taskManagerMock.createStart();
    taskManagerStart.bulkGet.mockResolvedValue([]);
    coreSetup.getStartServices.mockResolvedValue([
      coreStart,
      {
        taskManager: taskManagerStart,
        actions: {} as never,
        workflowsExtensions: {} as never,
        licensing: licensingMock.createStart(),
      },
      {} as never,
    ]);

    const taskManagerSetup = taskManagerMock.createSetup();
    taskManagerSetup.registerTaskDefinitions.mockImplementation((definitions) => {
      Object.assign(taskDefinitions, definitions);
    });

    plugin.setup(coreSetup as never, {
      taskManager: taskManagerSetup,
      cloud: {} as never,
      workflowsExtensions: { registerConnectorAdapter: jest.fn() } as never,
    });
    return { coreStart };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockResolveInterruptedWorkflowResumeTask.mockResolvedValue({ action: 'resume_workflow' });
    mockResolveExhaustedWorkflowRunTask.mockResolvedValue(undefined);
    mockFailExecutionMissingIdentity.mockResolvedValue(undefined);
    mockResumeWorkflow.mockResolvedValue({});
    mockRunWorkflow.mockResolvedValue({});
    mockGetWorkflowExecutionById.mockResolvedValue(null);
    mockUpdateWorkflowExecution.mockResolvedValue(undefined);
    mockGetStepExecutionsByWorkflowExecution.mockResolvedValue([]);
    mockStepBulkUpsert.mockResolvedValue(undefined);
    mockPublishFinishedWorkflowExecution.mockResolvedValue(undefined);
  });

  it('defers an immediate resume while the initial execution is still running', async () => {
    setupPlugin();
    mockGetWorkflowExecutionById.mockResolvedValue({ status: 'running' });
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: getWorkflowImmediateResumeTaskId('exec-initial'),
          params: { workflowRunId: 'exec-initial', spaceId: 'default' },
          attempts: 1,
        },
        fakeRequest: {} as KibanaRequest,
      })
    );
    expect(await runner.run()).toEqual({ runAt: expect.any(Date), state: {} });
    expect(mockResumeWorkflow).not.toHaveBeenCalled();
    expect(mockResolveInterruptedWorkflowResumeTask).not.toHaveBeenCalled();
  });

  it('lets interrupted resume claims reach recovery even when execution is running', async () => {
    setupPlugin();
    mockGetWorkflowExecutionById.mockResolvedValue({ status: 'running' });
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: getWorkflowImmediateResumeTaskId('exec-interrupted'),
          params: { workflowRunId: 'exec-interrupted', spaceId: 'default' },
          attempts: 2,
        },
        fakeRequest: {} as KibanaRequest,
      })
    );
    await runner.run();
    expect(mockResolveInterruptedWorkflowResumeTask).toHaveBeenCalledWith(
      expect.objectContaining({ workflowRunId: 'exec-interrupted', taskAttempts: 2 })
    );
  });

  it('retains the stable wake task after dispatch and deletes it only after terminal state', async () => {
    setupPlugin();
    mockGetWorkflowExecutionById.mockResolvedValue({ status: 'waiting_for_input' });
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: getWorkflowWakeTaskId('retained'),
          params: { workflowRunId: 'retained', spaceId: 'default' },
        },
        fakeRequest: {} as KibanaRequest,
      })
    );
    // A new caller may ensure this same task while the current dispatch finishes.
    expect(await runner.run()).toEqual({
      runAt: expect.any(Date),
      state: {},
      priority: TaskPriority.Standard,
    });
    expect(mockResumeWorkflow).not.toHaveBeenCalled();
    taskManagerStart.runSoon.mockRejectedValueOnce(new TaskAlreadyRunningError('runner'));
    expect(await runner.run()).toEqual({
      runAt: expect.any(Date),
      state: {},
      priority: TaskPriority.Standard,
    });
    expect(taskManagerStart.bulkRemove).not.toHaveBeenCalled();
    mockGetWorkflowExecutionById.mockResolvedValue({ status: 'completed' });
    const idleTasks = [
      getWorkflowImmediateResumeTaskId('retained'),
      getWorkflowGlobalTimeoutResumeTaskId('retained'),
    ].map((id) => ({ ...taskManagerMock.createTask(), id, status: TaskStatus.Idle, attempts: 0 }));
    taskManagerStart.fetch.mockResolvedValue({ docs: idleTasks, versionMap: new Map() });
    taskManagerStart.bulkGet.mockResolvedValue(
      idleTasks.map((value) => ({ tag: 'ok' as const, value }))
    );
    expect(await runner.run()).toBeUndefined();
    expect(taskManagerStart.bulkRemove).toHaveBeenCalledWith(idleTasks.map(({ id }) => id));
  });

  it('parks the immediate runner while the execution is still waiting', async () => {
    setupPlugin();
    const workflowRunId = 'exec-parked';
    mockResumeWorkflow.mockResolvedValue({});
    mockGetWorkflowExecutionById.mockResolvedValue({
      id: workflowRunId,
      workflowId: 'wf-parked',
      spaceId: 'default',
      status: 'waiting_for_input',
    });
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: getWorkflowImmediateResumeTaskId(workflowRunId),
          params: { workflowRunId, spaceId: 'default' },
          attempts: 1,
        },
        fakeRequest: {} as KibanaRequest,
      })
    );

    const before = Date.now();
    const result = await runner.run();

    expect(mockResumeWorkflow).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      runAt: expect.any(Date),
      state: {},
      priority: TaskPriority.Standard,
    });
    expect((result as { runAt: Date }).runAt.getTime()).toBeGreaterThanOrEqual(
      before + WORKFLOW_PARKED_RUNNER_DELAY_MS
    );
  });

  it('parks the immediate runner at Standard priority during a fast resume', async () => {
    setupPlugin();
    const workflowRunId = 'exec-parked-fast';
    mockResumeWorkflow.mockResolvedValue({});
    mockGetWorkflowExecutionById.mockResolvedValue({
      id: workflowRunId,
      workflowId: 'wf-parked',
      spaceId: 'default',
      status: 'waiting_for_input',
      context: { fastResumeUntil: Date.now() + 60_000 },
    });
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: getWorkflowImmediateResumeTaskId(workflowRunId),
          params: { workflowRunId, spaceId: 'default' },
          attempts: 1,
        },
        fakeRequest: {} as KibanaRequest,
      })
    );

    expect(await runner.run()).toMatchObject({ priority: TaskPriority.Standard });
  });

  it('deletes the immediate runner when the resumed execution is terminal', async () => {
    setupPlugin();
    const workflowRunId = 'exec-runner-done';
    mockResumeWorkflow.mockResolvedValue({});
    mockGetWorkflowExecutionById.mockResolvedValue({
      id: workflowRunId,
      workflowId: 'wf-runner-done',
      spaceId: 'default',
      status: 'completed',
    });
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: getWorkflowImmediateResumeTaskId(workflowRunId),
          params: { workflowRunId, spaceId: 'default' },
          attempts: 1,
        },
        fakeRequest: {} as KibanaRequest,
      })
    );

    expect(await runner.run()).toBeUndefined();
  });

  it('does not remove a claimed runner when the retained wake sees a terminal execution', async () => {
    setupPlugin();
    mockGetWorkflowExecutionById.mockResolvedValue({ status: 'failed' });
    const claimedRunner = {
      ...taskManagerMock.createTask(),
      id: getWorkflowImmediateResumeTaskId('claimed'),
      status: TaskStatus.Running,
    };
    // The search still reports the runner idle; the fresh read sees the claim.
    taskManagerStart.fetch.mockResolvedValue({
      docs: [{ ...claimedRunner, status: TaskStatus.Idle }],
      versionMap: new Map(),
    });
    taskManagerStart.bulkGet.mockResolvedValue([{ tag: 'ok', value: claimedRunner }]);
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: getWorkflowWakeTaskId('claimed'),
          params: { workflowRunId: 'claimed', spaceId: 'default' },
        },
        fakeRequest: {} as KibanaRequest,
      })
    );

    expect(await runner.run()).toBeUndefined();
    expect(taskManagerStart.bulkGet).toHaveBeenCalledWith([claimedRunner.id]);
    expect(taskManagerStart.bulkRemove).not.toHaveBeenCalled();
  });

  it('keeps the execution tasks when the retained wake read fails', async () => {
    setupPlugin();
    mockGetWorkflowExecutionById.mockRejectedValue(new Error('Incomplete Elasticsearch read'));
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: getWorkflowWakeTaskId('unreadable'),
          params: { workflowRunId: 'unreadable', spaceId: 'default' },
        },
        fakeRequest: {} as KibanaRequest,
      })
    );

    await expect(runner.run()).rejects.toThrow('Incomplete Elasticsearch read');
    expect(taskManagerStart.bulkRemove).not.toHaveBeenCalled();
  });

  it('removes the execution tasks when the retained wake confirms the execution is gone', async () => {
    setupPlugin();
    mockGetWorkflowExecutionById.mockResolvedValue(null);
    const idleTask = {
      ...taskManagerMock.createTask(),
      id: getWorkflowGlobalTimeoutResumeTaskId('gone'),
      status: TaskStatus.Idle,
      attempts: 0,
    };
    taskManagerStart.fetch.mockResolvedValue({ docs: [idleTask], versionMap: new Map() });
    taskManagerStart.bulkGet.mockResolvedValue([{ tag: 'ok', value: idleTask }]);
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: getWorkflowWakeTaskId('gone'),
          params: { workflowRunId: 'gone', spaceId: 'default' },
        },
        fakeRequest: {} as KibanaRequest,
      })
    );

    expect(await runner.run()).toBeUndefined();
    expect(taskManagerStart.bulkRemove).toHaveBeenCalledWith([idleTask.id]);
  });

  it('retains interactive priority through a busy handoff and resets it after consumption', async () => {
    setupPlugin();
    mockGetWorkflowExecutionById.mockResolvedValue({
      status: 'waiting_for_input',
      context: { pendingInteractiveResume: true, resumeInput: { approved: true } },
    });
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: getWorkflowWakeTaskId('interactive'),
          params: { workflowRunId: 'interactive', spaceId: 'default' },
          priority: TaskPriority.UserInteractive,
        },
        fakeRequest: {} as KibanaRequest,
      })
    );
    taskManagerStart.runSoon.mockRejectedValueOnce(new TaskAlreadyRunningError('runner'));
    expect(await runner.run()).toMatchObject({ priority: TaskPriority.UserInteractive });
    expect(await runner.run()).toMatchObject({ priority: TaskPriority.UserInteractive });
    expect(taskManagerStart.runSoon).toHaveBeenLastCalledWith(
      getWorkflowImmediateResumeTaskId('interactive'),
      { priority: TaskPriority.UserInteractive }
    );

    mockGetWorkflowExecutionById.mockResolvedValue({
      status: 'waiting',
      context: { pendingInteractiveResume: false, resumeInput: null, isUserInteractive: true },
    });
    expect(await runner.run()).toMatchObject({ priority: TaskPriority.Standard });
    expect(taskManagerStart.runSoon).toHaveBeenLastCalledWith(
      getWorkflowImmediateResumeTaskId('interactive')
    );
  });

  it('requests an interactive immediate claim when a fast-resume parent is woken after its child', async () => {
    setupPlugin();
    mockGetWorkflowExecutionById.mockResolvedValue({
      status: 'waiting_for_child',
      context: { fastResumeUntil: Date.now() + 60_000 },
    });
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: getWorkflowWakeTaskId('fast-parent'),
          params: { workflowRunId: 'fast-parent', spaceId: 'default' },
        },
        fakeRequest: {} as KibanaRequest,
      })
    );

    expect(await runner.run()).toMatchObject({ priority: TaskPriority.UserInteractive });
    expect(taskManagerStart.runSoon).toHaveBeenLastCalledWith(
      getWorkflowImmediateResumeTaskId('fast-parent'),
      { priority: TaskPriority.UserInteractive, requestImmediateClaim: true }
    );
  });

  it('stops requesting immediate claims on wake polls once the fast-resume deadline has passed', async () => {
    setupPlugin();
    mockGetWorkflowExecutionById.mockResolvedValue({
      status: 'waiting_for_input',
      context: { fastResumeUntil: Date.now() - 1 },
    });
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: getWorkflowWakeTaskId('reparked-gate'),
          params: { workflowRunId: 'reparked-gate', spaceId: 'default' },
        },
        fakeRequest: {} as KibanaRequest,
      })
    );

    await runner.run();

    expect(taskManagerStart.runSoon).toHaveBeenLastCalledWith(
      getWorkflowImmediateResumeTaskId('reparked-gate')
    );
  });

  it('dispatches a timeout task through the same immediate runner', async () => {
    setupPlugin();
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: getWorkflowGlobalTimeoutResumeTaskId('exec-timer'),
          params: { workflowRunId: 'exec-timer', spaceId: 'default' },
        },
        fakeRequest: {} as KibanaRequest,
      })
    );
    await runner.run();
    expect(taskManagerStart.runSoon).toHaveBeenCalledWith(
      getWorkflowImmediateResumeTaskId('exec-timer')
    );
    expect(taskManagerStart.ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({ id: getWorkflowWakeTaskId('exec-timer') }),
      expect.objectContaining({ cloneApiKey: true })
    );
    expect(taskManagerStart.ensureScheduled.mock.invocationCallOrder[0]).toBeLessThan(
      taskManagerStart.runSoon.mock.invocationCallOrder[0]
    );
    expect(mockResumeWorkflow).not.toHaveBeenCalled();
  });

  it('hands a busy notification to the retained wake task instead of re-arming itself', async () => {
    setupPlugin();
    taskManagerStart.runSoon.mockRejectedValueOnce(new TaskAlreadyRunningError('active'));
    taskManagerStart.runSoon.mockResolvedValue({ id: 'wake', forced: false });
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          params: { workflowRunId: 'exec-notify', spaceId: 'default' },
          attempts: 2,
        },
        fakeRequest: {} as KibanaRequest,
      })
    );
    expect(await runner.run()).toBeUndefined();
    expect(taskManagerStart.runSoon).toHaveBeenLastCalledWith(getWorkflowWakeTaskId('exec-notify'));
    expect(mockResumeWorkflow).not.toHaveBeenCalled();
    expect(mockResolveInterruptedWorkflowResumeTask).not.toHaveBeenCalled();
  });

  it('completes a busy notification when the retained wake task is already claimed', async () => {
    setupPlugin();
    taskManagerStart.runSoon
      .mockRejectedValueOnce(new TaskAlreadyRunningError('active'))
      .mockRejectedValueOnce(new TaskAlreadyRunningError('wake'));
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          params: { workflowRunId: 'exec-notify', spaceId: 'default' },
        },
        fakeRequest: {} as KibanaRequest,
      })
    );
    expect(await runner.run()).toBeUndefined();
    expect(taskManagerStart.runSoon).toHaveBeenLastCalledWith(getWorkflowWakeTaskId('exec-notify'));
    expect(mockResumeWorkflow).not.toHaveBeenCalled();
  });

  it('does not stamp semantic outcome when an early wake-up defers to the wait deadline', async () => {
    setupPlugin();

    const workflowRunId = 'exec-rearm';
    const spaceId = 'default';
    const idleTimeoutResumeAt = new Date('2024-01-01T11:00:00Z');
    mockResumeWorkflow.mockResolvedValue({ retryAt: idleTimeoutResumeAt });

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          id: getWorkflowImmediateResumeTaskId(workflowRunId),
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: { workflowRunId, spaceId },
          state: {},
          attempts: 1,
          runAt: new Date('2024-01-01T10:00:00Z'),
          scheduledAt: new Date('2024-01-01T09:55:00Z'),
          startedAt: new Date('2024-01-01T10:00:00Z'),
          retryAt: null,
          status: TaskStatus.Running,
          ownerId: 'kibana-instance-id',
        } as ConcreteTaskInstance,
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    const result = await runner.run();

    expect(result).toEqual({
      runAt: idleTimeoutResumeAt,
      state: {},
      priority: TaskPriority.Standard,
    });
    expect(setCustomTaskRunEventFields).not.toHaveBeenCalled();
  });

  it('stamps interrupted when resume interrupt recovery returns task_complete', async () => {
    setupPlugin();
    const workflowRunId = 'exec-interrupted-resume';
    const workflowId = 'wf-interrupted-resume';
    const spaceId = 'default';
    mockResolveInterruptedWorkflowResumeTask.mockResolvedValue({
      action: 'task_complete',
      reason: 'interrupted',
      execution: {
        id: workflowRunId,
        workflowId,
        spaceId,
        status: 'failed',
      },
    });
    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          id: getWorkflowImmediateResumeTaskId(workflowRunId),
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: { workflowRunId, spaceId },
          state: {},
          attempts: 2,
          runAt: new Date('2024-01-01T10:00:00Z'),
          scheduledAt: new Date('2024-01-01T09:55:00Z'),
          startedAt: new Date('2024-01-01T10:00:00Z'),
          retryAt: null,
          status: TaskStatus.Running,
          ownerId: 'kibana-instance-id',
        } as ConcreteTaskInstance,
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    await runner.run();

    expect(mockResumeWorkflow).not.toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: workflowRunId,
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'interrupted',
    });
  });

  it('stamps completed when resume interrupt recovery noop is terminal', async () => {
    setupPlugin();
    const workflowRunId = 'exec-resume-noop';
    const workflowId = 'wf-resume-noop';
    mockResolveInterruptedWorkflowResumeTask.mockResolvedValue({
      action: 'task_complete',
      reason: 'noop',
      execution: {
        id: workflowRunId,
        workflowId,
        spaceId: 'default',
        status: 'completed',
      },
    });
    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          id: getWorkflowImmediateResumeTaskId(workflowRunId),
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: { workflowRunId, spaceId: 'default' },
          state: {},
          attempts: 2,
          runAt: new Date('2024-01-01T10:00:00Z'),
          scheduledAt: new Date('2024-01-01T09:55:00Z'),
          startedAt: new Date('2024-01-01T10:00:00Z'),
          retryAt: null,
          status: TaskStatus.Running,
          ownerId: 'kibana-instance-id',
        } as ConcreteTaskInstance,
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    await runner.run();

    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: workflowRunId,
      workflow_id: workflowId,
      space_id: 'default',
      outcome: 'completed',
    });
  });

  it('stamps completed on happy-path resume', async () => {
    setupPlugin();
    const workflowRunId = 'exec-resume-done';
    const workflowId = 'wf-resume-done';
    mockResumeWorkflow.mockResolvedValue({});
    mockGetWorkflowExecutionById.mockResolvedValue({
      id: workflowRunId,
      workflowId,
      spaceId: 'default',
      status: 'completed',
    });
    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          id: getWorkflowImmediateResumeTaskId(workflowRunId),
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: { workflowRunId, spaceId: 'default' },
          state: {},
          attempts: 1,
          runAt: new Date('2024-01-01T10:00:00Z'),
          scheduledAt: new Date('2024-01-01T09:55:00Z'),
          startedAt: new Date('2024-01-01T10:00:00Z'),
          retryAt: null,
          status: TaskStatus.Running,
          ownerId: 'kibana-instance-id',
        } as ConcreteTaskInstance,
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    await runner.run();

    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: workflowRunId,
      workflow_id: workflowId,
      space_id: 'default',
      outcome: 'completed',
    });
  });

  it('stamps failed when resumeWorkflow throws before max attempts', async () => {
    setupPlugin();
    const workflowRunId = 'exec-resume-failed';
    const workflowId = 'wf-resume-failed';
    mockResumeWorkflow.mockRejectedValue(new Error('boom'));
    mockGetWorkflowExecutionById.mockResolvedValue({
      id: workflowRunId,
      workflowId,
      spaceId: 'default',
      status: 'failed',
    });
    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          id: getWorkflowImmediateResumeTaskId(workflowRunId),
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: { workflowRunId, spaceId: 'default' },
          state: {},
          attempts: 1,
          runAt: new Date('2024-01-01T10:00:00Z'),
          scheduledAt: new Date('2024-01-01T09:55:00Z'),
          startedAt: new Date('2024-01-01T10:00:00Z'),
          retryAt: null,
          status: TaskStatus.Running,
          ownerId: 'kibana-instance-id',
        } as ConcreteTaskInstance,
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    await expect(runner.run()).rejects.toThrow('boom');
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: workflowRunId,
      workflow_id: workflowId,
      space_id: 'default',
      outcome: 'failed',
    });
  });

  it('stamps interrupted when resumeWorkflow throws at max attempts', async () => {
    setupPlugin();
    const workflowRunId = 'exec-resume-exhausted';
    const workflowId = 'wf-resume-exhausted';
    mockResumeWorkflow.mockRejectedValue(new Error('exhausted'));
    mockGetWorkflowExecutionById.mockResolvedValue({
      id: workflowRunId,
      workflowId,
      spaceId: 'default',
      status: 'failed',
    });
    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          id: getWorkflowImmediateResumeTaskId(workflowRunId),
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: { workflowRunId, spaceId: 'default' },
          state: {},
          attempts: 3,
          runAt: new Date('2024-01-01T10:00:00Z'),
          scheduledAt: new Date('2024-01-01T09:55:00Z'),
          startedAt: new Date('2024-01-01T10:00:00Z'),
          retryAt: null,
          status: TaskStatus.Running,
          ownerId: 'kibana-instance-id',
        } as ConcreteTaskInstance,
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    await expect(runner.run()).rejects.toThrow('exhausted');
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: workflowRunId,
      workflow_id: workflowId,
      space_id: 'default',
      outcome: 'interrupted',
    });
  });

  describe('identity-failure retry suppression', () => {
    const buildTaskInstance = (
      workflowRunId: string,
      taskType: string,
      id: string
    ): ConcreteTaskInstance =>
      ({
        id,
        taskType,
        params: { workflowRunId, spaceId: 'default' },
        state: {},
        attempts: 1,
        runAt: new Date('2024-01-01T10:00:00Z'),
        scheduledAt: new Date('2024-01-01T09:55:00Z'),
        startedAt: new Date('2024-01-01T10:00:00Z'),
        retryAt: null,
        status: TaskStatus.Running,
        ownerId: 'kibana-instance-id',
      }) as ConcreteTaskInstance;

    const createRunnerFor = (taskType: string, workflowRunId: string, id: string) =>
      taskDefinitions[taskType]!.createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: buildTaskInstance(workflowRunId, taskType, id),
          fakeRequest: {} as KibanaRequest,
          setCustomTaskRunEventFields: jest.fn(),
        })
      );

    beforeEach(() => {
      setupPlugin();
    });

    it('rethrows a finalized resume identity failure as an unrecoverable user error', async () => {
      const workflowRunId = 'exec-resume-identity';
      const identityError = toWorkflowIdentityTaskError(Boom.forbidden('binding rebound'));
      mockResumeWorkflow.mockRejectedValue(identityError);
      mockGetWorkflowExecutionById.mockResolvedValue({
        id: workflowRunId,
        workflowId: 'wf-resume-identity',
        spaceId: 'default',
        status: 'failed',
      });
      const runner = createRunnerFor(
        WORKFLOW_RESUME_TASK_TYPE,
        workflowRunId,
        getWorkflowImmediateResumeTaskId(workflowRunId)
      );

      const thrown = await runner.run().then(
        () => undefined,
        (error: Error) => error
      );

      expect(thrown).toBe(identityError);
      expect(isUnrecoverableError(thrown as Error)).toBe(true);
      expect(getErrorSource(thrown as Error)).toBe(TaskErrorSource.USER);
    });

    it('keeps a non-identity resume failure recoverable', async () => {
      const workflowRunId = 'exec-resume-recoverable';
      mockResumeWorkflow.mockRejectedValue(new Error('es unavailable'));
      mockGetWorkflowExecutionById.mockResolvedValue({
        id: workflowRunId,
        workflowId: 'wf-resume-recoverable',
        spaceId: 'default',
        status: 'failed',
      });
      const runner = createRunnerFor(
        WORKFLOW_RESUME_TASK_TYPE,
        workflowRunId,
        getWorkflowImmediateResumeTaskId(workflowRunId)
      );

      const thrown = await runner.run().then(
        () => undefined,
        (error: Error) => error
      );

      expect(thrown).toBeInstanceOf(Error);
      expect(isUnrecoverableError(thrown as Error)).toBe(false);
    });

    it('rethrows a finalized run identity failure as an unrecoverable user error', async () => {
      const workflowRunId = 'exec-run-identity';
      const identityError = toWorkflowIdentityTaskError(Boom.forbidden('binding rebound'));
      mockRunWorkflow.mockRejectedValue(identityError);
      mockGetWorkflowExecutionById.mockResolvedValue({
        id: workflowRunId,
        workflowId: 'wf-run-identity',
        spaceId: 'default',
        status: 'failed',
      });
      const runner = createRunnerFor(WORKFLOW_RUN_TASK_TYPE, workflowRunId, 'task-run-identity');

      const thrown = await runner.run().then(
        () => undefined,
        (error: Error) => error
      );

      expect(thrown).toBe(identityError);
      expect(isUnrecoverableError(thrown as Error)).toBe(true);
      expect(getErrorSource(thrown as Error)).toBe(TaskErrorSource.USER);
    });

    it('keeps a non-identity run failure recoverable', async () => {
      const workflowRunId = 'exec-run-recoverable';
      mockRunWorkflow.mockRejectedValue(new Error('es unavailable'));
      mockGetWorkflowExecutionById.mockResolvedValue({
        id: workflowRunId,
        workflowId: 'wf-run-recoverable',
        spaceId: 'default',
        status: 'failed',
      });
      const runner = createRunnerFor(WORKFLOW_RUN_TASK_TYPE, workflowRunId, 'task-run-recoverable');

      const thrown = await runner.run().then(
        () => undefined,
        (error: Error) => error
      );

      expect(thrown).toBeInstanceOf(Error);
      expect(isUnrecoverableError(thrown as Error)).toBe(false);
    });
  });

  it('lets run and resume tasks run as a workflow service account binding', () => {
    setupPlugin();
    expect(taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].runAs?.workloadTypes).toEqual(['workflow']);
    expect(taskDefinitions[WORKFLOW_RUN_TASK_TYPE].runAs?.workloadTypes).toEqual(['workflow']);
  });

  it('resumes a runAs task with a request minted for the binding and keeps its tasks on runAs', async () => {
    setupPlugin();
    const workflowRunId = 'exec-run-as';
    mockGetWorkflowExecutionById.mockResolvedValue({
      id: workflowRunId,
      workflowId: 'wf-run-as',
      spaceId: 'default',
      status: 'waiting',
      workflowDefinition: { settings: { run_as: 'account-a' } },
    });
    const mintedRequest = {} as KibanaRequest;
    const withScopedRequest = jest.fn(async (fn) => fn(mintedRequest));
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: getWorkflowGlobalTimeoutResumeTaskId(workflowRunId),
          params: { workflowRunId, spaceId: 'default' },
        },
        fakeRequest: undefined,
        runAs: { withScopedRequest },
      })
    );

    await runner.run();

    expect(withScopedRequest).toHaveBeenCalledTimes(1);
    expect(withScopedRequest).toHaveBeenCalledWith(expect.any(Function), {
      expectedServiceAccountId: 'account-a',
    });
    expect(mockFailExecutionMissingIdentity).not.toHaveBeenCalled();
    expect(taskManagerStart.ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({
        id: getWorkflowWakeTaskId(workflowRunId),
        runAs: {
          workloadType: 'workflow',
          workloadId: 'wf-run-as',
          spaceId: 'default',
          expectedServiceAccountId: 'account-a',
        },
      }),
      undefined
    );
  });

  describe('when the binding request cannot be minted', () => {
    const workflowRunId = 'exec-run-as-unmintable';
    const execution = {
      id: workflowRunId,
      workflowId: 'wf-run-as',
      spaceId: 'default',
      status: 'waiting',
      workflowDefinition: { settings: { run_as: 'account-a' } },
    };
    const failedExecution = { ...execution, status: 'failed' };
    const createRunner = (error: Error, state: Record<string, unknown> = {}) => {
      const setCustomTaskRunEventFields = jest.fn();
      const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: {
            ...taskManagerMock.createTask(),
            attempts: 1,
            state,
            params: { workflowRunId, spaceId: 'default' },
          },
          fakeRequest: undefined,
          runAs: { withScopedRequest: jest.fn().mockRejectedValue(error) },
          setCustomTaskRunEventFields,
        })
      );
      return { runner, setCustomTaskRunEventFields };
    };

    beforeEach(() => {
      setupPlugin();
      mockGetWorkflowExecutionById.mockResolvedValue(execution);
      mockFinalizeWorkflowStartFailure.mockResolvedValue(failedExecution);
    });

    it('fails the execution when the binding is gone', async () => {
      const { runner, setCustomTaskRunEventFields } = createRunner(
        Boom.notFound('binding removed')
      );

      await expect(runner.run()).resolves.toBeUndefined();

      expect(mockFinalizeWorkflowStartFailure).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowRunId,
          spaceId: 'default',
          error: { type: 'ServiceAccountExecutionError', message: 'binding removed' },
        })
      );
      expect(mockCompleteStartFailureCleanup).toHaveBeenCalledWith(
        failedExecution,
        expect.objectContaining({ workflowRunId, spaceId: 'default' })
      );
      expect(setCustomTaskRunEventFields).toHaveBeenLastCalledWith(
        expect.objectContaining({
          workflow_execution_id: workflowRunId,
          workflow_id: 'wf-run-as',
          outcome: 'failed',
        })
      );
      expect(mockResumeWorkflow).not.toHaveBeenCalled();
    });

    it('runs again later after a transient failure, without spending an attempt', async () => {
      const { runner, setCustomTaskRunEventFields } = createRunner(
        new Error('connect ECONNREFUSED'),
        { workflowMintRetries: 1, kept: true }
      );

      const before = Date.now();
      const result = await runner.run();
      const after = Date.now();

      expect(result).toEqual({
        runAt: expect.any(Date),
        state: { workflowMintRetries: 2, workflowMintDeferredAttempts: 0, kept: true },
      });
      const delayMs = (result?.runAt?.getTime() ?? 0) - 60_000;
      expect(delayMs).toBeGreaterThanOrEqual(before);
      expect(delayMs).toBeLessThanOrEqual(after);

      expect(mockFinalizeWorkflowStartFailure).not.toHaveBeenCalled();
      expect(mockResumeWorkflow).not.toHaveBeenCalled();
      expect(setCustomTaskRunEventFields).not.toHaveBeenCalledWith(
        expect.objectContaining({ outcome: expect.anything() })
      );
    });

    it('runs again later when the token exchange can be retried', async () => {
      const { runner } = createRunner(
        Object.assign(new Error('token exchange unavailable'), {
          name: 'ServiceAccountTokenExchangeError',
          retryable: true,
        })
      );

      await expect(runner.run()).resolves.toEqual(
        expect.objectContaining({
          state: { workflowMintRetries: 1, workflowMintDeferredAttempts: 0 },
        })
      );
      expect(mockFinalizeWorkflowStartFailure).not.toHaveBeenCalled();
    });

    it('still recovers an interrupted run after a deferred retry resets the attempts', async () => {
      mockGetWorkflowExecutionById.mockResolvedValue({ ...execution, status: 'running' });
      const claim = (
        attempts: number,
        state: Record<string, unknown>,
        withScopedRequest: jest.Mock
      ) =>
        taskDefinitions[WORKFLOW_RESUME_TASK_TYPE]
          .createTaskRunner(
            taskManagerMock.createRunContext({
              taskInstance: {
                ...taskManagerMock.createTask(),
                id: getWorkflowImmediateResumeTaskId(workflowRunId),
                attempts,
                state,
                params: { workflowRunId, spaceId: 'default' },
              },
              fakeRequest: undefined,
              runAs: { withScopedRequest },
            })
          )
          .run();

      const deferred = await claim(
        2,
        {},
        jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED'))
      );
      expect(deferred?.state).toEqual({ workflowMintRetries: 1, workflowMintDeferredAttempts: 1 });

      await claim(
        1,
        deferred?.state ?? {},
        jest.fn((fn: (request: KibanaRequest) => Promise<unknown>) => fn({} as KibanaRequest))
      );

      expect(mockResolveInterruptedWorkflowResumeTask).toHaveBeenCalledWith(
        expect.objectContaining({ workflowRunId, taskAttempts: 2 })
      );
    });

    it('fails the execution when a transient failure outlasts the retries', async () => {
      const { runner } = createRunner(new Error('connect ECONNREFUSED'), {
        workflowMintRetries: 3,
      });

      await expect(runner.run()).resolves.toBeUndefined();

      expect(mockFinalizeWorkflowStartFailure).toHaveBeenCalled();
    });
  });

  it('names the execution when Task Manager mints its binding request', async () => {
    const { coreStart } = setupPlugin();
    const workflowRunId = 'exec-run-as-audit';
    mockGetWorkflowExecutionById.mockResolvedValue({
      id: workflowRunId,
      workflowId: 'wf-run-as',
      spaceId: 'default',
      status: 'waiting',
      workflowDefinition: { settings: { run_as: 'account-a' } },
    });
    const definition = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE];
    const workload = {
      workloadType: 'workflow',
      workloadId: 'wf-run-as',
      spaceId: 'default',
      expectedServiceAccountId: 'account-a',
    };
    jest
      .mocked(coreStart.security.serviceAccounts.withScopedRequestForWorkload)
      .mockRejectedValue(Boom.forbidden('binding changed'));
    const runner = definition.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          params: { workflowRunId, spaceId: 'default' },
        },
        fakeRequest: undefined,
        runAs: {
          withScopedRequest: async (fn) => {
            if (!definition.runAs) throw new Error('The resume task does not register runAs.');
            return definition.runAs.withScopedRequest(workload, fn);
          },
        },
      })
    );

    await runner.run();

    expect(coreStart.security.serviceAccounts.withScopedRequestForWorkload).toHaveBeenCalledWith(
      { ...workload, executionId: workflowRunId },
      expect.any(Function)
    );
  });

  it('rethrows a failure of the run itself without failing the identity', async () => {
    setupPlugin();
    const workflowRunId = 'exec-run-as-run-fails';
    mockGetWorkflowExecutionById.mockResolvedValue({
      id: workflowRunId,
      workflowId: 'wf-run-as',
      spaceId: 'default',
      status: 'waiting',
      workflowDefinition: { settings: { run_as: 'account-a' } },
    });
    const withScopedRequest = jest.fn(async (fn: (request: KibanaRequest) => unknown) => {
      await fn({} as KibanaRequest);
      throw new Error('run failed');
    });
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: getWorkflowGlobalTimeoutResumeTaskId(workflowRunId),
          params: { workflowRunId, spaceId: 'default' },
        },
        fakeRequest: undefined,
        runAs: { withScopedRequest },
      })
    );

    await expect(runner.run()).rejects.toThrow('run failed');
    expect(mockFinalizeWorkflowStartFailure).not.toHaveBeenCalled();
  });

  it('fails a runAs task whose execution is not bound to a service account', async () => {
    setupPlugin();
    const workflowRunId = 'exec-run-as-unbound';
    mockGetWorkflowExecutionById.mockResolvedValue({
      id: workflowRunId,
      workflowId: 'wf-unbound',
      spaceId: 'default',
      status: 'waiting',
      workflowDefinition: {},
    });
    const withScopedRequest = jest.fn();
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          params: { workflowRunId, spaceId: 'default' },
        },
        fakeRequest: undefined,
        runAs: { withScopedRequest },
      })
    );

    await runner.run();

    expect(withScopedRequest).not.toHaveBeenCalled();
    expect(mockFailExecutionMissingIdentity).toHaveBeenCalledWith(
      expect.objectContaining({ workflowRunId })
    );
  });

  it.each(['owner', 'initiator'] as const)(
    'fails a runAs task for an unsupported stored %s user identity before minting',
    async (mode) => {
      setupPlugin();
      const workflowRunId = `exec-user-mode-${mode}`;
      mockGetWorkflowExecutionById.mockResolvedValue({
        id: workflowRunId,
        workflowId: 'wf-user-mode',
        spaceId: 'default',
        status: 'waiting',
        workflowDefinition: { settings: { run_as: mode } },
        effectiveIdentity: { type: 'user', mode, username: 'alice', realm: 'native' },
      });
      const withScopedRequest = jest.fn();
      const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: {
            ...taskManagerMock.createTask(),
            params: { workflowRunId, spaceId: 'default' },
          },
          fakeRequest: undefined,
          runAs: { withScopedRequest },
        })
      );

      await runner.run();

      expect(withScopedRequest).not.toHaveBeenCalled();
      expect(mockFailExecutionMissingIdentity).not.toHaveBeenCalled();
      expect(mockFinalizeWorkflowStartFailure).toHaveBeenCalledWith(
        expect.objectContaining({
          workflowRunId,
          spaceId: 'default',
          error: {
            type: 'UnsupportedRunAsModeError',
            message: expect.stringContaining(`run_as mode "${mode}"`),
          },
        })
      );
    }
  );

  it('fails the execution when claimed without a Task Manager identity', async () => {
    setupPlugin();
    const workflowRunId = 'exec-no-identity-resume';
    const workflowId = 'wf-no-identity-resume';
    const spaceId = 'default';
    mockGetWorkflowExecutionById.mockResolvedValue({
      id: workflowRunId,
      workflowId,
      spaceId,
      status: 'failed',
    });

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          id: getWorkflowImmediateResumeTaskId(workflowRunId),
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: { workflowRunId, spaceId },
          state: {},
          attempts: 1,
          runAt: new Date('2024-01-01T10:00:00Z'),
          scheduledAt: new Date('2024-01-01T09:55:00Z'),
          startedAt: new Date('2024-01-01T10:00:00Z'),
          retryAt: null,
          status: TaskStatus.Running,
          ownerId: 'kibana-instance-id',
        } as ConcreteTaskInstance,
        fakeRequest: undefined,
        setCustomTaskRunEventFields,
      })
    );

    await runner.run();

    expect(mockFailExecutionMissingIdentity).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowRunId,
        spaceId,
      })
    );
    expect(mockResumeWorkflow).not.toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: workflowRunId,
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'failed',
    });
  });

  it('cancel-in-progress drives a displaced taskless running execution to CANCELLED without borrowing incoming credentials', async () => {
    setupPlugin();
    const displacedId = 'exec-displaced-taskless';
    const workflowId = 'wf-concurrency';
    const spaceId = 'default';

    // In-memory execution store representing a displaced RUNNING execution whose Task Manager task is gone.
    const storedExecution: Record<string, any> = {
      id: displacedId,
      workflowId,
      spaceId,
      status: ExecutionStatus.RUNNING,
      startedAt: '2026-01-01T10:00:00.000Z',
      stepExecutionIds: ['step-1'],
      workflowDefinition: {
        name: 'Concurrency Workflow',
        settings: {
          concurrency: {
            key: 'group-a',
            strategy: 'cancel-in-progress',
            max: 1,
          },
        },
      },
      concurrencyGroupKey: 'group-a',
    };

    const storedSteps: Array<Record<string, any>> = [
      { id: 'step-1', status: ExecutionStatus.RUNNING },
    ];

    const fakeRepo = {
      getRunningExecutionsByConcurrencyGroup: jest.fn().mockResolvedValue([displacedId]),
      getWorkflowExecutionsByIds: jest
        .fn()
        .mockImplementation(
          async (ids: string[]) =>
            new Map(
              ids.filter((id) => id === displacedId).map((id) => [id, { ...storedExecution }])
            )
        ),
      bulkUpdateWorkflowExecutions: jest
        .fn()
        .mockImplementation(async (updates: Array<Record<string, any>>) => {
          for (const update of updates) {
            if (update.id === displacedId) {
              Object.assign(storedExecution, update);
            }
          }
        }),
    };

    mockGetWorkflowExecutionById.mockImplementation(async (id: string) =>
      id === displacedId ? { ...storedExecution } : null
    );
    mockUpdateWorkflowExecution.mockImplementation(async (update: Record<string, any>) => {
      if (update.id === displacedId) {
        Object.assign(storedExecution, update);
      }
    });
    mockGetStepExecutionsByWorkflowExecution.mockImplementation(async () =>
      storedSteps.map((step) => ({ ...step }))
    );
    mockStepBulkUpsert.mockImplementation(async (updates: Array<Record<string, any>>) => {
      for (const update of updates) {
        const target = storedSteps.find((step) => step.id === update.id);
        if (target) {
          Object.assign(target, update);
        }
      }
    });

    // No idle or active Task Manager tasks exist for the displaced execution.
    taskManagerStart.fetch.mockResolvedValue({ docs: [] } as any);

    const workflowTaskManager = new WorkflowTaskManager(taskManagerStart);
    const concurrencyManager = new ConcurrencyManager(workflowTaskManager, fakeRepo as any);

    // 1. Incoming execution collides under cancel-in-progress.
    const admitted = await concurrencyManager.checkConcurrency(
      { key: 'group-a', strategy: 'cancel-in-progress', max: 1 },
      'group-a',
      'exec-incoming',
      spaceId
    );
    expect(admitted).toBe(true);
    expect(storedExecution.cancelRequested).toBe(true);

    // 2. A credential-free immediate resume task is scheduled (no runAs, no cloned incoming credentials).
    expect(taskManagerStart.ensureScheduled).toHaveBeenCalledTimes(1);
    const [scheduledTask, scheduleOptions] = taskManagerStart.ensureScheduled.mock.calls[0];
    expect(scheduledTask).toMatchObject({
      id: getWorkflowImmediateResumeTaskId(displacedId),
      taskType: WORKFLOW_RESUME_TASK_TYPE,
      params: { workflowRunId: displacedId, spaceId },
    });
    expect(scheduledTask).not.toHaveProperty('runAs');
    expect(scheduleOptions).toBeUndefined();
    expect(taskManagerStart.runSoon).toHaveBeenCalledWith(
      getWorkflowImmediateResumeTaskId(displacedId)
    );

    // 3. Task Manager runs that scheduled resume task without a fakeRequest (no borrowed credentials).
    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          id: scheduledTask.id,
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: scheduledTask.params,
          state: {},
          attempts: 1,
          runAt: new Date('2026-01-01T10:00:01Z'),
          scheduledAt: new Date('2026-01-01T10:00:01Z'),
          startedAt: new Date('2026-01-01T10:00:01Z'),
          retryAt: null,
          status: TaskStatus.Running,
          ownerId: 'kibana-instance-id',
        } as ConcreteTaskInstance,
        fakeRequest: undefined,
        setCustomTaskRunEventFields,
      })
    );

    await runner.run();

    // 4. Both execution and running step reach CANCELLED (never FAILED / MissingExecutionIdentityError).
    expect(storedExecution.status).toBe(ExecutionStatus.CANCELLED);
    expect(storedExecution.finishedAt).toEqual(expect.any(String));
    expect(storedSteps[0].status).toBe(ExecutionStatus.CANCELLED);
    expect(storedSteps[0].error).toEqual({
      type: 'WorkflowCancelled',
      message: 'Cancelled due to concurrency limit (max: 1)',
    });
    expect(mockFailExecutionMissingIdentity).not.toHaveBeenCalled();
    expect(mockPublishFinishedWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({ id: displacedId }),
      expect.objectContaining({ status: ExecutionStatus.CANCELLED })
    );
    expect(mockHandlePostExecutionLoop).toHaveBeenCalledWith(
      expect.objectContaining({ workflowRunId: displacedId, spaceId })
    );
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: displacedId,
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'cancelled',
    });
  });

  it('defers credential-free cancellation while another active execution task is still running', async () => {
    setupPlugin();
    const workflowRunId = 'exec-live-owner-cancel';
    const spaceId = 'default';
    mockGetWorkflowExecutionById.mockResolvedValue({
      id: workflowRunId,
      workflowId: 'wf-live',
      spaceId,
      status: ExecutionStatus.RUNNING,
      cancelRequested: true,
    });
    taskManagerStart.fetch.mockResolvedValue({
      docs: [{ id: `workflow:${workflowRunId}:manual` }],
    } as any);

    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          id: getWorkflowImmediateResumeTaskId(workflowRunId),
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: { workflowRunId, spaceId },
          state: {},
          attempts: 1,
          runAt: new Date('2026-01-01T10:00:00Z'),
          scheduledAt: new Date('2026-01-01T10:00:00Z'),
          startedAt: new Date('2026-01-01T10:00:00Z'),
          retryAt: null,
          status: TaskStatus.Running,
          ownerId: 'kibana-instance-id',
        } as ConcreteTaskInstance,
        fakeRequest: undefined,
      })
    );

    const result = await runner.run();

    expect(result).toEqual({ runAt: expect.any(Date), state: {} });
    expect(mockUpdateWorkflowExecution).not.toHaveBeenCalled();
    expect(mockFailExecutionMissingIdentity).not.toHaveBeenCalled();
  });

  it('keeps credential-free wake task isolated from direct cancellation finalization', async () => {
    setupPlugin();
    const workflowRunId = 'exec-wake-cancel';
    const spaceId = 'default';
    mockGetWorkflowExecutionById.mockResolvedValue({
      id: workflowRunId,
      workflowId: 'wf-wake',
      spaceId,
      status: ExecutionStatus.RUNNING,
      cancelRequested: true,
    });

    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          id: getWorkflowWakeTaskId(workflowRunId),
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: { workflowRunId, spaceId },
          state: {},
          attempts: 1,
          runAt: new Date('2026-01-01T10:00:00Z'),
          scheduledAt: new Date('2026-01-01T10:00:00Z'),
          startedAt: new Date('2026-01-01T10:00:00Z'),
          retryAt: null,
          status: TaskStatus.Running,
          ownerId: 'kibana-instance-id',
        } as ConcreteTaskInstance,
        fakeRequest: undefined,
      })
    );

    const result = await runner.run();

    expect(result).toEqual({ runAt: expect.any(Date), state: {} });
    expect(mockUpdateWorkflowExecution).not.toHaveBeenCalled();
    expect(taskManagerStart.ensureScheduled).toHaveBeenCalledWith(
      expect.objectContaining({
        id: getWorkflowImmediateResumeTaskId(workflowRunId),
        taskType: WORKFLOW_RESUME_TASK_TYPE,
      }),
      undefined
    );
    expect(taskManagerStart.runSoon).toHaveBeenCalledWith(
      getWorkflowImmediateResumeTaskId(workflowRunId)
    );
  });

  it('runs cleanup and stamps terminal outcome when credential-free cancel retries on an already-cancelled run', async () => {
    setupPlugin();
    const workflowRunId = 'exec-already-cancelled';
    const workflowId = 'wf-already-cancelled';
    const spaceId = 'default';
    mockGetWorkflowExecutionById.mockResolvedValue({
      id: workflowRunId,
      workflowId,
      spaceId,
      status: ExecutionStatus.CANCELLED,
      cancelRequested: true,
    });

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          id: getWorkflowImmediateResumeTaskId(workflowRunId),
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: { workflowRunId, spaceId },
          state: {},
          attempts: 2,
          runAt: new Date('2026-01-01T10:00:00Z'),
          scheduledAt: new Date('2026-01-01T10:00:00Z'),
          startedAt: new Date('2026-01-01T10:00:00Z'),
          retryAt: null,
          status: TaskStatus.Running,
          ownerId: 'kibana-instance-id',
        } as ConcreteTaskInstance,
        fakeRequest: undefined,
        setCustomTaskRunEventFields,
      })
    );

    await runner.run();

    expect(mockUpdateWorkflowExecution).not.toHaveBeenCalled();
    expect(mockHandlePostExecutionLoop).toHaveBeenCalledWith(
      expect.objectContaining({ workflowRunId, spaceId })
    );
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: workflowRunId,
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'cancelled',
    });
  });

  it('resolves exhausted retries and runs post-execution cleanup when credential-free cancel fails on the last attempt', async () => {
    setupPlugin();
    const workflowRunId = 'exec-exhausted-cancel';
    const workflowId = 'wf-exhausted-cancel';
    const spaceId = 'default';
    mockGetWorkflowExecutionById.mockResolvedValue({
      id: workflowRunId,
      workflowId,
      spaceId,
      status: ExecutionStatus.RUNNING,
      cancelRequested: true,
    });
    taskManagerStart.fetch.mockResolvedValue({ docs: [] } as any);
    const transientError = new Error('ES write timeout');
    mockUpdateWorkflowExecution.mockRejectedValue(transientError);

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          id: getWorkflowImmediateResumeTaskId(workflowRunId),
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: { workflowRunId, spaceId },
          state: {},
          attempts: 3,
          runAt: new Date('2026-01-01T10:00:00Z'),
          scheduledAt: new Date('2026-01-01T10:00:00Z'),
          startedAt: new Date('2026-01-01T10:00:00Z'),
          retryAt: null,
          status: TaskStatus.Running,
          ownerId: 'kibana-instance-id',
        } as ConcreteTaskInstance,
        fakeRequest: undefined,
        setCustomTaskRunEventFields,
      })
    );

    await expect(runner.run()).rejects.toThrow('ES write timeout');

    expect(mockResolveExhaustedWorkflowRunTask).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowRunId,
        spaceId,
        taskAttempts: 3,
        maxAttempts: 3,
        error: transientError,
      })
    );
    expect(mockHandlePostExecutionLoop).toHaveBeenCalledWith(
      expect.objectContaining({ workflowRunId, spaceId })
    );
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: workflowRunId,
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'interrupted',
    });
  });
});
