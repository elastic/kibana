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
import { ExecutionStatus } from '@kbn/workflows';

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
jest.mock('./repositories/workflow_execution_repository', () => ({
  WorkflowExecutionRepository: jest.fn().mockImplementation(() => ({
    getWorkflowExecutionById: mockGetWorkflowExecutionById,
  })),
}));

import { toWorkflowIdentityTaskError } from './lib/workflow_identity_task_error';
import { WorkflowsExecutionEnginePlugin } from './plugin';
import { WORKFLOW_RESUME_TASK_TYPE, WORKFLOW_RUN_TASK_TYPE } from './workflow_task_manager/types';
import {
  getWorkflowGlobalTimeoutResumeTaskId,
  getWorkflowImmediateResumeTaskId,
  getWorkflowWakeTaskId,
  WORKFLOW_PARKED_RUNNER_DELAY_MS,
} from './workflow_task_manager/workflow_task_manager';
import { WorkflowTaskManagerAbortError } from './workflow_task_shutdown';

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

  it.each([false, true])(
    'keeps stale answers at standard wake priority (fast resume %s)',
    async (fast) => {
      setupPlugin();
      const resumedAt = new Date().toISOString();
      mockGetWorkflowExecutionById.mockResolvedValue({
        status: 'waiting_for_input',
        currentNodeId: 'second',
        context: {
          pendingInteractiveResume: true,
          resumeInput: { approved: true },
          resumeInputStepExecutionId: 'first',
          resumeInputStepResumedAt: resumedAt,
          resumedAt,
          fastResumeUntil: fast ? Date.now() + 60_000 : null,
        },
      });
      const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: {
            ...taskManagerMock.createTask(),
            id: getWorkflowWakeTaskId('stale'),
            params: { workflowRunId: 'stale', spaceId: 'default' },
            priority: TaskPriority.UserInteractive,
          },
          fakeRequest: {} as KibanaRequest,
        })
      );
      expect(await runner.run()).toMatchObject({ priority: TaskPriority.Standard });
      expect(taskManagerStart.runSoon).toHaveBeenLastCalledWith(
        getWorkflowImmediateResumeTaskId('stale')
      );
    }
  );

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

  it('defers transient Owner checks with the runner state and stops after three retries', async () => {
    setupPlugin();
    const workflowRunId = 'exec-owner-resume';
    const setCustomTaskRunEventFields = jest.fn();
    const run = (workflowIdentityRetries: number, workflowIdentityRetryAt?: number) =>
      taskDefinitions[WORKFLOW_RESUME_TASK_TYPE]
        .createTaskRunner(
          taskManagerMock.createRunContext({
            taskInstance: {
              ...taskManagerMock.createTask(),
              id: getWorkflowImmediateResumeTaskId(workflowRunId),
              params: { workflowRunId, spaceId: 'default' },
              state: { kept: true, workflowIdentityRetries, workflowIdentityRetryAt },
              attempts: 1,
            },
            fakeRequest: {} as KibanaRequest,
            setCustomTaskRunEventFields,
          })
        )
        .run();
    mockResumeWorkflow.mockResolvedValueOnce({ retryIdentityVerification: true });
    const now = Date.now();
    const result = await run(2);
    expect(result?.runAt?.getTime()).toBeGreaterThanOrEqual(now + 60_000);
    expect(result?.runAt?.getTime()).toBeLessThanOrEqual(Date.now() + 120_000);
    const deadline = result?.runAt?.getTime();
    expect(result?.state).toEqual({
      kept: true,
      workflowIdentityRetries: 3,
      workflowIdentityRetryAt: deadline,
    });
    mockGetWorkflowExecutionById.mockResolvedValueOnce({
      status: ExecutionStatus.WAITING_FOR_INPUT,
    });
    expect(await run(3, deadline)).toEqual(result);
    expect(mockResumeWorkflow).toHaveBeenCalledTimes(1);
    expect(mockResumeWorkflow).toHaveBeenLastCalledWith(
      expect.objectContaining({ canDeferIdentityVerification: true })
    );
    expect(setCustomTaskRunEventFields).not.toHaveBeenCalled();
    await run(3);
    expect(mockResumeWorkflow).toHaveBeenLastCalledWith(
      expect.objectContaining({ canDeferIdentityVerification: false })
    );
    expect(mockResolveExhaustedWorkflowRunTask).not.toHaveBeenCalled();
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
            message:
              mode === 'initiator'
                ? 'Run as initiator requires an authenticated user running a manual workflow or test. Choose Owner or a service account for background runs.'
                : `Run as ${mode} isn't supported on this path yet.`,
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

  it('runs start-failure cleanup and stamps cancelled outcome when missing-identity recovery finalizes a cancellation', async () => {
    setupPlugin();
    const workflowRunId = 'exec-missing-id-cancelled';
    const workflowId = 'wf-missing-id-cancelled';
    const spaceId = 'default';
    const cancelledExecution = {
      id: workflowRunId,
      workflowId,
      spaceId,
      status: 'cancelled',
      context: { serviceAccountFailureCleanupPending: true },
    };
    mockFailExecutionMissingIdentity.mockResolvedValueOnce(cancelledExecution);
    const setCustomTaskRunEventFields = jest.fn();

    const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          id: `workflow-resume-${workflowRunId}`,
          taskType: WORKFLOW_RESUME_TASK_TYPE,
          params: { workflowRunId, spaceId },
          state: {},
          attempts: 1,
          scope: ['kibana'],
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

    expect(mockCompleteStartFailureCleanup).toHaveBeenCalledWith(
      cancelledExecution,
      expect.objectContaining({ workflowRunId, spaceId })
    );
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: workflowRunId,
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'cancelled',
    });
  });

  it('enables bestEffortStepCleanup only on the final attempt for missing-identity tasks', async () => {
    setupPlugin();
    const workflowRunId = 'exec-missing-id-attempts';
    const spaceId = 'default';

    for (const taskType of [WORKFLOW_RUN_TASK_TYPE, WORKFLOW_RESUME_TASK_TYPE]) {
      const maxAttempts = taskDefinitions[taskType].maxAttempts ?? 3;
      mockFailExecutionMissingIdentity.mockClear();

      for (const attempts of [1, maxAttempts]) {
        const runner = taskDefinitions[taskType].createTaskRunner(
          taskManagerMock.createRunContext({
            taskInstance: {
              id: `${taskType}-${workflowRunId}-${attempts}`,
              taskType,
              params: { workflowRunId, spaceId },
              state: {},
              attempts,
              scope: ['kibana'],
              runAt: new Date('2024-01-01T10:00:00Z'),
              scheduledAt: new Date('2024-01-01T09:55:00Z'),
              startedAt: new Date('2024-01-01T10:00:00Z'),
              retryAt: null,
              status: TaskStatus.Running,
              ownerId: 'kibana-instance-id',
            } as ConcreteTaskInstance,
            fakeRequest: undefined,
            setCustomTaskRunEventFields: jest.fn(),
          })
        );
        await runner.run();
      }

      expect(mockFailExecutionMissingIdentity).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          workflowRunId,
          spaceId,
          bestEffortStepCleanup: false,
        })
      );
      expect(mockFailExecutionMissingIdentity).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          workflowRunId,
          spaceId,
          bestEffortStepCleanup: true,
        })
      );
    }
  });

  it('throws an abort error so Task Manager retries pending cleanup when cancel() fires during missing-identity recovery', async () => {
    setupPlugin();
    const workflowRunId = 'exec-missing-id-cancelled';
    const spaceId = 'default';
    const setCustomTaskRunEventFields = jest.fn();

    let resolveFail!: (value: unknown) => void;
    let capturedSignal: AbortSignal | undefined;
    mockFailExecutionMissingIdentity.mockImplementationOnce((params: { signal?: AbortSignal }) => {
      capturedSignal = params.signal;
      return new Promise((resolve) => {
        resolveFail = resolve;
      });
    });

    const runner = taskDefinitions[WORKFLOW_RUN_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          id: `workflow-run-${workflowRunId}`,
          taskType: WORKFLOW_RUN_TASK_TYPE,
          params: { workflowRunId, spaceId },
          state: {},
          attempts: 1,
          scope: ['kibana'],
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

    const runPromise = runner.run();
    await runner.cancel?.();
    expect(capturedSignal?.aborted).toBe(true);
    resolveFail({
      id: workflowRunId,
      workflowId: 'wf-1',
      spaceId,
      status: 'failed',
      context: { serviceAccountFailureCleanupPending: true },
    });
    await expect(runPromise).rejects.toThrow(WorkflowTaskManagerAbortError);

    expect(mockCompleteStartFailureCleanup).not.toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).toHaveBeenLastCalledWith({
      workflow_execution_id: workflowRunId,
      space_id: spaceId,
      outcome: 'cancelled',
    });
  });

  it('throws an abort error and stamps cancelled when shutdown aborts signal during missing-identity cleanup', async () => {
    setupPlugin();
    const workflowRunId = 'exec-missing-id-shutdown';
    const spaceId = 'default';
    const setCustomTaskRunEventFields = jest.fn();
    const abortController = new AbortController();

    const failedExecution = {
      id: workflowRunId,
      workflowId: 'wf-1',
      spaceId,
      status: 'failed',
      context: { serviceAccountFailureCleanupPending: true },
    };
    mockFailExecutionMissingIdentity.mockResolvedValueOnce(failedExecution);
    mockCompleteStartFailureCleanup.mockImplementationOnce(
      async (_execution: unknown, params: { signal?: AbortSignal }) => {
        abortController.abort();
        expect(params.signal?.aborted).toBe(true);
        throw new WorkflowTaskManagerAbortError();
      }
    );

    const runner = taskDefinitions[WORKFLOW_RUN_TASK_TYPE].createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          id: `workflow-run-${workflowRunId}`,
          taskType: WORKFLOW_RUN_TASK_TYPE,
          params: { workflowRunId, spaceId },
          state: {},
          attempts: 1,
          scope: ['kibana'],
          runAt: new Date('2024-01-01T10:00:00Z'),
          scheduledAt: new Date('2024-01-01T09:55:00Z'),
          startedAt: new Date('2024-01-01T10:00:00Z'),
          retryAt: null,
          status: TaskStatus.Running,
          ownerId: 'kibana-instance-id',
        } as ConcreteTaskInstance,
        fakeRequest: undefined,
        signal: abortController.signal,
        setCustomTaskRunEventFields,
      })
    );

    await expect(runner.run()).rejects.toThrow(WorkflowTaskManagerAbortError);
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: workflowRunId,
      space_id: spaceId,
      outcome: 'cancelled',
    });
  });

  it('fails runAs tasks with unsupported user mode via getUnsupportedRunAsError', async () => {
    setupPlugin();
    const workflowRunId = 'exec-run-as-unsupported';
    const workflowId = 'wf-run-as-unsupported';
    const spaceId = 'default';
    const setCustomTaskRunEventFields = jest.fn();

    for (const storedExecution of [
      {
        id: workflowRunId,
        workflowId,
        spaceId,
        status: 'pending',
        effectiveIdentity: { type: 'user', mode: 'owner', profileUid: 'u_owner' },
      },
      {
        id: workflowRunId,
        workflowId,
        spaceId,
        status: 'pending',
        workflowDefinition: { settings: { run_as: 'owner' } },
      },
    ]) {
      mockGetWorkflowExecutionById.mockResolvedValueOnce(storedExecution);
      mockFinalizeWorkflowStartFailure.mockResolvedValueOnce({
        ...storedExecution,
        status: 'failed',
        context: { serviceAccountFailureCleanupPending: true },
      });

      const runner = taskDefinitions[WORKFLOW_RUN_TASK_TYPE].createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: {
            id: `workflow-run-${workflowRunId}`,
            taskType: WORKFLOW_RUN_TASK_TYPE,
            params: { workflowRunId, spaceId },
            state: {},
            attempts: 1,
            scope: ['kibana'],
            runAt: new Date('2024-01-01T10:00:00Z'),
            scheduledAt: new Date('2024-01-01T09:55:00Z'),
            startedAt: new Date('2024-01-01T10:00:00Z'),
            retryAt: null,
            status: TaskStatus.Running,
            ownerId: 'kibana-instance-id',
          } as ConcreteTaskInstance,
          fakeRequest: undefined,
          runAs: { withScopedRequest: jest.fn() } as never,
          setCustomTaskRunEventFields,
        })
      );

      await runner.run();

      expect(mockFinalizeWorkflowStartFailure).toHaveBeenLastCalledWith(
        expect.objectContaining({
          workflowRunId,
          spaceId,
          error: {
            type: 'UnsupportedRunAsModeError',
            message: "Run as owner isn't supported on this path yet.",
          },
        })
      );
      expect(mockFailExecutionMissingIdentity).not.toHaveBeenCalled();
    }
  });
});
