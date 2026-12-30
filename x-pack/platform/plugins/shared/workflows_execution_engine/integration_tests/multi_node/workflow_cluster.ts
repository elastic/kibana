/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AsyncLocalStorage } from 'async_hooks';
import YAML from 'yaml';
import type { KibanaRequest } from '@kbn/core/server';
import { coreMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { isUnrecoverableError, TaskStatus } from '@kbn/task-manager-plugin/server';
import type { TaskRegisterDefinition } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import type { EsWorkflowExecution, WorkflowYaml } from '@kbn/workflows';
import { ExecutionStatus, isTerminalStatus } from '@kbn/workflows';
import { ClusterNode } from './cluster_node';
import { ExecutionWriteLog, instrumentExecutionRepository } from './execution_write_log';
import type { FakeTask, FakeTaskRunResult } from './fake_task_manager';
import { FakeTaskManager } from './fake_task_manager';
import { cancelWorkflow } from '../../server/execution_functions/cancel_workflow';
import { WorkflowsExecutionEnginePlugin } from '../../server/plugin';
import { WorkflowTaskManager } from '../../server/workflow_task_manager/workflow_task_manager';
import { getMockedConnectorResult } from '../mocks/actions_plugin_mock';
import { WorkflowRunFixture } from '../workflow_run_fixture';

// The plugin constructs its repositories itself. These mocks must be registered before the plugin
// module is imported below, or it binds the real classes; the fixture then points their
// constructors at the cluster's shared in-memory repositories.
jest.mock('../../server/repositories/workflow_execution_repository');
jest.mock('../../server/repositories/step_execution_repository');
// The plugin builds its repositories from a data client bundle, which only needs to exist.
jest.mock('../../server/repositories/data_access_layer', () => {
  const actual = jest.requireActual('../../server/repositories/data_access_layer');
  const { createDataClientJestMock } = jest.requireActual(
    '../../server/test_utils/data_client_jest_mock'
  );
  return { ...actual, createDataClientBundle: jest.fn(() => createDataClientJestMock()) };
});
jest.mock('../../server/lib/check_license', () => ({
  checkLicense: jest.fn().mockResolvedValue(undefined),
}));
// Counted per execution to assert a run is announced as finished at most once.
jest.mock('../../server/topics/publish_workflow_execution_finished', () => ({
  publishWorkflowExecutionFinished: jest.fn().mockResolvedValue(undefined),
}));

const DEFAULT_WORKFLOW_ID = 'multi_node_workflow';

export interface ConnectorHold {
  /** Resolves with the node that is now blocked inside the connector call. */
  started: Promise<{ nodeId: string }>;
  release: () => void;
}

export interface ClusterTaskRunOutcome {
  /** What the runner returned, which Task Manager applied to the task. */
  result?: FakeTaskRunResult | void;
  /** What the runner threw, which Task Manager counted as a failed attempt. */
  error?: unknown;
}

export interface ClusterTaskRun {
  taskId: string;
  nodeId: string;
  /** Settles when the runner returned or threw and Task Manager applied the result. */
  done: Promise<ClusterTaskRunOutcome>;
}

export interface DrainResult {
  /** Task runs performed, in order. */
  runs: Array<{ taskId: string; nodeId: string }>;
  /** True when `until` held before the tick budget ran out. */
  reachedGoal: boolean;
}

/**
 * A cluster of simulated Kibana nodes over one execution index and one Task Manager.
 *
 * Everything between the task runner and storage is the engine's real code: `workflow:run` and
 * `workflow:resume` run the plugin's own task runners, `cancel` is the real `cancelWorkflow`, and
 * the loop is the real execution loop. Only Elasticsearch, Task Manager and the connectors are
 * fakes, which is what lets a test place a crash, a pause or a cancel between any two steps.
 */
export class WorkflowCluster {
  public readonly writeLog = new ExecutionWriteLog();
  public readonly taskManager = new FakeTaskManager();
  public readonly nodes = new Map<string, ClusterNode>();
  public readonly env: WorkflowRunFixture;
  private readonly nodeContext = new AsyncLocalStorage<string>();
  private readonly inFlight = new Set<Promise<ClusterTaskRunOutcome>>();

  constructor({ nodeIds = ['node-a', 'node-b'] }: { nodeIds?: string[] } = {}) {
    this.env = new WorkflowRunFixture();
    instrumentExecutionRepository(this.env.workflowExecutionRepositoryMock, this.writeLog, {
      currentNodeId: () => this.nodeContext.getStore(),
      waitUntilNodeMayWrite: (nodeId) =>
        this.nodes.get(nodeId)?.waitUntilMayWrite() ?? Promise.resolve(),
    });
    nodeIds.forEach((nodeId) => this.nodes.set(nodeId, this.createNode(nodeId)));
  }

  public node(nodeId: string): ClusterNode {
    const node = this.nodes.get(nodeId);
    if (!node) throw new Error(`Unknown node ${nodeId}`);
    return node;
  }

  public get spaceId(): string {
    return this.env.spaceId;
  }

  public execution(executionId: string): EsWorkflowExecution | undefined {
    return this.env.workflowExecutionRepositoryMock.workflowExecutions.get(executionId);
  }

  public isTerminal(executionId: string): boolean {
    const execution = this.execution(executionId);
    return execution !== undefined && isTerminalStatus(execution.status);
  }

  /** How many times the engine announced this execution as finished. */
  public finishedEventCount(executionId: string): number {
    const { publishWorkflowExecutionFinished } = jest.requireMock(
      '../../server/topics/publish_workflow_execution_finished'
    );
    return (publishWorkflowExecutionFinished as jest.Mock).mock.calls.filter(
      ([data]) => data?.executionId === executionId
    ).length;
  }

  /**
   * Stores a new execution and schedules its `workflow:run` task, as starting a workflow does.
   * Nothing runs until a node claims the task.
   */
  public submit({
    yaml,
    executionId,
    triggeredBy = 'manual',
    workflowId = DEFAULT_WORKFLOW_ID,
  }: {
    yaml: string;
    executionId: string;
    triggeredBy?: string;
    workflowId?: string;
  }): { runTaskId: string } {
    const execution = this.seedExecution({
      id: executionId,
      workflowId,
      triggeredBy,
      status: ExecutionStatus.PENDING,
      workflowDefinition: YAML.parseDocument(yaml).toJSON() as WorkflowYaml,
    });
    const runTaskId = `workflow:${execution.id}:${triggeredBy}`;
    this.taskManager.contract.schedule({
      id: runTaskId,
      taskType: 'workflow:run',
      params: { workflowRunId: execution.id, spaceId: this.spaceId },
      state: {},
      scope: ['workflow', `workflow:${workflowId}`, `workflow:execution:${execution.id}`],
    });
    return { runTaskId };
  }

  /**
   * An execution stuck in `running` that no task or runner is working on: what is left when the
   * run that owned it finished without being able to write its terminal status.
   */
  public seedOrphanedRunningExecution({
    yaml,
    executionId,
    cancelRequested = false,
  }: {
    yaml: string;
    executionId: string;
    cancelRequested?: boolean;
  }): EsWorkflowExecution {
    return this.seedExecution({
      id: executionId,
      status: ExecutionStatus.RUNNING,
      startedAt: new Date().toISOString(),
      workflowDefinition: YAML.parseDocument(yaml).toJSON() as WorkflowYaml,
      ...(cancelRequested ? { cancelRequested: true, cancelledBy: 'system' } : {}),
    });
  }

  /** Polls until `condition` holds, for state that another node reaches on its own. */
  public async waitFor(
    condition: () => boolean,
    {
      timeoutMs = 5000,
      description = 'condition',
    }: { timeoutMs?: number; description?: string } = {}
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
      if (Date.now() > deadline) {
        throw new Error(`Timed out after ${timeoutMs}ms waiting for ${description}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  /** Stores an execution document in any state, without scheduling anything for it. */
  public seedExecution(
    overrides: Partial<EsWorkflowExecution> & { id: string; workflowDefinition?: WorkflowYaml }
  ): EsWorkflowExecution {
    const execution = {
      spaceId: this.spaceId,
      workflowId: DEFAULT_WORKFLOW_ID,
      isTestRun: false,
      context: {},
      status: ExecutionStatus.PENDING,
      createdAt: new Date().toISOString(),
      createdBy: 'system',
      triggeredBy: 'manual',
      ...overrides,
    } as EsWorkflowExecution;
    this.env.workflowExecutionRepositoryMock.workflowExecutions.set(execution.id, execution);
    return execution;
  }

  /** The real cancel API, issued from `node`. */
  public cancel(node: ClusterNode, executionId: string): Promise<void> {
    return node.run(() =>
      cancelWorkflow({
        workflowExecutionId: executionId,
        spaceId: this.spaceId,
        schedulingRequest: this.env.fakeKibanaRequest,
        workflowExecutionRepository: this.env
          .workflowExecutionRepositoryMock as unknown as Parameters<
          typeof cancelWorkflow
        >[0]['workflowExecutionRepository'],
        workflowTaskManager: new WorkflowTaskManager(this.taskManager.asTaskManagerStart()),
        logger: this.env.loggerMock,
      })
    );
  }

  /** Claims `taskId` for `node` and starts its real task runner. Does not wait for it to finish. */
  public runTask(taskId: string, node: ClusterNode): ClusterTaskRun {
    if (node.crashed) {
      throw new Error(`${node.id} has crashed and cannot claim ${taskId}`);
    }
    const { task, claimToken } = this.taskManager.claim(taskId, node.id);
    const definition = node.taskDefinitions[task.taskType];
    if (!definition) {
      throw new Error(`${node.id} has no task definition for ${task.taskType}`);
    }
    const abortController = new AbortController();
    node.trackAbortController(abortController);

    const runner = definition.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: {
          ...taskManagerMock.createTask(),
          id: task.id,
          taskType: task.taskType,
          params: task.params,
          state: task.state,
          attempts: task.attempts,
          runAt: task.runAt,
          scope: task.scope,
          status: TaskStatus.Running,
        },
        fakeRequest: {} as KibanaRequest,
        signal: abortController.signal,
      })
    );

    const done: Promise<ClusterTaskRunOutcome> = node
      .run(async (): Promise<ClusterTaskRunOutcome> => {
        try {
          const result = (await runner.run()) as FakeTaskRunResult | void;
          this.taskManager.settleSuccess(task.id, claimToken, result);
          return { result };
        } catch (error) {
          this.taskManager.settleFailure(task.id, claimToken, {
            maxAttempts: definition.maxAttempts ?? 3,
            unrecoverable: isUnrecoverableError(error),
          });
          return { error };
        }
      })
      .finally(() => this.inFlight.delete(done));
    this.inFlight.add(done);
    return { taskId, nodeId: node.id, done };
  }

  /**
   * Runs idle tasks one at a time, oldest first and ignoring `runAt`, spread over `nodes`, until
   * `until` holds or `maxRuns` runs were spent. The budget is what turns "never finishes" into a
   * failed assertion instead of a hung test.
   */
  public async drain({
    nodes = [...this.nodes.values()],
    until,
    maxRuns = 25,
  }: {
    nodes?: ClusterNode[];
    until: () => boolean;
    maxRuns?: number;
  }): Promise<DrainResult> {
    const runs: DrainResult['runs'] = [];
    const liveNodes = nodes.filter((node) => !node.crashed);
    while (!until() && runs.length < maxRuns) {
      const [taskId] = this.taskManager.idleTaskIds();
      if (!taskId) break;
      const node = liveNodes[runs.length % liveNodes.length];
      const run = this.runTask(taskId, node);
      runs.push({ taskId, nodeId: node.id });
      await run.done;
    }
    return { runs, reachedGoal: until() };
  }

  /**
   * Makes the next call to `connectorId` block, from whichever node makes it, until released.
   * This is how a test holds a run in the middle of a step.
   */
  public holdNextConnectorCall(connectorId: string): ConnectorHold {
    const started = Promise.withResolvers<{ nodeId: string }>();
    const released = Promise.withResolvers<void>();
    let armed = true;
    this.env.unsecuredActionsClientMock.execute.mockImplementation(async (options) => {
      const calledId = 'id' in options ? options.id : options.actionId;
      if (armed && calledId === connectorId) {
        armed = false;
        started.resolve({ nodeId: this.nodeContext.getStore() ?? 'unattributed' });
        await released.promise;
      }
      return getMockedConnectorResult(calledId, options.params);
    });
    return { started: started.promise, release: released.resolve };
  }

  /** The tasks Task Manager currently holds for an execution. */
  public tasksOf(executionId: string): FakeTask[] {
    return this.taskManager.tasksWithScope(`workflow:execution:${executionId}`);
  }

  /** Aborts every runner and lets paused nodes go, so nothing outlives the test. */
  public dispose(): void {
    this.nodes.forEach((node) => {
      node.abortAll();
      node.thaw();
    });
  }

  private createNode(nodeId: string): ClusterNode {
    const taskDefinitions: Record<string, TaskRegisterDefinition> = {};
    const { env } = this;
    const initializerContext = coreMock.createPluginInitializerContext(env.configMock);
    const plugin = new WorkflowsExecutionEnginePlugin(initializerContext);
    const coreSetup = coreMock.createSetup();
    coreSetup.getStartServices.mockResolvedValue([
      env.dependencies.coreStart,
      {
        taskManager: this.taskManager.asTaskManagerStart(),
        actions: env.actionsClientMock,
        workflowsExtensions: env.dependencies.workflowsExtensions,
        licensing: licensingMock.createStart(),
      },
      env.workflowsExecutionEngineMock,
    ] as never);
    const taskManagerSetup = taskManagerMock.createSetup();
    taskManagerSetup.registerTaskDefinitions.mockImplementation((definitions) => {
      Object.assign(taskDefinitions, definitions);
    });
    plugin.setup(coreSetup as never, {
      taskManager: taskManagerSetup,
      cloud: env.dependencies.cloudSetup,
      workflowsExtensions: { registerConnectorAdapter: jest.fn() } as never,
    });
    return new ClusterNode(nodeId, taskDefinitions, (id, fn) => this.nodeContext.run(id, fn));
  }
}
