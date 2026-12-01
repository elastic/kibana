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
import { computeScheduleFingerprint } from '@kbn/workflows/server';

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
  const { computeScheduleFingerprint: fingerprintOf } = jest.requireActual('@kbn/workflows/server');
  return {
    ...actual,
    WorkflowRepository: jest.fn().mockImplementation(() => ({
      // Most tests describe a workflow saved together with its revision, so it gets the
      // fingerprint of its own yaml unless a test sets one on purpose.
      getWorkflow: async (...args: unknown[]) => {
        const workflow = await mockGetWorkflow(...args);
        return workflow?.scheduledRevision && !('scheduledDefinitionHash' in workflow)
          ? { ...workflow, scheduledDefinitionHash: fingerprintOf(workflow.yaml ?? '') }
          : workflow;
      },
      isWorkflowEnabledRealtime: mockIsWorkflowEnabledRealtime,
    })),
  };
});

jest.mock('./lib/get_api_key_creation', () => ({ getApiKeyCreation: jest.fn() }));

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

const mockCheckConcurrency = jest.fn().mockResolvedValue(true);
const mockEvaluateConcurrencyKey = jest.fn().mockReturnValue('group-1');
jest.mock('./concurrency/concurrency_manager', () => ({
  ConcurrencyManager: jest.fn().mockImplementation(() => ({
    checkConcurrency: (...args: unknown[]) => mockCheckConcurrency(...args),
    evaluateConcurrencyKey: (...args: unknown[]) => mockEvaluateConcurrencyKey(...args),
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

import { UNKNOWN_EXECUTION_IDENTITY } from './lib/execution_identity';
import { getApiKeyCreation } from './lib/get_api_key_creation';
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

  const createTaskInstance = (): ConcreteTaskInstance =>
    ({
      id: `workflow:${workflowId}:scheduled`,
      taskType: WORKFLOW_SCHEDULED_TASK_TYPE,
      params: {
        workflowId,
        spaceId,
        triggerType: 'scheduled',
        scheduledRevision: 'saved-revision',
      },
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

    plugin.setup(coreSetup as never, {
      taskManager: taskManagerSetup,
      cloud: {} as never,
      workflowsExtensions: { registerConnectorAdapter: jest.fn() } as never,
    });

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

  it('rejects a scheduled bound execution if deletion wins during its write', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      valid: true,
      scheduledRevision: 'saved-revision',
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
      valid: true,
      scheduledRevision: 'saved-revision',
      yaml: 'name: test',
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

  it.each(['previous-revision', undefined])(
    'skips a scheduled task with revision %s when the workflow has a different revision',
    async (scheduledRevision) => {
      setupPlugin();
      mockGetWorkflow.mockResolvedValue({
        id: workflowId,
        enabled: true,
        valid: true,
        yaml: 'name: changed',
        scheduledRevision: 'new-revision',
        definition: { name: 'changed', triggers: [{ type: 'scheduled' }], steps: [] },
      });
      const taskInstance = createTaskInstance();
      taskInstance.params.scheduledRevision = scheduledRevision;
      const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance,
          fakeRequest: {} as KibanaRequest,
        })
      );

      await runner.run();

      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
      expect(mockRunWorkflow).not.toHaveBeenCalled();
    }
  );

  describe('a definition changed by a writer that does not know about fingerprints', () => {
    // An older Kibana node changes the yaml but keeps the stored revision and fingerprint.
    it.each([
      ['a fingerprint of the yaml that was saved', computeScheduleFingerprint('name: saved')],
      ['no fingerprint', undefined],
    ])('skips a task whose revision matches but the document has %s', async (_name, hash) => {
      setupPlugin();
      mockGetWorkflow.mockResolvedValue({
        id: workflowId,
        enabled: true,
        valid: true,
        yaml: 'name: changed by an older node',
        scheduledRevision: 'saved-revision',
        scheduledDefinitionHash: hash,
        definition: { name: 'changed', triggers: [{ type: 'scheduled' }], steps: [] },
      });
      const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
        taskManagerMock.createRunContext({
          taskInstance: createTaskInstance(),
          fakeRequest: {} as KibanaRequest,
        })
      );

      await runner.run();

      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
      expect(mockRunWorkflow).not.toHaveBeenCalled();
    });
  });

  describe('logging a schedule that keeps being skipped', () => {
    // A workflow on a one minute schedule would otherwise log a warning every minute until
    // someone saves it. The skipped outcome is still recorded on every run.
    it('warns once per workflow, and again after the workflow has run', async () => {
      setupPlugin();
      const logger = initializerContext.logger.get();
      const warn = jest.spyOn(logger, 'warn');
      const debug = jest.spyOn(logger, 'debug');
      const skippedMessage = expect.stringContaining('Skipping scheduled workflow');
      mockCreateWorkflowExecution.mockImplementation(async (execution: { id: string }) => {
        mockGetWorkflowExecutionById.mockResolvedValue({
          id: execution.id,
          workflowId,
          spaceId,
          status: ExecutionStatus.COMPLETED,
        });
      });
      const bound = {
        id: workflowId,
        enabled: true,
        valid: true,
        yaml: 'name: test',
        scheduledRevision: 'saved-revision',
        definition: { name: 'test', triggers: [{ type: 'scheduled' }], steps: [] },
      };
      const run = async (workflow: typeof bound) => {
        mockGetWorkflow.mockResolvedValue(workflow);
        const setCustomTaskRunEventFields = jest.fn();
        await taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
          taskManagerMock.createRunContext({
            taskInstance: createTaskInstance(),
            fakeRequest: {} as KibanaRequest,
            setCustomTaskRunEventFields,
          })
        ).run();
        return setCustomTaskRunEventFields;
      };
      const stale = { ...bound, scheduledRevision: 'newer-revision' };
      const skippedWarnings = () =>
        warn.mock.calls.filter(([message]) => String(message).includes('Skipping scheduled'));

      const firstSkip = await run(stale);
      await run(stale);

      expect(skippedWarnings()).toHaveLength(1);
      expect(debug).toHaveBeenCalledWith(skippedMessage);
      // Every skipped run is still recorded.
      expect(firstSkip).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'skipped' }));

      await run(bound);
      await run(stale);

      expect(skippedWarnings()).toHaveLength(2);
    });
  });

  describe('a workflow that can no longer run on a schedule', () => {
    // The task is bound to the saved revision and yaml, so only the state of the workflow decides.
    const scheduledDefinition = {
      name: 'test',
      enabled: true,
      triggers: [{ type: 'scheduled' }],
      steps: [],
    };

    it.each([
      ['is not valid', { valid: false, definition: scheduledDefinition }],
      [
        'has no scheduled trigger',
        { valid: true, definition: { ...scheduledDefinition, triggers: [{ type: 'manual' }] } },
      ],
    ])('skips a task whose workflow %s', async (_name, state) => {
      setupPlugin();
      mockGetWorkflow.mockResolvedValue({
        id: workflowId,
        enabled: true,
        yaml: 'name: test',
        scheduledRevision: 'saved-revision',
        ...state,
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

      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
      expect(mockRunWorkflow).not.toHaveBeenCalled();
      expect(setCustomTaskRunEventFields).toHaveBeenCalledWith(
        expect.objectContaining({ outcome: 'skipped' })
      );
    });
  });

  describe('schedules created before revisions existed', () => {
    // Neither the task nor the document carries a revision. Before revisions, every save of an
    // enabled scheduled workflow replaced the task key with the editor's, right after writing the
    // document. A key created after the last save, by the user who made it, therefore belongs to
    // that save. A failed refresh leaves an older key behind, which this check rejects.
    const savedAt = new Date('2024-01-01T10:00:00Z').getTime();
    const runLegacyTask = async ({
      lastUpdatedBy,
      identity,
      keyCreatedAt = savedAt + 1_000,
    }: {
      lastUpdatedBy: string | undefined;
      identity: { username: string } | undefined;
      /** `null` when Elasticsearch cannot say when the key was created. */
      keyCreatedAt?: number | null;
    }) => {
      setupPlugin();
      (getApiKeyCreation as jest.Mock).mockResolvedValue(keyCreatedAt ?? undefined);
      mockGetWorkflow.mockResolvedValue({
        id: workflowId,
        enabled: true,
        valid: true,
        yaml: 'name: test',
        lastUpdatedAt: new Date(savedAt),
        ...(lastUpdatedBy ? { lastUpdatedBy } : {}),
        definition: { name: 'test', enabled: true, triggers: [{ type: 'scheduled' }], steps: [] },
      });
      (getAuthenticatedUser as jest.Mock).mockResolvedValue(
        identity && {
          executedBy: identity.username,
          user: { name: 'n', username: identity.username },
        }
      );
      mockCreateWorkflowExecution.mockImplementation(async (execution: { id: string }) => {
        mockGetWorkflowExecutionById.mockResolvedValue({
          id: execution.id,
          workflowId,
          spaceId,
          status: ExecutionStatus.COMPLETED,
        });
      });
      const taskInstance = createTaskInstance();
      delete taskInstance.params.scheduledRevision;
      const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
        taskManagerMock.createRunContext({ taskInstance, fakeRequest: {} as KibanaRequest })
      );
      await runner.run();
    };

    afterEach(() => {
      (getAuthenticatedUser as jest.Mock).mockResolvedValue({
        executedBy: 'test-user',
        user: { name: 'Test User', username: 'test-user' },
      });
    });

    it.each([
      ['after', savedAt + 1_000],
      ['at the same instant as', savedAt],
    ])(
      'runs when the key made %s the last save belongs to the user who saved',
      async (_name, keyCreatedAt) => {
        await runLegacyTask({
          lastUpdatedBy: 'alice',
          identity: { username: 'alice' },
          keyCreatedAt,
        });

        expect(mockCreateWorkflowExecution).toHaveBeenCalled();
      }
    );

    it.each([
      ['a different user saved last', 'alice', { username: 'bob' }, undefined],
      ['no editor is recorded', undefined, { username: 'bob' }, undefined],
      ['the last editor is the system actor', 'system', { username: 'system' }, undefined],
      ['the key owner cannot be resolved', 'alice', undefined, undefined],
      // A failed refresh after the last save leaves the previous editor's key behind. A second
      // save by that same user would otherwise make the username match.
      ['the key is older than the last save', 'alice', { username: 'alice' }, savedAt - 1],
    ])('skips when %s', async (_name, lastUpdatedBy, identity, keyCreatedAt) => {
      await runLegacyTask({
        lastUpdatedBy,
        identity,
        ...(keyCreatedAt !== undefined ? { keyCreatedAt } : {}),
      });

      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
      expect(mockRunWorkflow).not.toHaveBeenCalled();
    });

    describe('looking up the key', () => {
      const legacyRunner = () => {
        setupPlugin();
        mockGetWorkflow.mockResolvedValue({
          id: workflowId,
          enabled: true,
          valid: true,
          yaml: 'name: test',
          lastUpdatedAt: new Date(savedAt),
          lastUpdatedBy: 'alice',
          definition: { name: 'test', triggers: [{ type: 'scheduled' }], steps: [] },
        });
        (getAuthenticatedUser as jest.Mock).mockResolvedValue({
          executedBy: 'alice',
          user: { name: 'n', username: 'alice' },
        });
        const taskInstance = createTaskInstance();
        delete taskInstance.params.scheduledRevision;
        const setCustomTaskRunEventFields = jest.fn();
        const runner = taskDefinitions[WORKFLOW_SCHEDULED_TASK_TYPE]!.createTaskRunner(
          taskManagerMock.createRunContext({
            taskInstance,
            fakeRequest: {} as KibanaRequest,
            setCustomTaskRunEventFields,
          })
        );
        return { runner, setCustomTaskRunEventFields };
      };

      it('cancels the lookup with the task', async () => {
        (getApiKeyCreation as jest.Mock).mockResolvedValue(savedAt + 1_000);
        const { runner } = legacyRunner();

        await runner.run();

        expect(getApiKeyCreation).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          expect.any(AbortSignal)
        );
      });

      it('fails the run instead of skipping it when the lookup fails for a reason that may pass', async () => {
        (getApiKeyCreation as jest.Mock).mockRejectedValue(new Error('connection refused'));
        const { runner, setCustomTaskRunEventFields } = legacyRunner();

        await expect(runner.run()).rejects.toThrow('connection refused');

        expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
        expect(setCustomTaskRunEventFields).toHaveBeenCalledWith(
          expect.objectContaining({ outcome: 'failed' })
        );
      });
    });

    it('skips when the age of the key cannot be established', async () => {
      // For example a Cloud key, or Elasticsearch refusing the lookup.
      await runLegacyTask({
        lastUpdatedBy: 'alice',
        identity: { username: 'alice' },
        keyCreatedAt: null,
      });

      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
    });
  });

  it('stamps skipped when concurrency drop marks execution skipped', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      valid: true,
      scheduledRevision: 'saved-revision',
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

  it('stamps completed on happy-path scheduled run', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      valid: true,
      scheduledRevision: 'saved-revision',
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

  it('stamps the scheduled run event with the task runAt so a retry of the same slot keeps it', async () => {
    setupPlugin();
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      valid: true,
      scheduledRevision: 'saved-revision',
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
      valid: true,
      scheduledRevision: 'saved-revision',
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
      valid: true,
      scheduledRevision: 'saved-revision',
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
      valid: true,
      scheduledRevision: 'saved-revision',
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

  it('persists a failed execution and does not run when no identity is resolved', async () => {
    setupPlugin();
    (getAuthenticatedUser as jest.Mock).mockResolvedValueOnce(undefined);
    mockGetWorkflow.mockResolvedValue({
      id: workflowId,
      enabled: true,
      valid: true,
      scheduledRevision: 'saved-revision',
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
