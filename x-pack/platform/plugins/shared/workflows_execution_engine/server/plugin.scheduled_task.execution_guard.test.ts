/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { coreMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { TaskStatus } from '@kbn/task-manager-plugin/server';
import type { ConcreteTaskInstance, TaskRegisterDefinition } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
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
  __esModule: true,
  default: {
    currentTransaction: null,
    startSpan: jest.fn().mockReturnValue({ end: jest.fn() }),
  },
}));

const mockGetWorkflow = jest.fn();
const mockIsWorkflowEnabledRealtime = jest.fn().mockResolvedValue(true);
jest.mock('@kbn/workflows', () => {
  const actual = jest.requireActual('@kbn/workflows');
  return {
    ...actual,
    WorkflowRepository: jest.fn().mockImplementation(() => ({
      getWorkflow: mockGetWorkflow,
      isWorkflowEnabledRealtime: mockIsWorkflowEnabledRealtime,
    })),
  };
});

jest.mock('./lib/get_user', () => ({
  getAuthenticatedUser: jest.fn().mockResolvedValue({
    executedBy: 'test-user',
    user: { name: 'Test User', username: 'test-user' },
  }),
}));

const mockRunWorkflow = jest.fn();
const mockCheckAndSkipIfExistingScheduledExecution = jest.fn();
jest.mock('./execution_functions', () => {
  const actual = jest.requireActual('./execution_functions');
  return {
    ...actual,
    runWorkflow: (...args: unknown[]) => mockRunWorkflow(...args),
    checkAndSkipIfExistingScheduledExecution: (...args: unknown[]) =>
      mockCheckAndSkipIfExistingScheduledExecution(...args),
  };
});

