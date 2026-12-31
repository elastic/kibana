/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import YAML from 'yaml';
import type { PluginStartContract as ActionsPluginStartContract } from '@kbn/actions-plugin/server';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { EsWorkflowExecution, WorkflowYaml } from '@kbn/workflows';
import { ExecutionStatus } from '@kbn/workflows';
import { StepExecutionRepositoryMock, WorkflowExecutionRepositoryMock } from './mocks';
import { ScopedActionsClientMock, UnsecuredActionsClientMock } from './mocks/actions_plugin_mock';
import { InMemoryExecutionsIoClient } from './mocks/executions_io_client.mock';
import { TaskManagerMock } from './mocks/task_manager.mock';
import type { WorkflowsExecutionEngineConfig } from '../server/config';
import { resumeWorkflow } from '../server/execution_functions';
import { mockContextDependencies } from '../server/execution_functions/__mock__/context_dependencies';
import { createMockWorkflowExecutionEngineConfig } from '../server/execution_functions/execution_functions_test_utils';
import { runWorkflow } from '../server/execution_functions/run_workflow';
import { workflowsExecutionEngineMock } from '../server/mocks';
import type { StepExecutionRepository } from '../server/repositories/step_execution_repository';
import type { WorkflowExecutionRepository } from '../server/repositories/workflow_execution_repository';

// Mock the repository classes so setupDependencies uses our mocks
jest.mock('../server/repositories/workflow_execution_repository');
jest.mock('../server/repositories/step_execution_repository');

/** The space every execution this fixture drives belongs to; override it per suite. */
const DEFAULT_FIXTURE_SPACE_ID = 'fake_space_id';

export interface WorkflowRunFixtureOptions {
  /** The space the fixture's executions run in. Defaults to `fake_space_id`. */
  spaceId?: string;
}

