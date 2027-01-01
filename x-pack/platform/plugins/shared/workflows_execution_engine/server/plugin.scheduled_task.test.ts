/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { coreMock, elasticsearchServiceMock, httpServerMock } from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { TaskStatus } from '@kbn/task-manager-plugin/server';
import type { ConcreteTaskInstance, TaskRegisterDefinition } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { ExecutionStatus } from '@kbn/workflows';
import { computeDefinitionBinding } from '@kbn/workflows/server';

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
  drainQueuedConcurrencyGroups: jest.fn().mockResolvedValue(undefined),
  maybeDrainConcurrencyQueueBeforeEnqueue: jest.fn().mockResolvedValue(undefined),
}));

const mockCheckConcurrency = jest.fn().mockResolvedValue(true);
const mockEvaluateConcurrencyKey = jest.fn().mockReturnValue('group-1');
const mockGetAdmissionOverflow = jest.fn().mockResolvedValue(undefined);
jest.mock('./concurrency/concurrency_manager', () => ({
  ConcurrencyManager: jest.fn().mockImplementation(() => ({
    checkConcurrency: (...args: unknown[]) => mockCheckConcurrency(...args),
    evaluateConcurrencyKey: (...args: unknown[]) => mockEvaluateConcurrencyKey(...args),
    getAdmissionOverflow: (...args: unknown[]) => mockGetAdmissionOverflow(...args),
  })),
}));
jest.mock('./concurrency/concurrency_group_lock', () => ({
  setConcurrencyGroupLock: jest.fn(),
  getConcurrencyGroupLock: jest.fn(),
  withConcurrencyGroupLock: (
    _lock: unknown,
    _spaceId: string,
    _key: string | null | undefined,
    fn: () => Promise<unknown>
  ) => fn(),
  getConcurrencyGroupWriteRefresh: () => 'wait_for',
}));

const mockDiscardUnstartedExecution = jest.fn().mockResolvedValue(undefined);
const mockCountQuotaUsage = jest.fn();
const mockCreateWorkflowExecution = jest.fn().mockResolvedValue(undefined);
const mockGetWorkflowExecutionById = jest.fn().mockResolvedValue(null);
jest.mock('./repositories/workflow_execution_repository', () => ({
  WorkflowExecutionRepository: jest.fn().mockImplementation(() => ({
    countQuotaUsage: mockCountQuotaUsage,
    createWorkflowExecution: mockCreateWorkflowExecution,
    discardUnstartedExecution: mockDiscardUnstartedExecution,
    getWorkflowExecutionById: mockGetWorkflowExecutionById,
  })),
}));

import { handleConcurrencyBlockedExecution } from './concurrency/maybe_schedule_dormant_queued_run';
import { UNKNOWN_EXECUTION_IDENTITY } from './lib/execution_identity';
import { getAuthenticatedUser } from './lib/get_user';
import { WorkflowsExecutionEnginePlugin } from './plugin';
import { WORKFLOW_SCHEDULED_TASK_TYPE } from './workflow_task_manager/types';