jest.mock('./concurrency/maybe_schedule_dormant_queued_run', () => ({
  handleConcurrencyBlockedExecution: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('./concurrency/concurrency_queue_drainer', () => ({
  maybeDrainConcurrencyQueueBeforeEnqueue: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('./topics/publish_finished_workflow_execution', () => ({
  publishFinishedWorkflowExecution: jest.fn().mockResolvedValue(undefined),
}));

const mockCheckConcurrency = jest.fn().mockResolvedValue(true);
const mockEvaluateConcurrencyKey = jest.fn().mockReturnValue('group-1');
jest.mock('./concurrency/concurrency_manager', () => ({
  ConcurrencyManager: jest.fn().mockImplementation(() => ({
    checkConcurrency: (...args: unknown[]) => mockCheckConcurrency(...args),
    evaluateConcurrencyKey: (...args: unknown[]) => mockEvaluateConcurrencyKey(...args),
  })),
}));
const mockWithConcurrencyGroupLock = jest.fn(
  (_lock: unknown, _spaceId: string, _key: string | null | undefined, fn: () => Promise<unknown>) =>
    fn()
);
jest.mock('./concurrency/concurrency_group_lock', () => ({
  setConcurrencyGroupLock: jest.fn(),
  getConcurrencyGroupLock: jest.fn(),
  withConcurrencyGroupLock: (
    lock: unknown,
    spaceId: string,
    key: string | null | undefined,
    fn: () => Promise<unknown>
  ) => mockWithConcurrencyGroupLock(lock, spaceId, key, fn),
}));

const mockDiscardUnstartedExecution = jest.fn().mockResolvedValue(undefined);
const mockCreateWorkflowExecution = jest.fn().mockResolvedValue(undefined);
const mockGetWorkflowExecutionById = jest.fn().mockResolvedValue(null);
jest.mock('./repositories/workflow_execution_repository', () => ({
  WorkflowExecutionRepository: jest.fn().mockImplementation(() => ({
    createWorkflowExecution: mockCreateWorkflowExecution,
    discardUnstartedExecution: mockDiscardUnstartedExecution,
    getWorkflowExecutionById: mockGetWorkflowExecutionById,
  })),
}));

import type { GuardResult } from './execution_guards/types';
import { WorkflowsExecutionEnginePlugin } from './plugin';
import { publishFinishedWorkflowExecution } from './topics/publish_finished_workflow_execution';
import { WORKFLOW_SCHEDULED_TASK_TYPE } from './workflow_task_manager/types';

const REASON = 'Usage limit reached';

describe('execution guard: scheduled task run', () => {
  const workflowId = 'scheduled-workflow';
  const spaceId = 'default';
  let taskDefinitions: Record<string, TaskRegisterDefinition>;
  let initializerContext: ReturnType<typeof coreMock.createPluginInitializerContext>;
  let onRunStart: jest.Mock<Promise<GuardResult>, [unknown]>;

  const createTaskInstance = (): ConcreteTaskInstance =>
    ({
      id: `workflow:${workflowId}:scheduled`,
      taskType: WORKFLOW_SCHEDULED_TASK_TYPE,
      params: { workflowId, spaceId, triggerType: 'scheduled' },
      state: { lastRunAt: null, lastRunStatus: null, lastRunError: null },
      attempts: 1,
      runAt: new Date('2024-01-01T10:00:00Z'),
      scheduledAt: new Date('2024-01-01T09:55:00Z'),
      startedAt: new Date('2024-01-01T10:00:00Z'),
      retryAt: null,
      status: TaskStatus.Running,
      ownerId: 'kibana-instance-id',
      schedule: { interval: '1h' },
    }) as ConcreteTaskInstance;

  const setupPlugin = () => {
    taskDefinitions = {};
    initializerContext = coreMock.createPluginInitializerContext({
      logging: { console: false },
      eventDriven: { enabled: true, logEvents: true, maxChainDepth: 10 },
      storage: { source: 'plain_index', dataRetention: '90d' },
    });
    const plugin = new WorkflowsExecutionEnginePlugin(initializerContext);
    const coreSetup = coreMock.createSetup();
    const coreStart = coreMock.createStart();
    coreSetup.getStartServices.mockResolvedValue([
      coreStart,
      {
        taskManager: taskManagerMock.createStart(),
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
    const setupContract = plugin.setup(coreSetup as never, {
      taskManager: taskManagerSetup,
      cloud: {} as never,
      workflowsExtensions: { registerConnectorAdapter: jest.fn() } as never,
    });
    setupContract.registerExecutionGuard({ id: 'test-guard', onRunStart });
    plugin.start(coreStart, {
      taskManager: taskManagerMock.createStart(),
      actions: {} as never,
      cloud: {} as never,
      workflowsExtensions: {} as never,
      licensing: licensingMock.createStart(),
    });
  };

  const runTask = async () => {
    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );
    await runner.run();
    return setCustomTaskRunEventFields;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    onRunStart = jest.fn().mockResolvedValue({ allow: true });
    mockCheckAndSkipIfExistingScheduledExecution.mockResolvedValue({ skipped: false });
    mockCheckConcurrency.mockResolvedValue(true);
    mockEvaluateConcurrencyKey.mockReturnValue('group-1');
    mockCreateWorkflowExecution.mockResolvedValue(undefined);
    mockGetWorkflowExecutionById.mockResolvedValue(null);
    mockRunWorkflow.mockResolvedValue(undefined);
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      yaml: 'name: test',
      definition: { name: 'test', enabled: true, triggers: [{ type: 'scheduled' }], steps: [] },
    });
  });

  it('R2.AC1: calls the guard once before the execution is persisted and run', async () => {
    setupPlugin();

    await runTask();

    expect(onRunStart).toHaveBeenCalledTimes(1);
    expect(onRunStart).toHaveBeenCalledWith({ workflowId, spaceId, triggeredBy: 'scheduled' });
    expect(onRunStart.mock.invocationCallOrder[0]).toBeLessThan(
      mockCreateWorkflowExecution.mock.invocationCallOrder[0]
    );
    expect(mockRunWorkflow).toHaveBeenCalledTimes(1);
  });

  it('persists a refused run as SKIPPED outside the concurrency lock and does not run it', async () => {
    setupPlugin();
    onRunStart.mockResolvedValue({ allow: false, reason: REASON });

    const setCustomTaskRunEventFields = await runTask();

    expect(mockCreateWorkflowExecution).toHaveBeenCalledTimes(1);
    const [execution] = mockCreateWorkflowExecution.mock.calls[0];
    expect(execution).toMatchObject({
      workflowId,
      status: ExecutionStatus.SKIPPED,
      cancelRequested: true,
      cancellationReason: REASON,
      cancelledBy: 'system',
      triggeredBy: 'scheduled',
    });
    expect(publishFinishedWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({ id: execution.id, status: ExecutionStatus.SKIPPED })
    );
    expect(mockWithConcurrencyGroupLock).not.toHaveBeenCalled();
    expect(mockCheckConcurrency).not.toHaveBeenCalled();
    expect(mockRunWorkflow).not.toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: execution.id,
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'skipped',
    });
  });

  it('runs normally and logs one error when the guard rejects', async () => {
    setupPlugin();
    onRunStart.mockRejectedValue(new Error('spend read failed'));
    const errorSpy = jest.spyOn(initializerContext.logger.get(), 'error');

    await runTask();

    expect(mockRunWorkflow).toHaveBeenCalledTimes(1);
    const guardErrors = errorSpy.mock.calls.filter(([message]) =>
      String(message).includes('Execution guard')
    );
    expect(guardErrors).toHaveLength(1);
    expect(guardErrors[0][0]).toContain('"test-guard"');
  });
});
