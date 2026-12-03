/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { coreMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { ExecutionStatus } from '@kbn/workflows';
import type { WorkflowExecutionEngineModel } from '@kbn/workflows';
import { WorkflowExecutionNotAdmittedError } from '@kbn/workflows/common/errors';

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
const mockCreateWorkflowExecution = jest.fn();
const mockGetWorkflowExecutionById = jest.fn().mockResolvedValue(null);
jest.mock('./repositories/workflow_execution_repository', () => ({
  WorkflowExecutionRepository: jest.fn().mockImplementation(() => ({
    bulkCreateWorkflowExecutions: mockBulkCreateWorkflowExecutions,
    createWorkflowExecution: mockCreateWorkflowExecution,
    getWorkflowExecutionById: mockGetWorkflowExecutionById,
    discardUnstartedExecution: jest.fn().mockResolvedValue(undefined),
  })),
}));

const mockGetWorkflowExecutionStates = jest.fn();
const mockGetWorkflow = jest.fn();
jest.mock('@kbn/workflows', () => {
  const actual = jest.requireActual('@kbn/workflows');
  return {
    ...actual,
    WorkflowRepository: jest.fn().mockImplementation(() => ({
      getWorkflow: mockGetWorkflow,
      getWorkflowExecutionStates: mockGetWorkflowExecutionStates,
      isWorkflowEnabled: jest.fn().mockResolvedValue(true),
      isWorkflowEnabledRealtime: jest.fn().mockResolvedValue(true),
    })),
  };
});

const mockCheckConcurrency = jest.fn().mockResolvedValue(true);
jest.mock('./concurrency/concurrency_manager', () => ({
  ConcurrencyManager: jest.fn().mockImplementation(() => ({
    checkConcurrency: (...args: unknown[]) => mockCheckConcurrency(...args),
    evaluateConcurrencyKey: jest.fn().mockReturnValue(null),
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

jest.mock('./topics/publish_finished_workflow_execution', () => ({
  publishFinishedWorkflowExecution: jest.fn().mockResolvedValue(undefined),
}));

import type { ExecutionGuard, GuardResult } from './execution_guards/types';
import { getAuthenticatedUser } from './lib/get_user';
import { WorkflowsExecutionEnginePlugin } from './plugin';
import { publishFinishedWorkflowExecution } from './topics/publish_finished_workflow_execution';

const REASON = 'Usage limit reached';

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

const allow: GuardResult = { allow: true };
const refuse: GuardResult = { allow: false, reason: REASON };

describe('execution guard: run start', () => {
  let initializerContext: ReturnType<typeof coreMock.createPluginInitializerContext>;
  let coreStart: ReturnType<typeof coreMock.createStart>;
  let pluginStart: Awaited<ReturnType<WorkflowsExecutionEnginePlugin['start']>>;
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  let onRunStart: jest.Mock<Promise<GuardResult>, [unknown]>;
  const request = {} as KibanaRequest;

  const setupPlugin = (registerGuard: boolean) => {
    initializerContext = coreMock.createPluginInitializerContext({
      logging: { console: false },
      eventDriven: { enabled: true, logEvents: false, maxChainDepth: 10 },
      storage: { source: 'plain_index', dataRetention: '90d' },
    });
    const plugin = new WorkflowsExecutionEnginePlugin(initializerContext);
    const setupContract = plugin.setup(coreMock.createSetup() as never, {
      taskManager: taskManagerMock.createSetup(),
      cloud: {} as never,
      workflowsExtensions: { registerConnectorAdapter: jest.fn() } as never,
    });
    if (registerGuard) {
      const guard: ExecutionGuard = { id: 'test-guard', onRunStart };
      setupContract.registerExecutionGuard(guard);
    }
    coreStart = coreMock.createStart();
    taskManager = taskManagerMock.createStart();
    taskManager.schedule.mockImplementation(async (task) => task as never);
    taskManager.bulkSchedule.mockImplementation(async (tasks) => tasks as never);
    pluginStart = plugin.start(coreStart, {
      taskManager,
      actions: {} as never,
      cloud: {} as never,
      workflowsExtensions: {} as never,
      licensing: licensingMock.createStart(),
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    onRunStart = jest.fn().mockResolvedValue(allow);
    mockCheckConcurrency.mockResolvedValue(true);
    mockGetWorkflow.mockResolvedValue(undefined);
    mockGetWorkflowExecutionStates.mockResolvedValue(new Map());
    mockCreateWorkflowExecution.mockResolvedValue(undefined);
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }) => ({ id }))
    );
    mockWithConcurrencyGroupLock.mockImplementation((_lock, _spaceId, _key, fn) => fn());
    setupPlugin(true);
  });

  const expectGuardCalledBeforePersisting = () => {
    expect(onRunStart).toHaveBeenCalledTimes(1);
    const [guardOrder] = onRunStart.mock.invocationCallOrder;
    const [createOrder] = mockCreateWorkflowExecution.mock.invocationCallOrder;
    expect(guardOrder).toBeLessThan(createOrder);
  };

  describe('R2.AC1: the guard is called once per run, before the execution is persisted', () => {
    it('startWorkflow, manual', async () => {
      await pluginStart.executeWorkflow(createWorkflow('wf'), { spaceId: 'default' }, request);

      expectGuardCalledBeforePersisting();
      expect(onRunStart).toHaveBeenCalledWith({
        workflowId: 'wf',
        spaceId: 'default',
        triggeredBy: 'manual',
      });
      expect(taskManager.schedule).toHaveBeenCalledTimes(1);
    });

    it('startWorkflow, API', async () => {
      await pluginStart.executeWorkflow(
        createWorkflow('wf'),
        { spaceId: 'default', triggeredBy: 'api' },
        request
      );

      expectGuardCalledBeforePersisting();
      expect(onRunStart).toHaveBeenCalledWith(expect.objectContaining({ triggeredBy: 'api' }));
    });

    it('startWorkflow, a workflow.execute child', async () => {
      await pluginStart.executeWorkflow(
        createWorkflow('child'),
        { spaceId: 'default', triggeredBy: 'workflow-step' },
        request
      );

      expectGuardCalledBeforePersisting();
      expect(onRunStart).toHaveBeenCalledWith(
        expect.objectContaining({ workflowId: 'child', triggeredBy: 'workflow-step' })
      );
    });

    it('executeWorkflowAsServiceAccount', async () => {
      const workflow = createWorkflow('bound', {
        definition: {
          name: 'bound',
          enabled: true,
          version: '1',
          triggers: [{ type: 'manual' }],
          steps: [],
          settings: { run_as: 'account' },
        } as WorkflowExecutionEngineModel['definition'],
      });
      jest.spyOn(coreStart.security.serviceAccounts, 'isEnabled').mockReturnValue(true);
      jest.spyOn(coreStart.security.serviceAccounts, 'getWorkloadBinding').mockResolvedValue({
        serviceAccountId: 'account',
      } as never);
      jest
        .spyOn(coreStart.security.serviceAccounts, 'withScopedRequestForWorkload')
        .mockImplementation(async (_options, callback) => callback(request));
      mockGetWorkflow.mockResolvedValue(workflow);

      await pluginStart.executeWorkflowAsServiceAccount(workflow, { spaceId: 'default' });

      expectGuardCalledBeforePersisting();
      expect(onRunStart).toHaveBeenCalledWith(expect.objectContaining({ workflowId: 'bound' }));
    });

    it('scheduleWorkflow', async () => {
      await pluginStart.scheduleWorkflow(createWorkflow('wf'), { spaceId: 'default' }, request);

      expectGuardCalledBeforePersisting();
      expect(onRunStart).toHaveBeenCalledWith({
        workflowId: 'wf',
        spaceId: 'default',
        triggeredBy: 'alert',
      });
      expect(taskManager.schedule).toHaveBeenCalledTimes(1);
    });

    it('bulkScheduleWorkflow, once per item before the bulk write', async () => {
      mockGetWorkflowExecutionStates.mockResolvedValue(
        new Map([
          ['default:wf-a', { enabled: true }],
          ['default:wf-b', { enabled: true }],
        ])
      );

      await pluginStart.bulkScheduleWorkflow(
        [
          { workflow: createWorkflow('wf-a'), context: { spaceId: 'default' } },
          { workflow: createWorkflow('wf-b'), context: { spaceId: 'default' } },
        ],
        request
      );

      expect(onRunStart).toHaveBeenCalledTimes(2);
      expect(onRunStart).toHaveBeenCalledWith(expect.objectContaining({ workflowId: 'wf-a' }));
      expect(onRunStart).toHaveBeenCalledWith(expect.objectContaining({ workflowId: 'wf-b' }));
      const lastGuardOrder = Math.max(...onRunStart.mock.invocationCallOrder);
      expect(lastGuardOrder).toBeLessThan(
        mockBulkCreateWorkflowExecutions.mock.invocationCallOrder[0]
      );
    });
  });

  describe('R2.AC2: exemptions', () => {
    it.each([
      ['executeWorkflow', 'isTestRun'],
      ['scheduleWorkflow', 'isTestRun'],
      ['executeWorkflow', 'isEphemeral'],
    ] as const)('%s with %s does not call the guard', async (method, flag) => {
      await pluginStart[method](
        createWorkflow('wf', { [flag]: true }),
        { spaceId: 'default' },
        request
      );

      expect(onRunStart).not.toHaveBeenCalled();
      expect(mockCreateWorkflowExecution).toHaveBeenCalledTimes(1);
    });

    it.each(['isTestRun', 'isEphemeral'] as const)(
      'bulkScheduleWorkflow does not call the guard for a run with %s',
      async (flag) => {
        mockGetWorkflowExecutionStates.mockResolvedValue(
          new Map([['default:wf', { enabled: true }]])
        );
        await pluginStart.bulkScheduleWorkflow(
          [{ workflow: createWorkflow('wf', { [flag]: true }), context: { spaceId: 'default' } }],
          request
        );

        expect(onRunStart).not.toHaveBeenCalled();
        expect(mockBulkCreateWorkflowExecutions).toHaveBeenCalledTimes(1);
      }
    );

    it('executeWorkflowStep does not call the guard', async () => {
      await pluginStart.executeWorkflowStep(createWorkflow('wf'), 'step-1', undefined, {}, request);

      expect(onRunStart).not.toHaveBeenCalled();
      expect(mockCreateWorkflowExecution).toHaveBeenCalledTimes(1);
    });
  });

  describe('R2.AC3: a failing guard fails open', () => {
    it('proceeds when the guard rejects and logs one error naming the guard', async () => {
      onRunStart.mockRejectedValue(new Error('spend read failed'));
      const errorSpy = jest.spyOn(initializerContext.logger.get(), 'error');

      await pluginStart.executeWorkflow(createWorkflow('wf'), { spaceId: 'default' }, request);

      expect(mockCreateWorkflowExecution).toHaveBeenCalledTimes(1);
      expect(mockCreateWorkflowExecution.mock.calls[0][0].status).toBe(ExecutionStatus.PENDING);
      expect(taskManager.schedule).toHaveBeenCalledTimes(1);
      const guardErrors = errorSpy.mock.calls.filter(([message]) =>
        String(message).includes('Execution guard')
      );
      expect(guardErrors).toHaveLength(1);
      expect(guardErrors[0][0]).toContain('"test-guard"');
      expect(guardErrors[0][0]).toContain('workflow wf');
    });
  });

  describe('R2.AC4: a refused manual run', () => {
    it('is rejected before anything is persisted or locked', async () => {
      onRunStart.mockResolvedValue(refuse);

      const result = pluginStart.executeWorkflow(
        createWorkflow('wf'),
        { spaceId: 'default' },
        request
      );

      await expect(result).rejects.toBeInstanceOf(WorkflowExecutionNotAdmittedError);
      await expect(result).rejects.toMatchObject({
        message: REASON,
        reason: REASON,
        guardId: 'test-guard',
        workflowId: 'wf',
      });
      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
      expect(mockBulkCreateWorkflowExecutions).not.toHaveBeenCalled();
      expect(mockWithConcurrencyGroupLock).not.toHaveBeenCalled();
      expect(taskManager.schedule).not.toHaveBeenCalled();
      expect(publishFinishedWorkflowExecution).not.toHaveBeenCalled();
    });

    it('is rejected for an API run too', async () => {
      onRunStart.mockResolvedValue(refuse);

      await expect(
        pluginStart.executeWorkflow(
          createWorkflow('wf'),
          { spaceId: 'default', triggeredBy: 'api' },
          request
        )
      ).rejects.toBeInstanceOf(WorkflowExecutionNotAdmittedError);
      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
    });
  });

  describe('a refused run that nobody waits on is recorded as SKIPPED', () => {
    const expectSkippedExecution = () => {
      expect(mockCreateWorkflowExecution).toHaveBeenCalledTimes(1);
      const [execution] = mockCreateWorkflowExecution.mock.calls[0];
      expect(execution).toMatchObject({
        status: ExecutionStatus.SKIPPED,
        cancelRequested: true,
        cancellationReason: REASON,
        cancelledBy: 'system',
      });
      expect(publishFinishedWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({ id: execution.id, status: ExecutionStatus.SKIPPED })
      );
      expect(mockWithConcurrencyGroupLock).not.toHaveBeenCalled();
      expect(taskManager.schedule).not.toHaveBeenCalled();
      return execution;
    };

    it('scheduleWorkflow (event/alert)', async () => {
      onRunStart.mockResolvedValue(refuse);

      const result = await pluginStart.scheduleWorkflow(
        createWorkflow('wf'),
        { spaceId: 'default' },
        request
      );

      const execution = expectSkippedExecution();
      expect(result).toEqual({ workflowExecutionId: execution.id });
    });

    it('a workflow.execute child reports the reason to its parent', async () => {
      onRunStart.mockResolvedValue(refuse);

      const result = await pluginStart.executeWorkflow(
        createWorkflow('child'),
        { spaceId: 'default', triggeredBy: 'workflow-step' },
        request
      );

      const execution = expectSkippedExecution();
      expect(result).toEqual({ workflowExecutionId: execution.id, skippedReason: REASON });
    });
  });

  describe('a run already built as FAILED', () => {
    it('keeps its failure instead of being recorded as SKIPPED', async () => {
      onRunStart.mockResolvedValue(refuse);
      jest.mocked(getAuthenticatedUser).mockResolvedValueOnce(undefined);

      await pluginStart.scheduleWorkflow(createWorkflow('wf'), { spaceId: 'default' }, request);

      const [execution] = mockCreateWorkflowExecution.mock.calls[0];
      expect(execution.status).toBe(ExecutionStatus.FAILED);
      expect(execution.error).toBeDefined();
      expect(execution.cancellationReason).toBeUndefined();
      expect(taskManager.schedule).not.toHaveBeenCalled();
    });
  });

  describe('R2.AC5: bulkScheduleWorkflow', () => {
    it('persists a refused item as SKIPPED and runs the others without throwing', async () => {
      mockGetWorkflowExecutionStates.mockResolvedValue(
        new Map([
          ['default:wf-1', { enabled: true }],
          ['default:wf-2', { enabled: true }],
          ['default:wf-3', { enabled: true }],
        ])
      );
      onRunStart.mockImplementation(async ({ workflowId }: any) =>
        workflowId === 'wf-2' ? refuse : allow
      );

      const results = await pluginStart.bulkScheduleWorkflow(
        [1, 2, 3].map((n) => ({
          workflow: createWorkflow(`wf-${n}`),
          context: { spaceId: 'default', triggeredBy: 'alert' },
        })),
        request
      );

      const persisted: Array<{ id: string; workflowId: string; status: ExecutionStatus }> =
        mockBulkCreateWorkflowExecutions.mock.calls[0][0];
      expect(persisted.map((e) => [e.workflowId, e.status])).toEqual([
        ['wf-1', ExecutionStatus.PENDING],
        ['wf-2', ExecutionStatus.SKIPPED],
        ['wf-3', ExecutionStatus.PENDING],
      ]);
      expect(persisted[1]).toMatchObject({
        cancellationReason: REASON,
        cancelledBy: 'system',
        cancelRequested: true,
      });
      expect(results.map((r) => r.status)).toEqual(['scheduled', 'scheduled', 'scheduled']);

      // Only the admitted items get a task, so the refused one never runs a step.
      const scheduledTasks = taskManager.bulkSchedule.mock.calls[0][0] as unknown as Array<{
        params: { workflowRunId: string };
      }>;
      expect(scheduledTasks.map((t) => t.params.workflowRunId)).toEqual([
        persisted[0].id,
        persisted[2].id,
      ]);
      expect(publishFinishedWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({ id: persisted[1].id, status: ExecutionStatus.SKIPPED })
      );
    });
  });

  describe('with no guard registered', () => {
    it('behaves as before', async () => {
      setupPlugin(false);

      await pluginStart.executeWorkflow(createWorkflow('wf'), { spaceId: 'default' }, request);
      await pluginStart.scheduleWorkflow(createWorkflow('wf2'), { spaceId: 'default' }, request);

      expect(onRunStart).not.toHaveBeenCalled();
      expect(mockCreateWorkflowExecution).toHaveBeenCalledTimes(2);
      expect(
        mockCreateWorkflowExecution.mock.calls.every(
          ([execution]) => execution.status === ExecutionStatus.PENDING
        )
      ).toBe(true);
      expect(taskManager.schedule).toHaveBeenCalledTimes(2);
    });
  });
});