describe('workflow:scheduled task runner', () => {
  const workflowId = 'missing-workflow';
  const spaceId = 'default';
  const taskState = {
    lastRunAt: null,
    lastRunStatus: null,
    lastRunError: null,
  };

  let taskDefinitions: Record<string, TaskRegisterDefinition>;
  let initializerContext: ReturnType<typeof coreMock.createPluginInitializerContext>;
  let plugin: WorkflowsExecutionEnginePlugin;
  let coreStart: ReturnType<typeof coreMock.createStart>;
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  let ownerCredentials: ReturnType<typeof taskManagerMock.createCredentialClient>;
  let security: ReturnType<typeof securityMock.createStart>;

  const boundYaml = 'name: test';

  const createTaskInstance = (
    params: Record<string, unknown> = {
      definitionHash: computeDefinitionBinding({ yaml: boundYaml }),
    }
  ): ConcreteTaskInstance =>
    ({
      id: `workflow:${workflowId}:scheduled`,
      taskType: WORKFLOW_SCHEDULED_TASK_TYPE,
      params: { workflowId, spaceId, triggerType: 'scheduled', ...params },
      state: taskState,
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
    plugin = new WorkflowsExecutionEnginePlugin(initializerContext);
    const coreSetup = coreMock.createSetup();
    coreStart = coreMock.createStart();
    taskManager = taskManagerMock.createStart();
    security = securityMock.createStart();
    coreSetup.getStartServices.mockResolvedValue([
      coreStart,
      {
        taskManager,
        security,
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

    ownerCredentials = taskManagerMock.createCredentialClient();
    const engineSetup = plugin.setup(coreSetup as never, {
      taskManager: taskManagerSetup,
      cloud: {} as never,
      workflowsExtensions: { registerConnectorAdapter: jest.fn() } as never,
    });
    engineSetup.registerOwnerCredentialClient(ownerCredentials);

    plugin.start(coreStart, {
      taskManager: taskManagerMock.createStart(),
      actions: {} as never,
      cloud: {} as never,
      workflowsExtensions: {} as never,
      licensing: licensingMock.createStart(),
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetWorkflow.mockResolvedValue(null);
    mockCheckAndSkipIfExistingScheduledExecution.mockResolvedValue({ skipped: false });
    mockCheckConcurrency.mockResolvedValue(true);
    mockEvaluateConcurrencyKey.mockReturnValue('group-1');
    mockGetAdmissionOverflow.mockResolvedValue(undefined);
    mockCreateWorkflowExecution.mockResolvedValue(undefined);
    mockGetWorkflowExecutionById.mockResolvedValue(null);
    mockRunWorkflow.mockResolvedValue(undefined);
  });

  it('requests task deletion when the workflow document is missing', async () => {
    setupPlugin();
    const logger = initializerContext.logger.get();
    const errorSpy = jest.spyOn(logger, 'error');

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    const result = await runner.run();

    expect(result).toEqual({
      state: taskState,
      shouldDeleteTask: true,
    });
    expect(mockGetWorkflow).toHaveBeenCalledWith(workflowId, spaceId, {
      includeGlobal: true,
      signal: expect.any(AbortSignal),
    });
    expect(mockCheckAndSkipIfExistingScheduledExecution).not.toHaveBeenCalled();
    expect(mockRunWorkflow).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(
      `Workflow ${workflowId} not found in space ${spaceId}; removing orphaned scheduled task`
    );
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'queued_deleted',
    });
  });

  it('skips the run without deleting the task when the workflow document is disabled', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: false,
      yaml: 'name: test',
      definition: {
        name: 'test',
        enabled: false,
        triggers: [{ type: 'scheduled' }],
        steps: [],
      },
    });
    const logger = initializerContext.logger.get();
    const warnSpy = jest.spyOn(logger, 'warn');

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    const result = await runner.run();

    expect(result).toEqual({
      state: taskState,
    });
    expect(mockGetWorkflow).toHaveBeenCalledWith(workflowId, spaceId, {
      includeGlobal: true,
      signal: expect.any(AbortSignal),
    });
    expect(mockCheckAndSkipIfExistingScheduledExecution).not.toHaveBeenCalled();
    expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
    expect(mockRunWorkflow).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      `Workflow ${workflowId} is disabled in space ${spaceId}; skipping leftover scheduled run`
    );
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'skipped',
    });
  });

  describe('Owner schedules', () => {
    const owner = { username: 'alice', realm: 'native', profile_uid: 'u_alice' };
    const ownerRequest = httpServerMock.createKibanaRequest();
    const workflow = {
      id: workflowId,
      workflowUid: 'uid',
      spaceId,
      enabled: true,
      yaml: boundYaml,
      definition: {
        name: 'test',
        triggers: [{ type: 'scheduled' }],
        settings: { run_as: 'owner' },
        steps: [],
      },
      owner_id: owner.profile_uid,
      access_control: { access_mode: 'private', entries: [] },
      run_as_owner: owner,
      run_as_activation_id: 'current',
    };
    const effectiveIdentity = {
      type: 'user',
      mode: 'owner',
      profileUid: owner.profile_uid,
      username: owner.username,
      realm: owner.realm,
      activationId: 'current',
    };
    const authenticate = jest.fn();
    const atSpace = jest.fn();
    const setCustomTaskRunEventFields = jest.fn();
    const tick = (
      params = {},
      fakeRequest?: KibanaRequest,
      signal = new AbortController().signal
    ) =>
      taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]
        .createTaskRunner(
          taskManagerMock.createRunContext({
            taskInstance: createTaskInstance({
              definitionHash: computeDefinitionBinding(workflow),
              workflowUid: 'uid',
              activationId: 'current',
              ...params,
            }),
            fakeRequest,
            signal,
            setCustomTaskRunEventFields,
          })
        )
        .run();

    beforeEach(() => {
      setupPlugin();
      mockGetWorkflow.mockResolvedValue(workflow);
      ownerCredentials.withRequest.mockImplementation(async (_id, _expected, cb) =>
        cb(ownerRequest)
      );
      coreStart.userProfile.bulkGet.mockResolvedValue([
        { uid: owner.profile_uid, enabled: true, user: { username: owner.username }, data: {} },
      ]);
      atSpace.mockResolvedValue({ hasPrivilegeUids: [owner.profile_uid] });
      security.authz.checkUserProfilesPrivileges.mockReturnValue({ atSpace });
      const scoped = elasticsearchServiceMock.createScopedClusterClient();
      authenticate.mockResolvedValue({ username: owner.username, enabled: true });
      scoped.asCurrentUser.security.authenticate.mockImplementation(authenticate);
      jest.spyOn(coreStart.elasticsearch.client, 'asScoped').mockReturnValue(scoped);
    });

    it('does not record a failed Owner execution if cancelled during profile resolution', async () => {
      const controller = new AbortController();
      const started = Promise.withResolvers<void>();
      const check = Promise.withResolvers<{ hasPrivilegeUids: string[] }>();
      atSpace.mockImplementationOnce(() => {
        started.resolve();
        return check.promise;
      });
      const result = tick({}, undefined, controller.signal);
      await started.promise;
      controller.abort();
      await expect(result).rejects.toThrow('aborted');
      check.resolve({ hasPrivilegeUids: [owner.profile_uid] });
      await new Promise((resolve) => setImmediate(resolve));
      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
      expect(ownerCredentials.withRequest).not.toHaveBeenCalled();
    });

    it('logs the underlying scheduled Owner error and passes cancellation through to ES', async () => {
      const warn = jest.spyOn(initializerContext.logger.get(), 'warn');
      authenticate.mockRejectedValueOnce(new Error('lookup offline'));
      await tick();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('lookup offline'));
      expect(authenticate).toHaveBeenCalledWith({}, { signal: expect.any(AbortSignal) });
      expect(mockCreateWorkflowExecution.mock.calls[0][0].error.message).not.toContain(
        'lookup offline'
      );
    });

    it('authenticates every tick and records the owner separately from the schedule', async () => {
      await tick();
      await tick({}, httpServerMock.createKibanaRequest());
      expect(ownerCredentials.withRequest).toHaveBeenCalledTimes(2);
      expect(ownerCredentials.withRequest).toHaveBeenCalledWith(
        'uid:current',
        {
          params: { workflowUid: 'uid', spaceId, activationId: 'current', owner },
        },
        expect.any(Function)
      );
      expect(authenticate).toHaveBeenCalledTimes(2);
      expect(coreStart.elasticsearch.client.asScoped).toHaveBeenCalledWith(ownerRequest);
      expect(getAuthenticatedUser).not.toHaveBeenCalled();
      const [execution] = mockCreateWorkflowExecution.mock.calls[0];
      expect(execution).toMatchObject({
        workflowUid: 'uid',
        triggeredBy: 'scheduled',
        status: ExecutionStatus.PENDING,
        effectiveIdentity,
        admittedProfileUid: owner.profile_uid,
      });
      expect(execution).not.toHaveProperty('executedBy');
      expect(execution).not.toHaveProperty('executedByUser');
      expect(mockRunWorkflow.mock.calls[0][0].fakeRequest).toBe(ownerRequest);
      expect(mockRunWorkflow.mock.calls[1][0].fakeRequest).toBe(ownerRequest);
    });

    it.each([
      { activationId: 'previous' },
      { workflowUid: 'purged' },
      { activationId: undefined },
      { definitionHash: undefined },
      { definitionHash: computeDefinitionBinding({ yaml: 'settings: { run_as: kibana/runner }' }) },
    ])('skips stale or incomplete bindings before reading the owner: %j', async (params) => {
      await tick(params);
      expect(setCustomTaskRunEventFields).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'skipped' })
      );
      expect(ownerCredentials.withRequest).not.toHaveBeenCalled();
      expect(atSpace).not.toHaveBeenCalled();
      expect(mockCheckAndSkipIfExistingScheduledExecution).not.toHaveBeenCalled();
      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
    });

    it('skips a leftover keyless task after switching to a keyed mode', async () => {
      mockGetWorkflow.mockResolvedValue({
        ...workflow,
        yaml: 'settings: { run_as: kibana/runner }',
        definition: { ...workflow.definition, settings: { run_as: 'kibana/runner' } },
        run_as_activation_id: undefined,
      });
      await tick();
      expect(setCustomTaskRunEventFields).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'skipped' })
      );
      expect(ownerCredentials.withRequest).not.toHaveBeenCalled();
      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
    });

    it.each(['revoked', 'privileges'])(
      'records a failed tick on lost access: %s',
      async (reason) => {
        if (reason === 'revoked') authenticate.mockRejectedValueOnce({ statusCode: 401 });
        else atSpace.mockResolvedValueOnce({ hasPrivilegeUids: [] });
        await tick();
        expect(mockCheckAndSkipIfExistingScheduledExecution.mock.calls[0][6]).toMatchObject({
          createSkippedForInFlightDuplicates: false,
          effectiveIdentity,
        });
        expect(mockCreateWorkflowExecution.mock.calls[0][0]).toMatchObject({
          status: ExecutionStatus.FAILED,
          finishedAt: expect.any(String),
          triggeredBy: 'scheduled',
          effectiveIdentity,
          error: {
            type: 'OwnerExecutionError',
            message: expect.stringContaining(reason === 'revoked' ? 'repair' : 'access'),
          },
        });
        expect(setCustomTaskRunEventFields).toHaveBeenCalledWith(
          expect.objectContaining({ outcome: 'failed' })
        );
        expect(mockRunWorkflow).not.toHaveBeenCalled();
      }
    );
  });

  it.each([
    { mode: 'initiator', keyed: true, stale: false },
    { mode: 'initiator', keyed: false, stale: true },
  ])(
    'records failure for an invalid $mode schedule (keyed: $keyed, stale: $stale)',
    async ({ mode, keyed, stale }) => {
      setupPlugin();
      mockGetWorkflow.mockResolvedValue({
        id: workflowId,
        enabled: true,
        yaml: boundYaml,
        definition: { triggers: [{ type: 'scheduled' }], settings: { run_as: mode } },
      });
      const setCustomTaskRunEventFields = jest.fn();
      const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE].createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: createTaskInstance(stale ? { definitionHash: 'old' } : undefined),
          fakeRequest: keyed ? ({} as KibanaRequest) : undefined,
          setCustomTaskRunEventFields,
        })
      );

      await runner.run();
      expect(setCustomTaskRunEventFields).toHaveBeenCalledWith(
        expect.objectContaining({ workflow_id: workflowId, outcome: 'failed' })
      );
      expect(mockCheckAndSkipIfExistingScheduledExecution.mock.calls[0][6]).toMatchObject({
        createSkippedForInFlightDuplicates: false,
      });
      expect(getAuthenticatedUser).not.toHaveBeenCalled();
      const [[execution]] = mockCreateWorkflowExecution.mock.calls;
      expect(execution).toMatchObject({
        status: ExecutionStatus.FAILED,
        finishedAt: expect.any(String),
        triggeredBy: 'scheduled',
        error: {
          type: 'InitiatorExecutionError',
          message: expect.stringContaining('Choose Owner or a service account'),
        },
      });
      expect(execution).not.toHaveProperty('executedBy');
      expect(execution).not.toHaveProperty('effectiveIdentity');
      expect(mockRunWorkflow).not.toHaveBeenCalled();
    }
  );

  it('rejects a scheduled bound execution if deletion wins during its write', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      yaml: 'name: test',
      definition: {
        name: 'test',
        enabled: true,
        triggers: [{ type: 'scheduled' }],
        steps: [],
        settings: { run_as: 'account' },
      },
    });
    mockCreateWorkflowExecution.mockImplementationOnce(async (_execution, options) => {
      expect(options.refresh).toBe('wait_for');
      mockIsWorkflowEnabledRealtime.mockResolvedValueOnce(false);
    });
    const definition = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE];
    const runner = definition.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: {} as KibanaRequest,
      })
    );
    await expect(runner.run()).rejects.toThrow('Workflow is disabled');
    expect(mockDiscardUnstartedExecution).toHaveBeenCalledWith(expect.any(String), spaceId);
    expect(mockRunWorkflow).not.toHaveBeenCalled();
  });

  it('stamps skipped when dedupe check skips the scheduled run', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      yaml: boundYaml,
      definition: { triggers: [{ type: 'scheduled' }] },
    });
    mockCheckAndSkipIfExistingScheduledExecution.mockResolvedValue({
      skipped: true,
      workflowExecutionId: 'skipped-exec-1',
    });

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    await runner.run();

    expect(mockCheckAndSkipIfExistingScheduledExecution).toHaveBeenCalled();
    expect(mockRunWorkflow).not.toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: 'skipped-exec-1',
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'skipped',
    });
  });

  it('stamps skipped when concurrency drop marks execution skipped', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      yaml: 'name: test',
      definition: {
        name: 'test',
        enabled: true,
        triggers: [{ type: 'scheduled' }],
        steps: [],
        settings: { concurrency: { key: 'g1', strategy: 'drop', max: 1 } },
      },
    });
    mockCheckConcurrency.mockResolvedValue(false);
    mockCreateWorkflowExecution.mockImplementation(async (execution: { id: string }) => {
      mockGetWorkflowExecutionById.mockResolvedValue({
        id: execution.id,
        workflowId,
        spaceId,
        status: ExecutionStatus.SKIPPED,
      });
    });

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    await runner.run();

    expect(mockRunWorkflow).not.toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: expect.any(String),
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'skipped',
    });
  });

  it('writes a run for a full concurrency group as skipped without a refresh', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      yaml: 'name: test',
      definition: {
        name: 'test',
        enabled: true,
        triggers: [{ type: 'scheduled' }],
        steps: [],
        settings: { concurrency: { key: 'g1', strategy: 'drop', max: 1 } },
      },
    });
    mockGetAdmissionOverflow.mockResolvedValue({
      status: ExecutionStatus.SKIPPED,
      cancelRequested: true,
      cancellationReason: 'Dropped due to concurrency limit (max: 1)',
      cancelledAt: '2026-01-01T00:00:00.000Z',
      cancelledBy: 'system',
    });
    mockCreateWorkflowExecution.mockImplementation(async (execution: { id: string }) => {
      mockGetWorkflowExecutionById.mockResolvedValue({
        id: execution.id,
        workflowId,
        spaceId,
        status: ExecutionStatus.SKIPPED,
      });
    });

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    await runner.run();

    expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ExecutionStatus.SKIPPED,
        cancellationReason: 'Dropped due to concurrency limit (max: 1)',
      }),
      { refresh: false }
    );
    expect(mockCheckConcurrency).not.toHaveBeenCalled();
    expect(mockRunWorkflow).not.toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: expect.any(String),
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'skipped',
    });
  });

  it('writes a run that has to wait once, as queued, and hands it over for promotion', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      yaml: 'name: test',
      definition: {
        name: 'test',
        enabled: true,
        triggers: [{ type: 'scheduled' }],
        steps: [],
        settings: { concurrency: { key: 'g1', strategy: 'queue', max: 1 } },
      },
    });
    mockGetAdmissionOverflow.mockResolvedValue({ status: ExecutionStatus.QUEUED });

    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: {} as KibanaRequest,
      })
    );

    await runner.run();

    expect(mockCreateWorkflowExecution).toHaveBeenCalledTimes(1);
    const [execution, options] = mockCreateWorkflowExecution.mock.calls[0];
    expect(execution.status).toBe(ExecutionStatus.QUEUED);
    expect(options).toEqual({ refresh: 'wait_for' });
    expect(mockCheckConcurrency).not.toHaveBeenCalled();
    expect(mockRunWorkflow).not.toHaveBeenCalled();
    expect(handleConcurrencyBlockedExecution).toHaveBeenCalledWith(
      expect.objectContaining({ workflowExecutionId: execution.id, spaceId })
    );
  });

  it('stamps completed on happy-path scheduled run', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      yaml: 'name: test',
      definition: {
        name: 'test',
        enabled: true,
        triggers: [{ type: 'scheduled' }],
        steps: [],
      },
    });
    mockCreateWorkflowExecution.mockImplementation(async (execution: { id: string }) => {
      mockGetWorkflowExecutionById.mockResolvedValue({
        id: execution.id,
        workflowId,
        spaceId,
        status: ExecutionStatus.COMPLETED,
      });
    });

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    await runner.run();

    expect(mockRunWorkflow).toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: expect.any(String),
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'completed',
    });
  });

  describe('a private workflow', () => {
    const runPrivate = async (profileId: string | null) => {
      setupPlugin();
      mockGetWorkflow.mockResolvedValue({
        id: workflowId,
        enabled: true,
        yaml: boundYaml,
        owner_id: 'u_alice',
        access_control: { access_mode: 'private', entries: [] },
        definition: { name: 'test', enabled: true, triggers: [{ type: 'scheduled' }], steps: [] },
      });
      coreStart.userProfile.getCurrentProfileId.mockResolvedValue(profileId);
      const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: createTaskInstance(),
          fakeRequest: {} as KibanaRequest,
        })
      );
      return runner.run();
    };

    it('admits the run and persists admittedProfileUid for a private scheduled workflow', async () => {
      await runPrivate('u_alice');

      expect(mockCreateWorkflowExecution).toHaveBeenCalledTimes(1);
      expect(mockCreateWorkflowExecution.mock.calls[0][0]).toMatchObject({
        admittedProfileUid: 'u_alice',
      });
    });

    it('skips the run when the saved key resolves no profile with access', async () => {
      const result = await runPrivate('u_bob');

      expect(result).toEqual({ state: taskState });
      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
    });
  });

  describe('task hash and the saved definition', () => {
    const runWith = async (
      taskParams: Record<string, unknown>,
      storedYaml: string = boundYaml,
      workflowFields: Record<string, unknown> = {}
    ) => {
      setupPlugin();
      mockGetWorkflow.mockResolvedValue({
        id: workflowId,
        enabled: true,
        yaml: storedYaml,
        definition: { name: 'test', enabled: true, triggers: [{ type: 'scheduled' }], steps: [] },
        ...workflowFields,
      });
      const logger = initializerContext.logger.get();
      const warnSpy = jest.spyOn(logger, 'warn');
      const setCustomTaskRunEventFields = jest.fn();
      const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: createTaskInstance(taskParams),
          fakeRequest: {} as KibanaRequest,
          setCustomTaskRunEventFields,
        })
      );
      const result = await runner.run();
      return { result, warnSpy, setCustomTaskRunEventFields };
    };

    const expectSkipped = ({
      result,
      warnSpy,
      setCustomTaskRunEventFields,
    }: Awaited<ReturnType<typeof runWith>>) => {
      expect(result).toEqual({ state: taskState });
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('does not match the saved definition')
      );
      expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
        workflow_id: workflowId,
        space_id: spaceId,
        outcome: 'skipped',
      });
      expect(mockCheckAndSkipIfExistingScheduledExecution).not.toHaveBeenCalled();
      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
      expect(mockRunWorkflow).not.toHaveBeenCalled();
    };

    it('skips the run when the stored yaml changed after the task was created', async () => {
      expectSkipped(
        await runWith(
          { definitionHash: computeDefinitionBinding({ yaml: boundYaml }) },
          'name: test\n# changed after the task was created'
        )
      );
    });

    it('runs a task that has no definition hash, as before', async () => {
      mockCreateWorkflowExecution.mockImplementation(async (execution: { id: string }) => {
        mockGetWorkflowExecutionById.mockResolvedValue({
          id: execution.id,
          workflowId,
          spaceId,
          status: ExecutionStatus.COMPLETED,
        });
      });

      const { warnSpy, setCustomTaskRunEventFields } = await runWith({
        definitionHash: undefined,
      });

      expect(mockRunWorkflow).toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalledWith(
        expect.stringContaining('does not match the saved definition')
      );
      expect(setCustomTaskRunEventFields).not.toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'skipped' })
      );
    });

    it('records a skipped scheduled run without starting steps when its quota is full', async () => {
      mockCountQuotaUsage.mockResolvedValueOnce([1]);
      mockCreateWorkflowExecution.mockImplementationOnce(async (execution) => {
        mockGetWorkflowExecutionById.mockResolvedValue(execution);
      });

      const { setCustomTaskRunEventFields } = await runWith(
        { definitionHash: computeDefinitionBinding({ yaml: boundYaml }) },
        boundYaml,
        {
          definition: {
            triggers: [{ type: 'scheduled', quota: { max: 1, window: '1d' } }],
            steps: [{ name: 'log', type: 'console', with: { message: 'test' } }],
            settings: { concurrency: { key: 'group-1', strategy: 'cancel-in-progress', max: 1 } },
          },
        }
      );

      expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({ workflowId, status: ExecutionStatus.SKIPPED }),
        { refresh: false }
      );
      expect(mockCheckConcurrency).not.toHaveBeenCalled();
      expect(mockRunWorkflow).not.toHaveBeenCalled();
      expect(setCustomTaskRunEventFields).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'skipped', workflow_execution_id: expect.any(String) })
      );
    });

    it('skips the run when the task hash is for some other yaml', async () => {
      expectSkipped(
        await runWith({ definitionHash: computeDefinitionBinding({ yaml: 'name: other' }) })
      );
    });

    describe('for a workflow without a scheduled trigger', () => {
      const expectSkippedForMissingTrigger = ({
        result,
        warnSpy,
        setCustomTaskRunEventFields,
      }: Awaited<ReturnType<typeof runWith>>) => {
        expect(result).toEqual({ state: taskState });
        expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('no scheduled trigger'));
        expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
          workflow_id: workflowId,
          space_id: spaceId,
          outcome: 'skipped',
        });
        expect(mockCheckAndSkipIfExistingScheduledExecution).not.toHaveBeenCalled();
        expect(mockRunWorkflow).not.toHaveBeenCalled();
      };

      it('skips the run when the triggers no longer include a scheduled one', async () => {
        expectSkippedForMissingTrigger(
          await runWith(
            { definitionHash: computeDefinitionBinding({ yaml: boundYaml }) },
            boundYaml,
            {
              definition: {
                name: 'test',
                enabled: true,
                triggers: [{ type: 'manual' }],
                steps: [],
              },
            }
          )
        );
      });

      it('skips a task that has no definition hash too', async () => {
        expectSkippedForMissingTrigger(
          await runWith({ definitionHash: undefined }, boundYaml, {
            definition: { name: 'test', enabled: true, triggers: [], steps: [] },
          })
        );
      });

      it('skips the run when the workflow has no valid definition', async () => {
        expectSkippedForMissingTrigger(
          await runWith({ definitionHash: undefined }, boundYaml, { definition: null })
        );
      });
    });

    describe('for a managed workflow', () => {
      const managed = {
        managed: true,
        originManagedWorkflowId: 'origin',
        managedTemplateValues: { recipient: 'World' },
      };
      const boundToManaged = {
        definitionHash: computeDefinitionBinding({ ...managed, yaml: boundYaml }),
      };

      it('goes on with the run after registered code upgraded the yaml', async () => {
        const { warnSpy } = await runWith(
          boundToManaged,
          'name: test\n# upgraded by registered code',
          managed
        );

        expect(mockCheckAndSkipIfExistingScheduledExecution).toHaveBeenCalled();
        expect(warnSpy).not.toHaveBeenCalledWith(
          expect.stringContaining('does not match the saved definition')
        );
      });

      it('skips the run when the template values changed after the task was created', async () => {
        expectSkipped(
          await runWith(boundToManaged, boundYaml, {
            ...managed,
            managedTemplateValues: { recipient: 'Someone else' },
          })
        );
      });
    });
  });

  it('stamps the scheduled run event with the task runAt so a retry of the same slot keeps it', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      yaml: 'name: test',
      definition: {
        name: 'test',
        enabled: true,
        triggers: [{ type: 'scheduled' }],
        steps: [],
      },
    });
    mockCreateWorkflowExecution.mockImplementation(async (execution: { id: string }) => {
      mockGetWorkflowExecutionById.mockResolvedValue({
        id: execution.id,
        workflowId,
        spaceId,
        status: ExecutionStatus.COMPLETED,
      });
    });

    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields: jest.fn(),
      })
    );

    await runner.run();

    expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        context: expect.objectContaining({
          event: expect.objectContaining({ scheduledFor: '2024-01-01T10:00:00.000Z' }),
        }),
      }),
      expect.anything()
    );
  });

  it('stamps failed with workflow_execution_id when run fails after create', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      yaml: 'name: test',
      definition: {
        name: 'test',
        enabled: true,
        triggers: [{ type: 'scheduled' }],
        steps: [],
      },
    });
    let createdId: string | undefined;
    mockCreateWorkflowExecution.mockImplementation(async (execution: { id: string }) => {
      createdId = execution.id;
    });
    mockRunWorkflow.mockRejectedValue(new Error('run failed'));

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    await expect(runner.run()).rejects.toThrow('run failed');
    expect(createdId).toBeDefined();
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: createdId,
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'failed',
    });
  });

  it('stamps cancelled when scheduled run completes after abort', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      yaml: 'name: test',
      definition: {
        name: 'test',
        enabled: true,
        triggers: [{ type: 'scheduled' }],
        steps: [],
      },
    });
    let createdId: string | undefined;
    mockCreateWorkflowExecution.mockImplementation(async (execution: { id: string }) => {
      createdId = execution.id;
    });

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    mockRunWorkflow.mockImplementation(async () => {
      await runner.cancel!();
    });

    await runner.run();

    expect(createdId).toBeDefined();
    expect(setCustomTaskRunEventFields).toHaveBeenLastCalledWith({
      workflow_execution_id: createdId,
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'cancelled',
    });
  });

  it('stamps cancelled when scheduled run throws after abort', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      yaml: 'name: test',
      definition: {
        name: 'test',
        enabled: true,
        triggers: [{ type: 'scheduled' }],
        steps: [],
      },
    });
    let createdId: string | undefined;
    mockCreateWorkflowExecution.mockImplementation(async (execution: { id: string }) => {
      createdId = execution.id;
    });

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    mockRunWorkflow.mockImplementation(async () => {
      await runner.cancel!();
      throw new Error('aborted mid-run');
    });

    await expect(runner.run()).rejects.toThrow('aborted mid-run');
    expect(createdId).toBeDefined();
    expect(setCustomTaskRunEventFields).toHaveBeenLastCalledWith({
      workflow_execution_id: createdId,
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'cancelled',
    });
  });

  it('stamps cancelled on cancel', async () => {
    setupPlugin();

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    await runner.cancel!();

    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'cancelled',
    });
  });

  it('completes without creating an execution when claimed without a Task Manager identity', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValueOnce({
      id: workflowId,
      enabled: true,
      yaml: 'name: test',
      definition: {
        name: 'test',
        enabled: true,
        triggers: [{ type: 'scheduled' }],
        steps: [],
      },
    });

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: undefined,
        setCustomTaskRunEventFields,
      })
    );

    await runner.run();

    expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
    expect(mockRunWorkflow).not.toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'failed',
    });
  });

  it('skips a keyless scheduled tick when the workflow is disabled even if its run_as mode is unsupported', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValueOnce({
      id: workflowId,
      enabled: false,
      yaml: 'name: test',
      definition: {
        name: 'test',
        enabled: false,
        settings: { run_as: 'owner' },
        triggers: [{ type: 'scheduled' }],
        steps: [],
      },
    });

    const taskInstance = createTaskInstance();
    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance,
        fakeRequest: undefined,
        setCustomTaskRunEventFields,
      })
    );

    const result = await runner.run();

    expect(result).toEqual({ state: taskInstance.state });
    expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'skipped',
    });
  });

  it('deletes an orphaned keyless scheduled task when the workflow is missing', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValueOnce(null);

    const taskInstance = createTaskInstance();
    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance,
        fakeRequest: undefined,
        setCustomTaskRunEventFields,
      })
    );

    const result = await runner.run();

    expect(result).toEqual({ state: taskInstance.state, shouldDeleteTask: true });
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'queued_deleted',
    });
  });

  it('persists a failed execution and does not run when no identity is resolved', async () => {
    setupPlugin();
    (getAuthenticatedUser as jest.Mock).mockResolvedValueOnce(undefined);
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      yaml: 'name: test',
      definition: {
        name: 'test',
        enabled: true,
        triggers: [{ type: 'scheduled' }],
        steps: [],
      },
    });

    const setCustomTaskRunEventFields = jest.fn();
    const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
      taskManagerMock.createRunContext({
        taskInstance: createTaskInstance(),
        fakeRequest: {} as KibanaRequest,
        setCustomTaskRunEventFields,
      })
    );

    await runner.run();

    expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ExecutionStatus.FAILED,
        executedBy: UNKNOWN_EXECUTION_IDENTITY,
      }),
      { refresh: 'wait_for' }
    );
    expect(mockRunWorkflow).not.toHaveBeenCalled();
    expect(setCustomTaskRunEventFields).toHaveBeenCalledWith({
      workflow_execution_id: expect.any(String),
      workflow_id: workflowId,
      space_id: spaceId,
      outcome: 'failed',
    });
  });
});
