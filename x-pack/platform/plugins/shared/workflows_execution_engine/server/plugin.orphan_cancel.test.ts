/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { actionsMock } from '@kbn/actions-plugin/server/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import type { KibanaRequest } from '@kbn/core/server';
import { coreMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { TaskStatus } from '@kbn/task-manager-plugin/server';
import type { ConcreteTaskInstance, TaskRegisterDefinition } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { EsWorkflowExecution, EsWorkflowStepExecution } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import { WorkflowGraph } from '@kbn/workflows/graph';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/server/mocks';
import { defaultWorkflowSettings } from './default_workflow_settings';
import { createMockWorkflowExecutionEngineConfig } from './execution_functions/execution_functions_test_utils';
import { workflowsExecutionEngineMock } from './mocks';
import { WorkflowsExecutionEnginePlugin } from './plugin';
import { buildStepExecutionId } from './utils';
import { WorkflowRuntimeGraph } from './workflow_context_manager/workflow_runtime_graph';
import { WORKFLOW_RESUME_TASK_TYPE } from './workflow_task_manager/types';
import {
  getWorkflowImmediateResumeTaskId,
  ORPHANED_RUNNING_CANCEL_GRACE_MS,
} from './workflow_task_manager/workflow_task_manager';
import {
  StepExecutionRepositoryMock,
  WorkflowExecutionRepositoryMock,
} from '../integration_tests/mocks';
import { InMemoryExecutionsIoClient } from '../integration_tests/mocks/executions_io_client.mock';

let activeWorkflowExecutionRepo: WorkflowExecutionRepositoryMock;
let activeStepExecutionRepo: StepExecutionRepositoryMock;
let activeIoClient: InMemoryExecutionsIoClient;

jest.mock('./repositories/data_access_layer', () => {
  const actual = jest.requireActual('./repositories/data_access_layer');
  const { createDataClientJestMock } = jest.requireActual('./test_utils/data_client_jest_mock');
  return {
    ...actual,
    createDataClientBundle: jest.fn(() => {
      const bundle = createDataClientJestMock();
      return {
        ...bundle,
        createIoDataClient: jest.fn(() => activeIoClient),
      };
    }),
  };
});

jest.mock('./repositories/workflow_execution_repository', () => ({
  WorkflowExecutionRepository: jest.fn(() => activeWorkflowExecutionRepo),
}));

jest.mock('./repositories/step_execution_repository', () => ({
  StepExecutionRepository: jest.fn(() => activeStepExecutionRepo),
}));

jest.mock('./lib/check_license', () => ({
  checkLicense: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('elastic-apm-node', () => ({
  __esModule: true,
  default: {
    currentTransaction: null,
    startSpan: jest.fn(),
    startTransaction: jest.fn(),
  },
}));

describe('workflow:resume orphaned running cancellation end-to-end', () => {
  const spaceId = 'default';
  const staleCancelledAt = new Date(
    Date.now() - ORPHANED_RUNNING_CANCEL_GRACE_MS - 5_000
  ).toISOString();

  let taskDefinitions: Record<string, TaskRegisterDefinition>;
  let taskManagerStart: ReturnType<typeof taskManagerMock.createStart>;
  let workflowExecutionRepo: WorkflowExecutionRepositoryMock;
  let stepExecutionRepo: StepExecutionRepositoryMock;

  const setupPlugin = () => {
    workflowExecutionRepo = new WorkflowExecutionRepositoryMock();
    stepExecutionRepo = new StepExecutionRepositoryMock();
    activeWorkflowExecutionRepo = workflowExecutionRepo;
    activeStepExecutionRepo = stepExecutionRepo;
    activeIoClient = new InMemoryExecutionsIoClient(stepExecutionRepo);

    taskDefinitions = {};
    const initializerContext = coreMock.createPluginInitializerContext(
      createMockWorkflowExecutionEngineConfig()
    );
    const plugin = new WorkflowsExecutionEnginePlugin(initializerContext);
    const coreSetup = coreMock.createSetup();
    const coreStart = coreMock.createStart();
    jest.mocked(coreStart.elasticsearch.client.asInternalUser.search).mockResolvedValue({
      took: 0,
      timed_out: false,
      _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
      hits: { hits: [] },
    });
    taskManagerStart = taskManagerMock.createStart();
    taskManagerStart.bulkGet.mockResolvedValue([]);
    taskManagerStart.fetch.mockResolvedValue({ docs: [] } as never);
    taskManagerStart.get.mockRejectedValue(SavedObjectsErrorHelpers.createGenericNotFoundError());

    coreSetup.getStartServices.mockResolvedValue([
      coreStart,
      {
        taskManager: taskManagerStart,
        actions: actionsMock.createStart(),
        workflowsExtensions: workflowsExtensionsMock.createStart(),
        licensing: licensingMock.createStart(),
        secrets: undefined,
      },
      workflowsExecutionEngineMock.createStart(),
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
  };

  const buildExecution = (overrides: Partial<EsWorkflowExecution> = {}): EsWorkflowExecution =>
    ({
      id: 'exec-orphan-e2e',
      workflowId: 'wf-orphan-e2e',
      spaceId,
      status: ExecutionStatus.RUNNING,
      triggeredBy: 'manual',
      startedAt: new Date(Date.now() - 120_000).toISOString(),
      cancelRequested: true,
      cancellationReason: 'Cancelled by user',
      cancelledAt: staleCancelledAt,
      cancelledBy: 'system',
      workflowDefinition: {
        name: 'Orphan Cancel Workflow',
        steps: [
          {
            name: 'step_1',
            type: 'console',
            with: { message: 'hello' },
          },
        ],
      },
      ...overrides,
    }) as EsWorkflowExecution;

  const buildStepExecution = (
    overrides: Partial<EsWorkflowStepExecution> = {}
  ): EsWorkflowStepExecution => ({
    id: 'step-exec-1',
    workflowRunId: 'exec-orphan-e2e',
    workflowId: 'wf-orphan-e2e',
    spaceId,
    stepId: 'step_1',
    stepType: 'console',
    status: ExecutionStatus.RUNNING,
    startedAt: new Date(Date.now() - 100_000).toISOString(),
    scopeStack: [],
    topologicalIndex: 0,
    globalExecutionIndex: 0,
    stepExecutionIndex: 0,
    ...overrides,
  });

  const runImmediateResumeUntilDone = async (workflowRunId: string, maxClaims = 5) => {
    const fakeRequest = { headers: {} } as KibanaRequest;
    const setCustomTaskRunEventFields = jest.fn();
    let claims = 0;
    let attempts = 1;

    while (claims < maxClaims) {
      claims += 1;
      const runner = taskDefinitions[WORKFLOW_RESUME_TASK_TYPE]!.createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: {
            id: getWorkflowImmediateResumeTaskId(workflowRunId),
            taskType: WORKFLOW_RESUME_TASK_TYPE,
            params: { workflowRunId, spaceId },
            state: {},
            attempts,
            runAt: new Date(),
            scheduledAt: new Date(),
            startedAt: new Date(),
            retryAt: null,
            status: TaskStatus.Running,
            ownerId: 'kibana-instance-id',
          } as ConcreteTaskInstance,
          fakeRequest,
          setCustomTaskRunEventFields,
        })
      );

      const result = await runner.run();
      if (!result || !('runAt' in result) || !result.runAt) {
        return { claims, deferred: false, setCustomTaskRunEventFields };
      }
      // Task Manager resets attempts to 1 when a runner completes with a rescheduled `runAt`.
      attempts = 1;
    }

    return { claims, deferred: true, setCustomTaskRunEventFields };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    setupPlugin();
  });

  it('cancels an orphaned RUNNING execution with a resumable checkpoint through the real resume handler and loop', async () => {
    const workflowRunId = 'exec-orphan-resumable';
    const baseExecution = buildExecution({ id: workflowRunId });
    const compiledGraph = WorkflowGraph.fromWorkflowDefinition(
      baseExecution.workflowDefinition,
      defaultWorkflowSettings
    );
    const scopeStack = new WorkflowRuntimeGraph(compiledGraph, []).getNodeStack(
      'step_1'
    ).stackFrames;
    const stepExecution = buildStepExecution({
      id: buildStepExecutionId(workflowRunId, 'step_1', scopeStack),
      workflowRunId,
      scopeStack,
    });

    stepExecutionRepo.stepExecutions.set(stepExecution.id, stepExecution);
    workflowExecutionRepo.workflowExecutions.set(
      workflowRunId,
      buildExecution({
        id: workflowRunId,
        currentNodeId: 'step_1',
        scopeStack,
        stepExecutionIds: [stepExecution.id],
      })
    );

    const { claims, deferred, setCustomTaskRunEventFields } =
      await runImmediateResumeUntilDone(workflowRunId);

    expect(deferred).toBe(false);
    expect(claims).toBe(1);

    const finalExecution = workflowExecutionRepo.workflowExecutions.get(workflowRunId);
    expect(finalExecution?.status).toBe(ExecutionStatus.CANCELLED);
    expect(finalExecution?.finishedAt).toEqual(expect.any(String));
    expect(stepExecutionRepo.stepExecutions.size).toBe(1);
    expect(stepExecutionRepo.stepExecutions.get(stepExecution.id)?.status).toBe(
      ExecutionStatus.CANCELLED
    );
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith(
      expect.objectContaining({
        workflow_execution_id: workflowRunId,
        outcome: 'cancelled',
      })
    );
  });

  it('cancels an orphaned RUNNING execution when currentNodeId is absent without failing on resume', async () => {
    const workflowRunId = 'exec-orphan-no-node';
    const stepExecution = buildStepExecution({
      id: 'step-exec-pre-checkpoint',
      workflowRunId,
    });

    stepExecutionRepo.stepExecutions.set(stepExecution.id, stepExecution);
    workflowExecutionRepo.workflowExecutions.set(
      workflowRunId,
      buildExecution({
        id: workflowRunId,
        currentNodeId: undefined,
        stepExecutionIds: undefined,
      })
    );

    const { claims, deferred, setCustomTaskRunEventFields } =
      await runImmediateResumeUntilDone(workflowRunId);

    expect(deferred).toBe(false);
    expect(claims).toBe(1);

    const finalExecution = workflowExecutionRepo.workflowExecutions.get(workflowRunId);
    expect(finalExecution?.status).toBe(ExecutionStatus.CANCELLED);
    expect(finalExecution?.finishedAt).toEqual(expect.any(String));
    expect(stepExecutionRepo.stepExecutions.get(stepExecution.id)?.status).toBe(
      ExecutionStatus.CANCELLED
    );
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith(
      expect.objectContaining({
        workflow_execution_id: workflowRunId,
        outcome: 'cancelled',
      })
    );
  });

  it('defers and leaves a live RUNNING execution alone while its workflow:run task is still running', async () => {
    const workflowRunId = 'exec-live-owner';
    workflowExecutionRepo.workflowExecutions.set(
      workflowRunId,
      buildExecution({
        id: workflowRunId,
        currentNodeId: 'step_1',
        stepExecutionIds: [],
      })
    );
    taskManagerStart.get.mockResolvedValue({
      ...taskManagerMock.createTask(),
      id: `workflow:${workflowRunId}:manual`,
      status: TaskStatus.Running,
    });

    const { claims, deferred } = await runImmediateResumeUntilDone(workflowRunId, 2);

    expect(deferred).toBe(true);
    expect(claims).toBe(2);
    expect(workflowExecutionRepo.workflowExecutions.get(workflowRunId)?.status).toBe(
      ExecutionStatus.RUNNING
    );
  });
});