export class WorkflowRunFixture {
  public readonly spaceId: string;
  public readonly taskAbortController = new AbortController();
  public readonly dependencies = mockContextDependencies();
  public readonly loggerMock = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    trace: jest.fn(),
    get: jest.fn().mockReturnThis(),
  } as unknown as Logger;
  // Create shared execute mock so tests can verify calls regardless of which client is used
  private readonly sharedExecuteMock = jest.fn();
  public readonly unsecuredActionsClientMock = new UnsecuredActionsClientMock();
  public readonly scopedActionsClientMock = new ScopedActionsClientMock();
  public readonly actionsClientMock = jest.mocked<ActionsPluginStartContract>({
    getUnsecuredActionsClient: jest.fn().mockReturnValue(this.unsecuredActionsClientMock),
    getActionsClientWithRequest: jest.fn().mockResolvedValue(this.scopedActionsClientMock),
  } as unknown as ActionsPluginStartContract);
  public readonly configMock: WorkflowsExecutionEngineConfig =
    createMockWorkflowExecutionEngineConfig();
  public readonly fakeKibanaRequest = {} as KibanaRequest;
  public readonly workflowExecutionRepositoryMock = new WorkflowExecutionRepositoryMock();
  public readonly stepExecutionRepositoryMock = new StepExecutionRepositoryMock();
  public readonly executionsIoClient = new InMemoryExecutionsIoClient(
    this.stepExecutionRepositoryMock
  );
  private readonly workflowExecutionRepository = this
    .workflowExecutionRepositoryMock as unknown as WorkflowExecutionRepository;
  private readonly stepExecutionRepository = this
    .stepExecutionRepositoryMock as unknown as StepExecutionRepository;
  public readonly taskManagerMock = TaskManagerMock.create();
  public readonly workflowsExecutionEngineMock = workflowsExecutionEngineMock.createStart();
  public readonly internalResumeWorkflowExecutionMock = jest.fn().mockResolvedValue(undefined);
  /** The execution the last run started, which the resume helpers continue. */
  private executionId = 'fake_workflow_execution_id';

  constructor({ spaceId = DEFAULT_FIXTURE_SPACE_ID }: WorkflowRunFixtureOptions = {}) {
    this.spaceId = spaceId;
    jest
      .mocked(this.dependencies.coreStart.elasticsearch.client.asInternalUser.search)
      .mockResolvedValue({
        took: 0,
        timed_out: false,
        _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
        hits: { hits: [] },
      });
    // Mock repository constructors to return our mock instances
    const workflowRepoModule = jest.requireMock(
      '../server/repositories/workflow_execution_repository'
    );
    const stepRepoModule = jest.requireMock('../server/repositories/step_execution_repository');
    (workflowRepoModule.WorkflowExecutionRepository as jest.Mock).mockImplementation(
      () => this.workflowExecutionRepositoryMock
    );
    (stepRepoModule.StepExecutionRepository as jest.Mock).mockImplementation(
      () => this.stepExecutionRepositoryMock
    );

    // Wire both clients to use the same shared execute mock with normalized parameters
    this.unsecuredActionsClientMock.execute = this.sharedExecuteMock.mockImplementation((options) =>
      this.unsecuredActionsClientMock.returnMockedConnectorResult(options)
    );
    this.scopedActionsClientMock.execute = this.sharedExecuteMock.mockImplementation((options) => {
      const normalizedOptions = { ...options, id: options.actionId };
      this.sharedExecuteMock.mock.calls[this.sharedExecuteMock.mock.calls.length - 1][0] =
        normalizedOptions;
      return this.scopedActionsClientMock.returnMockedConnectorResult(options);
    });

    this.dependencies.actions = this.actionsClientMock;
    this.dependencies.taskManager = this.taskManagerMock;
    this.bindIoClient();
  }

  private bindIoClient(): void {
    this.workflowsExecutionEngineMock.__internalStorage.executionsIoDataClient = this
      .executionsIoClient as typeof this.workflowsExecutionEngineMock.__internalStorage.executionsIoDataClient;
  }

  public runWorkflow({
    workflowYaml,
    inputs,
    event,
    isTestRun = false,
    debug,
    workflowId = 'fake_foreach_id',
    triggeredBy = 'system',
    executionId = 'fake_workflow_execution_id',
    effectiveIdentity,
    concurrencyGroupKey,
    workflowUid,
    admittedProfileUid,
  }: {
    workflowYaml: string;
    inputs?: Record<string, unknown>;
    event?: Record<string, unknown>;
    isTestRun?: boolean;
    debug?: {
      enabled: boolean;
      breakpoints?: string[];
    };
    /** The id the execution runs under, which steps read from their context. */
    workflowId?: string;
    /** How the execution was started, which steps read from their context. */
    triggeredBy?: string;
    /** The execution's id, which steps read from their context. */
    executionId?: string;
    /** The identity the execution runs as, which templates read as `execution.effectiveIdentity`. */
    effectiveIdentity?: EsWorkflowExecution['effectiveIdentity'];
    /** The evaluated concurrency group the execution was admitted into. */
    concurrencyGroupKey?: string;
    workflowUid?: string;
    admittedProfileUid?: string;
  }) {
    // clean up before running workflow
    this.cleanup();
    this.bindIoClient();
    this.executionId = executionId;
    const workflowDefinition = YAML.parseDocument(workflowYaml).toJSON() as WorkflowYaml;
    const workflowExecution: Partial<EsWorkflowExecution> = {
      id: executionId,
      spaceId: this.spaceId,
      workflowId,
      isTestRun,
      ...(workflowUid && { workflowUid }),
      ...(admittedProfileUid && { admittedProfileUid }),
      workflowDefinition,
      context: {
        inputs,
        event,
        ...(debug ? { debug } : {}),
      },
      status: ExecutionStatus.PENDING,
      createdAt: new Date().toISOString(),
      createdBy: 'system',
      triggeredBy, // <-- new field for scheduled workflows
      ...(effectiveIdentity ? { effectiveIdentity } : {}),
      ...(concurrencyGroupKey ? { concurrencyGroupKey } : {}),
    };
    this.workflowExecutionRepositoryMock.workflowExecutions.set(
      executionId,
      workflowExecution as EsWorkflowExecution
    );
    if (effectiveIdentity?.type === 'service_account') {
      // A service account identity runs through a request Core mints for its binding, which
      // the fixture stands in for with its own.
      const { serviceAccounts } = this.dependencies.coreStart.security;
      jest.mocked(serviceAccounts.isEnabled).mockReturnValue(true);
      jest
        .mocked(serviceAccounts.withScopedRequestForWorkload)
        .mockImplementation(async (_params, execute) => execute(this.fakeKibanaRequest));
    }
    return runWorkflow({
      workflowRunId: executionId,
      spaceId: this.spaceId,
      signal: this.taskAbortController.signal,
      dependencies: this.dependencies,
      logger: this.loggerMock,
      config: this.configMock,
      fakeRequest: this.fakeKibanaRequest,
      workflowsExecutionEngine: this.workflowsExecutionEngineMock,
      internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionMock,
      workflowExecutionRepository: this.workflowExecutionRepository,
      stepExecutionRepository: this.stepExecutionRepository,
    });
  }

  public async resumeWorkflowAtScheduledTime() {
    const resumeTask = this.taskManagerMock.schedule.mock.calls.at(-1)?.[0];
    if (!resumeTask?.runAt) throw new Error('Expected a scheduled wait deadline');
    jest.useFakeTimers({ now: new Date(resumeTask.runAt) });
    try {
      return await this.resumeWorkflow();
    } finally {
      jest.useRealTimers();
    }
  }

  /**
   * Re-ticks a parked workflow until it leaves WAITING. One resume can leave a
   * later parallel branch parked.
   */
  public async driveToTerminal(maxGuard = 10): Promise<void> {
    let guard = 0;
    while (
      this.workflowExecutionRepositoryMock.workflowExecutions.get(this.executionId)?.status ===
        ExecutionStatus.WAITING &&
      guard < maxGuard
    ) {
      const resumeTask = this.taskManagerMock.schedule.mock.calls.at(-1)?.[0];
      if (resumeTask?.runAt instanceof Date) {
        await this.resumeWorkflowAtScheduledTime();
      } else {
        await this.resumeWorkflow();
      }
      guard += 1;
    }
  }

  public resumeWorkflow(canDeferIdentityVerification?: boolean) {
    this.bindIoClient();
    return resumeWorkflow({
      canDeferIdentityVerification,
      workflowRunId: this.executionId,
      spaceId: this.spaceId,
      signal: this.taskAbortController.signal,
      logger: this.loggerMock,
      config: this.configMock,
      fakeRequest: this.fakeKibanaRequest,
      dependencies: this.dependencies,
      workflowsExecutionEngine: this.workflowsExecutionEngineMock,
      internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionMock,
      workflowExecutionRepository: this.workflowExecutionRepository,
      stepExecutionRepository: this.stepExecutionRepository,
    });
  }

  public runSingleStep({
    workflowYaml,
    stepId,
    contextOverride,
  }: {
    workflowYaml: string;
    stepId: string;
    contextOverride?: Record<string, unknown>;
  }) {
    // clean up before running workflow
    this.cleanup();
    this.bindIoClient();
    this.executionId = 'fake_workflow_execution_id';
    const workflowDefinition = YAML.parseDocument(workflowYaml).toJSON() as WorkflowYaml;
    const workflowExecution: Partial<EsWorkflowExecution> = {
      id: 'fake_workflow_execution_id',
      spaceId: this.spaceId,
      stepId,
      workflowId: 'fake_foreach_id',
      isTestRun: false,
      workflowDefinition,
      context: {
        contextOverride,
      },
      status: ExecutionStatus.PENDING,
      createdAt: new Date().toISOString(),
      createdBy: 'system',
      triggeredBy: 'system', // <-- new field for scheduled workflows
    };
    this.workflowExecutionRepositoryMock.workflowExecutions.set(
      'fake_workflow_execution_id',
      workflowExecution as EsWorkflowExecution
    );
    return runWorkflow({
      workflowRunId: 'fake_workflow_execution_id',
      spaceId: this.spaceId,
      signal: this.taskAbortController.signal,
      dependencies: this.dependencies,
      logger: this.loggerMock,
      config: this.configMock,
      fakeRequest: this.fakeKibanaRequest,
      workflowsExecutionEngine: this.workflowsExecutionEngineMock,
      internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionMock,
      workflowExecutionRepository: this.workflowExecutionRepository,
      stepExecutionRepository: this.stepExecutionRepository,
    });
  }

  /**
   * Starts an execution under an explicit id, for suites that drive more than one
   * workflow in the same engine — a `workflow.execute` chain, where the parent
   * reads its child back out of the same repository.
   *
   * Unlike `runWorkflow`, this does NOT clear the repositories: every execution in
   * a chain shares them, and clearing would delete the parent the child is about
   * to be read back into.
   */
  public runExecution({
    executionId,
    workflowYaml,
    workflowId,
    inputs,
    event,
    parent,
  }: {
    executionId: string;
    workflowYaml: string;
    workflowId?: string;
    inputs?: Record<string, unknown>;
    event?: Record<string, unknown>;
    parent?: {
      workflowId: string;
      executionId: string;
      stepId: string;
      invocation: 'sync' | 'async';
    };
  }) {
    const workflowDefinition = YAML.parseDocument(workflowYaml).toJSON() as WorkflowYaml;
    const workflowExecution: Partial<EsWorkflowExecution> = {
      id: executionId,
      spaceId: this.spaceId,
      workflowId: workflowId ?? 'fake_workflow_id',
      isTestRun: false,
      // Managed, so a `workflow.execute` step resolving a managed target takes the
      // `includeGlobal` + `managedFilter: 'all'` path the shipped workflows take.
      managed: true,
      workflowDefinition,
      context: {
        inputs,
        event,
        ...(parent
          ? {
              parentWorkflowId: parent.workflowId,
              parentWorkflowExecutionId: parent.executionId,
              parentStepId: parent.stepId,
              parentWorkflowInvocation: parent.invocation,
            }
          : {}),
      },
      status: ExecutionStatus.PENDING,
      createdAt: new Date().toISOString(),
      createdBy: 'system',
      triggeredBy: parent ? 'workflow-step' : 'system',
    };
    this.workflowExecutionRepositoryMock.workflowExecutions.set(
      executionId,
      workflowExecution as EsWorkflowExecution
    );
    return this.runExecutionById(executionId);
  }

  /** Resumes an execution started by `runExecution`, at its current cursor. */
  public resumeExecution(executionId: string) {
    return this.resumeExecutionById(executionId);
  }

  /**
   * Runs an execution row that already exists in the repository — the seam a
   * `workflow.execute` chain needs: the sync strategy's mocked `executeWorkflow`
   * inserts the child's PENDING row itself (mirroring what the real plugin's
   * `executeWorkflow` does before task manager schedules `workflow:run`), and
   * a driver loop calls this to actually run it, exactly as that scheduled task
   * would.
   */
  public runExistingExecution(executionId: string) {
    return this.runExecutionById(executionId);
  }

  public getExecution(executionId: string): EsWorkflowExecution | undefined {
    return this.workflowExecutionRepositoryMock.workflowExecutions.get(executionId);
  }

  private runExecutionById(executionId: string) {
    this.bindIoClient();
    return runWorkflow({
      workflowRunId: executionId,
      spaceId: this.spaceId,
      signal: this.taskAbortController.signal,
      dependencies: this.dependencies,
      logger: this.loggerMock,
      config: this.configMock,
      fakeRequest: this.fakeKibanaRequest,
      workflowsExecutionEngine: this.workflowsExecutionEngineMock,
      internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionMock,
      workflowExecutionRepository: this.workflowExecutionRepository,
      stepExecutionRepository: this.stepExecutionRepository,
    });
  }

  private resumeExecutionById(executionId: string) {
    this.bindIoClient();
    return resumeWorkflow({
      workflowRunId: executionId,
      spaceId: this.spaceId,
      signal: this.taskAbortController.signal,
      logger: this.loggerMock,
      config: this.configMock,
      fakeRequest: this.fakeKibanaRequest,
      dependencies: this.dependencies,
      workflowsExecutionEngine: this.workflowsExecutionEngineMock,
      internalResumeWorkflowExecution: this.internalResumeWorkflowExecutionMock,
      workflowExecutionRepository: this.workflowExecutionRepository,
      stepExecutionRepository: this.stepExecutionRepository,
    });
  }

  private cleanup() {
    jest.clearAllMocks();
    this.workflowExecutionRepositoryMock.workflowExecutions.clear();
    this.stepExecutionRepositoryMock.stepExecutions.clear();
    this.executionsIoClient.clear();
  }
}
