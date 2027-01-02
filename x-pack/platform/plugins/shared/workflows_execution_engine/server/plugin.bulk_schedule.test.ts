/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import {
  coreMock,
  elasticsearchServiceMock,
  httpServerMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';
import { licensingMock } from '@kbn/licensing-plugin/server/mocks';
import { securityMock } from '@kbn/security-plugin/server/mocks';
import { TaskPriority } from '@kbn/task-manager-plugin/server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import {
  type EsWorkflowExecution,
  ExecutionStatus,
  type WorkflowExecutionEngineModel,
  type WorkflowSettings,
  WorkflowsManagementApiActions,
} from '@kbn/workflows';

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
const mockCountQuotaUsage = jest.fn();
const mockCreateWorkflowExecution = jest.fn().mockResolvedValue(undefined);
const mockDiscardUnstartedExecution = jest.fn().mockResolvedValue(undefined);
const mockGetWorkflowExecutionById = jest.fn().mockResolvedValue(null);
jest.mock('./repositories/workflow_execution_repository', () => ({
  WorkflowExecutionRepository: jest.fn().mockImplementation(() => ({
    bulkCreateWorkflowExecutions: mockBulkCreateWorkflowExecutions,
    countQuotaUsage: mockCountQuotaUsage,
    createWorkflowExecution: mockCreateWorkflowExecution,
    getWorkflowExecutionById: mockGetWorkflowExecutionById,
    discardUnstartedExecution: mockDiscardUnstartedExecution,
  })),
}));

const mockGetWorkflowExecutionStates = jest.fn();
const mockGetWorkflowsSubscribedToTrigger = jest.fn();
const mockIsWorkflowEnabledRealtime = jest.fn().mockResolvedValue(true);
const mockGetWorkflow = jest.fn();
const mockIsWorkflowEnabled = jest.fn().mockResolvedValue(true);
jest.mock('@kbn/workflows', () => {
  const actual = jest.requireActual('@kbn/workflows');
  return {
    ...actual,
    WorkflowRepository: jest.fn().mockImplementation(() => ({
      getWorkflowExecutionStates: mockGetWorkflowExecutionStates,
      getWorkflowsSubscribedToTrigger: mockGetWorkflowsSubscribedToTrigger,
      isWorkflowEnabled: mockIsWorkflowEnabled,
      isWorkflowEnabledRealtime: mockIsWorkflowEnabledRealtime,
      getWorkflow: mockGetWorkflow,
    })),
  };
});

const mockConcurrencyCheckConcurrency = jest.fn();
const mockEvaluateConcurrencyKey = jest.fn();
const mockGetAdmissionOverflow = jest.fn();
jest.mock('./concurrency/concurrency_manager', () => ({
  ConcurrencyManager: jest.fn().mockImplementation(() => ({
    checkConcurrency: mockConcurrencyCheckConcurrency,
    evaluateConcurrencyKey: mockEvaluateConcurrencyKey,
    getAdmissionOverflow: mockGetAdmissionOverflow,
  })),
}));
const overflowSkip = (cancellationReason: string) => ({
  status: ExecutionStatus.SKIPPED,
  cancelRequested: true,
  cancellationReason,
  cancelledAt: '2026-01-01T00:00:00.000Z',
  cancelledBy: 'system',
});
const mockWithConcurrencyGroupLock = jest.fn(
  (
    _lock: unknown,
    _spaceId: string,
    _key: string | null | undefined,
    fn: () => Promise<unknown>,
    _options?: { contended?: boolean }
  ) => fn()
);
const mockGetConcurrencyGroupWriteRefresh = jest.fn();
jest.mock('./concurrency/concurrency_group_lock', () => ({
  setConcurrencyGroupLock: jest.fn(),
  getConcurrencyGroupLock: jest.fn(),
  withConcurrencyGroupLock: (
    lock: unknown,
    spaceId: string,
    key: string | null | undefined,
    fn: () => Promise<unknown>,
    options?: { contended?: boolean }
  ) => mockWithConcurrencyGroupLock(lock, spaceId, key, fn, options),
  getConcurrencyGroupWriteRefresh: (...args: unknown[]) =>
    mockGetConcurrencyGroupWriteRefresh(...args),
}));

import { checkLicense } from './lib/check_license';
import {
  MISSING_EXECUTION_IDENTITY_ERROR_TYPE,
  MISSING_EXECUTION_IDENTITY_MESSAGE,
  UNKNOWN_EXECUTION_IDENTITY,
} from './lib/execution_identity';
import { getAuthenticatedUser } from './lib/get_user';
import { UNSUPPORTED_INITIATOR } from './lib/unsupported_run_as_mode';
import { WorkflowsExecutionEnginePlugin } from './plugin';
import {
  withWorkflowBindingRequest,
  withWorkflowExecutionIdentity,
} from './service_account_execution';
import { publishFinishedWorkflowExecution } from './topics/publish_finished_workflow_execution';
import {
  getWorkflowWakeTaskId,
  WorkflowTaskManager,
} from './workflow_task_manager/workflow_task_manager';

jest.mock('./topics/publish_finished_workflow_execution', () => ({
  publishFinishedWorkflowExecution: jest.fn().mockResolvedValue(undefined),
}));

const makeGate = () => {
  let resolve!: (value: boolean) => void;
  const promise = new Promise<boolean>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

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

describe('bulkScheduleWorkflow', () => {
  let coreStart: ReturnType<typeof coreMock.createStart>;
  let plugin: WorkflowsExecutionEnginePlugin;
  let pluginStart: Awaited<ReturnType<WorkflowsExecutionEnginePlugin['start']>>;
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  let ownerCredentials: ReturnType<typeof taskManagerMock.createCredentialClient>;
  let security: ReturnType<typeof securityMock.createStart>;
  const request = {} as KibanaRequest;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockConcurrencyCheckConcurrency.mockResolvedValue(true);
    mockEvaluateConcurrencyKey.mockReturnValue(null);
    mockGetAdmissionOverflow.mockResolvedValue(undefined);
    mockGetConcurrencyGroupWriteRefresh.mockReturnValue('wait_for');
    mockWithConcurrencyGroupLock.mockImplementation((_lock, _spaceId, _key, fn) => fn());
    mockGetWorkflow.mockReset().mockResolvedValue(null);
    mockGetWorkflowExecutionById.mockReset().mockResolvedValue(null);
    mockGetWorkflowExecutionStates.mockResolvedValue(new Map());
    mockGetWorkflowsSubscribedToTrigger.mockResolvedValue([]);
    mockIsWorkflowEnabled.mockResolvedValue(true);
    mockCreateWorkflowExecution.mockResolvedValue(undefined);
    mockGetWorkflowExecutionById.mockResolvedValue(null);

    const initializerContext = coreMock.createPluginInitializerContext({
      logging: { console: false },
      eventDriven: { enabled: true, logEvents: false, maxChainDepth: 10 },
      storage: { source: 'plain_index', dataRetention: '90d' },
    });
    plugin = new WorkflowsExecutionEnginePlugin(initializerContext);

    const coreSetup = coreMock.createSetup();
    const engineSetup = plugin.setup(coreSetup as any, {
      taskManager: taskManagerMock.createSetup(),
      cloud: {} as any,
      workflowsExtensions: {
        registerConnectorAdapter: jest.fn(),
        getTriggerDefinition: jest.fn().mockReturnValue({
          id: 'connector.test',
          requiresConnectorId: true,
        }),
      } as any,
    });
    ownerCredentials = taskManagerMock.createCredentialClient();
    engineSetup.registerOwnerCredentialClient(ownerCredentials);

    coreStart = coreMock.createStart();
    mockIsWorkflowEnabledRealtime.mockReset().mockResolvedValue(true);
    mockDiscardUnstartedExecution.mockReset().mockResolvedValue(undefined);
    taskManager = taskManagerMock.createStart();
    taskManager.schedule.mockImplementation(async (task) => task as any);
    taskManager.bulkSchedule.mockImplementation(async (tasks) => tasks as any);
    security = securityMock.createStart();
    pluginStart = plugin.start(coreStart, {
      security,
      taskManager,
      actions: {} as any,
      cloud: {} as any,
      workflowsExtensions: {
        getTriggerDefinition: jest.fn().mockReturnValue({
          id: 'connector.test',
          requiresConnectorId: true,
        }),
      } as any,
      licensing: licensingMock.createStart(),
    });
  });

  const workflowWithRunAs = (runAs: string) => {
    const workflow = createWorkflow(runAs);
    if (!workflow.definition) throw new Error('Missing definition');
    workflow.definition.settings = { run_as: runAs };
    return workflow;
  };

  describe('saved Owner workflows', () => {
    const owner = {
      username: 'alice',
      profile_uid: 'u_alice',
      realm: 'native',
    };
    const context = { spaceId: 'default' };
    const stored = (id: string) => ({
      ...workflowWithRunAs('owner'),
      id,
      spaceId: context.spaceId,
      workflowUid: `uid-${id}`,
      owner_id: owner.profile_uid,
      run_as_owner: owner,
      run_as_activation_id: `activation-${id}`,
      access_control: { access_mode: 'public', entries: [] },
    });
    const workflow = workflowWithRunAs('owner');
    const ownerRequest = httpServerMock.createKibanaRequest();
    const atSpace = jest.fn();
    const authenticate = jest.fn();
    beforeEach(() => {
      mockGetWorkflow.mockResolvedValue(stored('owner'));
      coreStart.userProfile.getCurrentProfileId.mockResolvedValue('u_bob');
      coreStart.userProfile.bulkGet.mockResolvedValue([
        { uid: owner.profile_uid, enabled: true, user: { username: owner.username }, data: {} },
      ]);
      atSpace.mockResolvedValue({ hasPrivilegeUids: [owner.profile_uid] });
      security.authz.checkUserProfilesPrivileges.mockReturnValue({ atSpace });
      ownerCredentials.withRequest.mockImplementation(async (_id, _expected, cb) =>
        cb(ownerRequest)
      );
      const scoped = elasticsearchServiceMock.createScopedClusterClient();
      authenticate.mockResolvedValue({
        username: owner.username,
        enabled: true,
      });
      scoped.asCurrentUser.security.authenticate.mockImplementation(authenticate);
      jest.spyOn(coreStart.elasticsearch.client, 'asScoped').mockReturnValue(scoped);
    });

    it.each(['manual', 'saved test', 'alert', 'connector.test', 'workflow-step'])(
      'admits %s as the starter and schedules with the authenticated owner request',
      async (triggeredBy) => {
        const start =
          triggeredBy === 'alert' || triggeredBy === 'connector.test'
            ? pluginStart.scheduleWorkflow
            : pluginStart.executeWorkflow;
        security.authz.checkPrivilegesWithRequest.mockReturnValue({
          atSpace: jest.fn().mockResolvedValue({ hasAllRequested: true }),
        } as never);
        await start(
          {
            ...workflow,
            workflowUid: 'not-trusted',
            isTestRun: triggeredBy === 'saved test',
            isEphemeral: false,
          },
          { ...context, triggeredBy },
          request
        );
        expect(security.authz.checkUserProfilesPrivileges).toHaveBeenCalledWith(
          new Set(['u_alice'])
        );
        expect(atSpace).toHaveBeenCalledWith('default', {
          kibana: [security.authz.actions.api.get(WorkflowsManagementApiActions.execute)],
        });
        expect(ownerCredentials.withRequest).toHaveBeenCalledWith(
          'uid-owner:activation-owner',
          {
            params: {
              workflowUid: 'uid-owner',
              activationId: 'activation-owner',
              spaceId: 'default',
              owner,
            },
          },
          expect.any(Function)
        );
        expect(coreStart.elasticsearch.client.asScoped).toHaveBeenCalledWith(ownerRequest);
        expect(mockCreateWorkflowExecution.mock.calls[0][0]).toMatchObject({
          workflowUid: 'uid-owner',
          executedByUser: { username: 'test-user' },
          admittedProfileUid: 'u_bob',
          effectiveIdentity: {
            type: 'user',
            mode: 'owner',
            username: 'alice',
            profileUid: 'u_alice',
            realm: 'native',
            activationId: 'activation-owner',
          },
        });
        expect(taskManager.schedule.mock.calls[0][1]?.request).toBe(ownerRequest);
      }
    );

    it('allows private runs using the profile resolved for the API key', async () => {
      mockGetWorkflow.mockResolvedValueOnce({
        ...stored('owner'),
        access_control: { access_mode: 'private', entries: [] },
      });
      coreStart.userProfile.getCurrentProfileId.mockResolvedValue(owner.profile_uid);
      await pluginStart.executeWorkflow(workflow, context, request);
      expect(mockCreateWorkflowExecution.mock.calls[0][0].admittedProfileUid).toBe('u_alice');
    });

    it('denies a private run before reading the credential', async () => {
      mockGetWorkflow.mockResolvedValueOnce({
        ...stored('owner'),
        access_control: { access_mode: 'private', entries: [] },
      });
      await expect(pluginStart.executeWorkflow(workflow, context, request)).rejects.toThrow(
        'permission'
      );
      expect(ownerCredentials.withRequest).not.toHaveBeenCalled();
    });

    it('does not lend the original caller’s private access to a service-account parent', async () => {
      const parent = workflowWithRunAs('kibana/parent');
      if (!parent.definition) throw new Error('Missing definition');
      const scoped = httpServerMock.createKibanaRequest();
      const { authc, serviceAccounts } = coreStart.security;
      jest.spyOn(serviceAccounts, 'isEnabled').mockReturnValue(true);
      jest
        .spyOn(serviceAccounts, 'withScopedRequestForWorkload')
        .mockImplementation(async (_params, fn) => fn(scoped));
      jest
        .spyOn(authc, 'getPrincipal')
        .mockImplementation((current) =>
          current === scoped
            ? { type: 'service_account', serviceAccountId: 'kibana/parent', variant: 'uiam' }
            : { type: 'user', userProfileId: 'u_alice', username: 'alice' }
        );
      mockGetWorkflow.mockResolvedValueOnce({
        ...stored('owner'),
        access_control: { access_mode: 'private', entries: [] },
      });
      await expect(
        withWorkflowExecutionIdentity(
          coreStart,
          {
            id: 'parent-execution',
            workflowId: parent.id,
            spaceId: context.spaceId,
            workflowDefinition: parent.definition,
          },
          request,
          (parentRequest) =>
            pluginStart.executeWorkflow(
              workflow,
              { ...context, triggeredBy: 'workflow-step' },
              parentRequest
            )
        )
      ).rejects.toThrow('permission to execute this workflow');
      expect(ownerCredentials.withRequest).not.toHaveBeenCalled();
    });

    it.each(['public', 'private'])(
      'checks the parent credential even for a %s child',
      async (accessMode) => {
        const parentCheck = jest.fn().mockResolvedValue({ hasAllRequested: false });
        security.authz.checkPrivilegesWithRequest.mockReturnValue({
          atSpace: parentCheck,
        } as never);
        coreStart.userProfile.getCurrentProfileId.mockResolvedValue(owner.profile_uid);
        mockGetWorkflow.mockResolvedValueOnce({
          ...stored('owner'),
          access_control: { access_mode: accessMode, entries: [] },
        });
        await expect(
          pluginStart.executeWorkflow(
            workflow,
            { ...context, triggeredBy: 'workflow-step' },
            request
          )
        ).rejects.toThrow('parent workflow lacks permission');
        expect(security.authz.checkPrivilegesWithRequest).toHaveBeenCalledWith(request);
        expect(parentCheck).toHaveBeenCalledWith('default', {
          kibana: [security.authz.actions.api.get(WorkflowsManagementApiActions.execute)],
        });
        expect(ownerCredentials.withRequest).not.toHaveBeenCalled();
      }
    );

    it.each(['step', 'draft', 'debug', 'scheduled', 'stale'])(
      'blocks %s before reading the identity task',
      async (path) => {
        const run =
          path === 'step'
            ? pluginStart.executeWorkflowStep(workflow, 'step', undefined, {}, request)
            : pluginStart.executeWorkflow(
                {
                  ...workflow,
                  isTestRun: true,
                  isEphemeral: path === 'draft',
                  definition:
                    path === 'stale' && workflow.definition
                      ? { ...workflow.definition, name: 'different' }
                      : workflow.definition,
                },
                { ...context, triggeredBy: path, debug: path === 'debug' },
                request
              );
        await expect(run).rejects.toThrow(/Run as owner/);
        expect(ownerCredentials.withRequest).not.toHaveBeenCalled();
        expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
      }
    );

    it.each([
      { workflowUid: undefined },
      { spaceId: 'different' },
      { run_as_owner: undefined },
      { owner_id: 'u_bob' },
      { run_as_activation_id: undefined },
      { managed: true },
    ])('does not read an identity task with invalid stored metadata: %j', async (patch) => {
      mockGetWorkflow.mockResolvedValueOnce({ ...stored('owner'), ...patch });
      await expect(pluginStart.executeWorkflow(workflow, context, request)).rejects.toThrow(
        /activation/
      );
      expect(ownerCredentials.withRequest).not.toHaveBeenCalled();
      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
    });

    it('distinguishes owner access loss from a revoked credential and never falls back', async () => {
      coreStart.userProfile.bulkGet.mockResolvedValueOnce([
        { uid: owner.profile_uid, enabled: false, user: { username: owner.username }, data: {} },
      ]);
      await expect(pluginStart.executeWorkflow(workflow, context, request)).rejects.toThrow(
        'no longer has access'
      );
      atSpace.mockResolvedValueOnce({ hasPrivilegeUids: [] });
      await expect(pluginStart.executeWorkflow(workflow, context, request)).rejects.toThrow(
        'no longer has access'
      );
      expect(ownerCredentials.withRequest).not.toHaveBeenCalled();
      authenticate.mockResolvedValueOnce({
        username: owner.username,
        enabled: false,
      });
      await expect(pluginStart.executeWorkflow(workflow, context, request)).rejects.toThrow(
        'no longer has access'
      );
      authenticate.mockRejectedValueOnce({ statusCode: 401 });
      await expect(pluginStart.executeWorkflow(workflow, context, request)).rejects.toThrow(
        'repair'
      );
      ownerCredentials.withRequest.mockRejectedValueOnce(new Error('unexpected metadata'));
      await expect(pluginStart.executeWorkflow(workflow, context, request)).rejects.toThrow(
        'unavailable'
      );
      ownerCredentials.withRequest.mockRejectedValueOnce(
        SavedObjectsErrorHelpers.createGenericNotFoundError()
      );
      await expect(pluginStart.executeWorkflow(workflow, context, request)).rejects.toThrow(
        'repair'
      );
      expect(taskManager.schedule).not.toHaveBeenCalled();
      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
    });

    it('isolates privilege errors from healthy and denied owners in the same space', async () => {
      const withOwner = (id: string, uid: string) => ({
        ...stored(id),
        owner_id: uid,
        run_as_owner: { ...owner, profile_uid: uid },
      });
      const workflows = [
        stored('first'),
        withOwner('failed', 'u_failed'),
        withOwner('denied', 'u_denied'),
        stored('last'),
      ];
      mockGetWorkflowExecutionStates.mockResolvedValue(
        new Map(workflows.map((item) => [`default:${item.id}`, item]))
      );
      coreStart.userProfile.bulkGet.mockResolvedValueOnce(
        [owner.profile_uid, 'u_failed', 'u_denied'].map((uid) => ({
          uid,
          enabled: true,
          user: { username: owner.username },
          data: {},
        }))
      );
      atSpace.mockResolvedValueOnce({
        hasPrivilegeUids: [owner.profile_uid],
        errors: { count: 1, details: { u_failed: { type: 'exception', reason: 'unavailable' } } },
      });
      mockBulkCreateWorkflowExecutions.mockImplementationOnce(
        async (executions: Array<{ id: string }>) => executions.map(({ id }) => ({ id }))
      );
      const results = await pluginStart.bulkScheduleWorkflow(
        workflows.map((item) => ({ workflow: item, context })),
        request
      );
      expect(results).toMatchObject([
        { status: 'scheduled' },
        { status: 'error', error: { message: expect.stringContaining('unavailable') } },
        { status: 'error', error: { message: expect.stringContaining('no longer has access') } },
        { status: 'scheduled' },
      ]);
      expect(atSpace).toHaveBeenCalledTimes(1);
      expect(ownerCredentials.withRequest).toHaveBeenCalledTimes(2);
    });

    it('excludes rejected items from the live Owner profile check', async () => {
      const disabled = {
        ...stored('disabled'),
        enabled: false,
        owner_id: 'disabled-profile',
        run_as_owner: { ...owner, profile_uid: 'disabled-profile' },
      };
      const workflows = [stored('first'), disabled, stored('second')];
      mockGetWorkflowExecutionStates.mockResolvedValue(
        new Map(workflows.map((item) => [`default:${item.id}`, item]))
      );
      security.authz.checkUserProfilesPrivileges.mockImplementation((uids) => ({
        atSpace: uids.has('disabled-profile')
          ? jest.fn().mockResolvedValue({ errors: { count: 1 }, hasPrivilegeUids: [] })
          : atSpace,
      }));
      mockBulkCreateWorkflowExecutions.mockImplementationOnce(
        async (executions: Array<{ id: string }>) => executions.map(({ id }) => ({ id }))
      );

      const results = await pluginStart.bulkScheduleWorkflow(
        workflows.map((item) => ({ workflow: item, context })),
        request
      );

      expect(results.map(({ status }) => status)).toEqual(['scheduled', 'error', 'scheduled']);
      expect(coreStart.userProfile.bulkGet).toHaveBeenCalledWith({
        uids: new Set([owner.profile_uid]),
      });
      expect(ownerCredentials.withRequest).toHaveBeenCalledTimes(2);
    });

    it('isolates a failed Owner profile lookup and shares the failure only among Owner items', async () => {
      const workflows = [stored('first'), createWorkflow('legacy'), stored('second')];
      mockGetWorkflowExecutionStates.mockResolvedValue(
        new Map(workflows.map((item) => [`default:${item.id}`, item]))
      );
      coreStart.userProfile.getCurrentProfileId.mockRejectedValueOnce(
        new Error('Profile unavailable')
      );
      mockBulkCreateWorkflowExecutions.mockImplementationOnce(async (runs: EsWorkflowExecution[]) =>
        runs.map(({ id }) => ({ id }))
      );
      const results = await pluginStart.bulkScheduleWorkflow(
        workflows.map((item) => ({ workflow: item, context })),
        request
      );
      expect(results.map(({ status }) => status)).toEqual(['error', 'scheduled', 'error']);
      expect(coreStart.userProfile.getCurrentProfileId).toHaveBeenCalledTimes(1);
      expect(ownerCredentials.withRequest).not.toHaveBeenCalled();
      expect(taskManager.bulkSchedule).toHaveBeenCalledTimes(1);
      expect(taskManager.bulkSchedule.mock.calls[0][1]?.request).toBe(request);
    });

    it.each(['queued', 'immediate'])(
      'limits %s submissions across independent concurrency keys',
      async (path) => {
        const workflows = Array.from({ length: 8 }, (_, index) => {
          const item = stored(`wf-${index}`);
          if (!item.definition) throw new Error('Missing definition');
          item.definition.settings = {
            run_as: 'owner',
            concurrency: { strategy: 'queue', key: item.id, max: 1 },
          };
          mockEvaluateConcurrencyKey.mockReturnValueOnce(item.id);
          return item;
        });
        mockGetWorkflowExecutionStates.mockResolvedValue(
          new Map(workflows.map((item) => [`default:${item.id}`, item]))
        );
        ownerCredentials.withRequest.mockImplementation(async (_id, _expected, cb) =>
          cb(httpServerMock.createKibanaRequest({ spaceId: 'default' }))
        );
        const release = Promise.withResolvers<void>();
        const schedule = taskManager.schedule.getMockImplementation();
        const bulkSchedule = taskManager.bulkSchedule.getMockImplementation();
        if (!schedule || !bulkSchedule) throw new Error('Missing scheduler');
        if (path === 'queued') {
          mockConcurrencyCheckConcurrency.mockResolvedValue(false);
          mockGetWorkflowExecutionById.mockImplementation(async (id: string) => ({
            ...mockCreateWorkflowExecution.mock.calls.find(([run]) => run.id === id)?.[0],
            status: ExecutionStatus.QUEUED,
          }));
          taskManager.schedule.mockImplementation(async (task, options) => {
            await release.promise;
            return schedule(task, options);
          });
        } else {
          taskManager.bulkSchedule.mockImplementation(async (tasks, options) => {
            await release.promise;
            return bulkSchedule(tasks, options);
          });
        }

        const pending = pluginStart.bulkScheduleWorkflow(
          workflows.map((item) => ({ workflow: item, context })),
          request
        );
        await new Promise((resolve) => setImmediate(resolve));
        const submit = path === 'queued' ? taskManager.schedule : taskManager.bulkSchedule;
        const inFlight = submit.mock.calls.length;
        release.resolve();
        const results = await pending;
        expect(inFlight).toBe(5);
        expect(submit).toHaveBeenCalledTimes(8);
        expect(results.map(({ status }) => status)).toEqual(workflows.map(() => 'scheduled'));
      }
    );

    it('bounds both phases, keeps requests scoped through scheduling and preserves item order', async () => {
      const distinct = Array.from({ length: 8 }, (_, index) => stored(`wf-${index}`));
      const workflows = [...distinct, distinct[0]];
      mockGetWorkflowExecutionStates.mockResolvedValue(
        new Map(distinct.map((item) => [`default:${item.id}`, item]))
      );
      const open = new Set<KibanaRequest>();
      const verify = Promise.withResolvers<void>();
      const schedule = Promise.withResolvers<void>();
      ownerCredentials.withRequest.mockImplementation(async (id, _expected, cb) => {
        await verify.promise;
        if (id === 'uid-wf-2:activation-wf-2') throw new Error('unavailable');
        const scoped = httpServerMock.createKibanaRequest({ spaceId: 'default' });
        open.add(scoped);
        try {
          return await cb(scoped);
        } finally {
          open.delete(scoped);
        }
      });
      mockBulkCreateWorkflowExecutions.mockImplementationOnce(
        async (executions: EsWorkflowExecution[]) => executions.map(({ id }) => ({ id }))
      );
      const submit = taskManager.bulkSchedule.getMockImplementation();
      if (!submit) throw new Error('Missing bulk scheduler');
      taskManager.bulkSchedule.mockImplementation(async (tasks, options) => {
        await schedule.promise;
        if (!options?.request || !open.has(options.request))
          throw new Error('Request scope closed');
        return submit(tasks, options);
      });

      const pending = pluginStart.bulkScheduleWorkflow(
        workflows.map((item) => ({ workflow: item, context })),
        request
      );
      await new Promise((resolve) => setImmediate(resolve));
      expect(ownerCredentials.withRequest).toHaveBeenCalledTimes(5);
      expect(mockBulkCreateWorkflowExecutions).not.toHaveBeenCalled();
      verify.resolve();
      await new Promise((resolve) => setImmediate(resolve));
      expect(ownerCredentials.withRequest).toHaveBeenCalledTimes(8);
      expect(taskManager.bulkSchedule).toHaveBeenCalledTimes(5);
      expect(open.size).toBe(7);
      schedule.resolve();
      const results = await pending;
      expect(open.size).toBe(0);
      expect(taskManager.bulkSchedule).toHaveBeenCalledTimes(7);
      expect(mockBulkCreateWorkflowExecutions).toHaveBeenCalledTimes(1);
      const [runs]: EsWorkflowExecution[][] = mockBulkCreateWorkflowExecutions.mock.calls[0];
      expect(runs.map(({ workflowId }) => workflowId)).toEqual(
        workflows.filter(({ id }) => id !== 'wf-2').map(({ id }) => id)
      );
      const expected = runs.map(({ id }) => ({ status: 'scheduled', workflowExecutionId: id }));
      expect(results).toEqual([
        ...expected.slice(0, 2),
        expect.objectContaining({ status: 'error' }),
        ...expected.slice(2),
      ]);
    });

    it('preserves shared quota accounting for repeated items across credential groups', async () => {
      const first = stored('first');
      const second = stored('second');
      if (!first.definition || !second.definition) throw new Error('Missing definition');
      const quota = { max: 1, window: '1d', key: 'daily' };
      first.definition.triggers = [{ type: 'alert', quota }];
      second.definition.triggers = [{ type: 'alert', quota }];
      const workflows = [first, second, first];
      mockGetWorkflowExecutionStates.mockResolvedValue(
        new Map(workflows.map((item) => [`default:${item.id}`, item]))
      );
      mockCountQuotaUsage.mockResolvedValueOnce([0, 0]);
      mockBulkCreateWorkflowExecutions.mockImplementationOnce(async (runs: EsWorkflowExecution[]) =>
        runs.map(({ id }) => ({ id }))
      );
      ownerCredentials.withRequest.mockImplementation(async (_id, _expected, cb) =>
        cb(httpServerMock.createKibanaRequest({ spaceId: 'default' }))
      );

      await pluginStart.bulkScheduleWorkflow(
        workflows.map((item) => ({
          workflow: item,
          context: { ...context, triggeredBy: 'alert' },
        })),
        request
      );

      expect(mockCountQuotaUsage).toHaveBeenCalledTimes(1);
      expect(mockBulkCreateWorkflowExecutions).toHaveBeenCalledTimes(1);
      expect(mockBulkCreateWorkflowExecutions.mock.calls[0][0]).toMatchObject([
        { workflowId: 'first', quotaKey: 'daily' },
        { workflowId: 'second', quotaKey: 'daily' },
        { workflowId: 'first', status: ExecutionStatus.SKIPPED },
      ]);
      expect(taskManager.bulkSchedule.mock.calls.map(([tasks]) => tasks.length)).toEqual([1, 1]);
    });

    it('submits different credentials sharing a concurrency key in admission order', async () => {
      const workflows = [stored('first'), stored('second')];
      for (const item of workflows) {
        if (!item.definition) throw new Error('Missing definition');
        item.definition.settings = {
          run_as: 'owner',
          concurrency: { strategy: 'queue', key: 'shared', max: 2 },
        };
      }
      mockGetWorkflowExecutionStates.mockResolvedValue(
        new Map(workflows.map((item) => [`default:${item.id}`, item]))
      );
      mockEvaluateConcurrencyKey.mockReturnValue('shared');
      const secondRequest = httpServerMock.createKibanaRequest({ spaceId: 'default' });
      ownerCredentials.withRequest
        .mockImplementationOnce(async (_id, _expected, cb) => cb(ownerRequest))
        .mockImplementationOnce(async (_id, _expected, cb) => cb(secondRequest));
      const firstScheduled = Promise.withResolvers<void>();
      const submit = taskManager.bulkSchedule.getMockImplementation();
      if (!submit) throw new Error('Missing bulk scheduler');
      taskManager.bulkSchedule.mockImplementationOnce(async (tasks, options) => {
        await firstScheduled.promise;
        return submit(tasks, options);
      });

      const pending = pluginStart.bulkScheduleWorkflow(
        [...workflows, workflows[0]].map((item) => ({ workflow: item, context })),
        request
      );
      await new Promise((resolve) => setImmediate(resolve));
      expect(taskManager.bulkSchedule).toHaveBeenCalledTimes(1);
      expect(taskManager.bulkSchedule.mock.calls[0][1]?.request).toBe(ownerRequest);
      firstScheduled.resolve();
      await pending;
      expect(taskManager.bulkSchedule.mock.calls.map(([, options]) => options?.request)).toEqual([
        ownerRequest,
        secondRequest,
        ownerRequest,
      ]);
    });

    it('uses each activation’s request for immediate and dormant tasks in a mixed batch', async () => {
      const first = stored('first');
      const second = stored('second');
      const queued = stored('queued');
      if (!queued.definition) throw new Error('Missing definition');
      queued.definition.settings = {
        run_as: 'owner',
        concurrency: { strategy: 'queue', key: 'group', max: 1 },
      };
      const workflows = [first, first, second, queued, createWorkflow('legacy')];
      mockGetWorkflowExecutionStates.mockResolvedValue(
        new Map(workflows.map((item) => [`default:${item.id}`, item]))
      );
      const otherRequest = httpServerMock.createKibanaRequest();
      const queuedRequest = httpServerMock.createKibanaRequest();
      ownerCredentials.withRequest
        .mockImplementationOnce(async (_id, _expected, cb) => cb(ownerRequest))
        .mockImplementationOnce(async (_id, _expected, cb) => cb(otherRequest))
        .mockImplementationOnce(async (_id, _expected, cb) => cb(queuedRequest));
      mockBulkCreateWorkflowExecutions.mockImplementationOnce(
        async (executions: Array<{ id: string }>) => executions.map(({ id }) => ({ id }))
      );
      mockEvaluateConcurrencyKey.mockReturnValue('group');
      mockConcurrencyCheckConcurrency.mockResolvedValueOnce(false);
      mockGetWorkflowExecutionById.mockImplementation(async () => ({
        ...mockCreateWorkflowExecution.mock.calls[0][0],
        status: ExecutionStatus.QUEUED,
      }));
      const results = await pluginStart.bulkScheduleWorkflow(
        workflows.map((item) => ({
          workflow: item,
          context,
        })),
        request
      );
      expect(results.map(({ status }) => status)).toEqual(workflows.map(() => 'scheduled'));
      expect(mockGetWorkflowExecutionStates).toHaveBeenCalledTimes(1);
      expect(mockGetWorkflow).not.toHaveBeenCalled();
      expect(ownerCredentials.withRequest).toHaveBeenCalledTimes(3);
      expect(coreStart.userProfile.bulkGet).toHaveBeenCalledTimes(1);
      expect(atSpace).toHaveBeenCalledTimes(1);
      expect(taskManager.bulkSchedule).toHaveBeenCalledTimes(3);
      const calls = taskManager.bulkSchedule.mock.calls;
      expect(calls[0][0]).toHaveLength(2);
      expect(calls[0][1]?.request).toBe(ownerRequest);
      expect(calls[1][1]?.request).toBe(otherRequest);
      expect(calls[2][1]?.request).toBe(request);
      const [[dormant, options]] = taskManager.schedule.mock.calls;
      expect(dormant.runAt).toBeInstanceOf(Date);
      expect(options?.request).toBe(queuedRequest);
      expect(mockCreateWorkflowExecution.mock.calls[0][0]).toMatchObject({
        admittedProfileUid: 'u_bob',
        effectiveIdentity: { activationId: 'activation-queued' },
      });
      await new WorkflowTaskManager(taskManager).promoteQueuedRunTask({
        executionId: mockCreateWorkflowExecution.mock.calls[0][0].id,
        triggeredBy: 'alert',
      });
      expect(taskManager.runSoon).toHaveBeenCalledWith(dormant.id);
      expect(taskManager.schedule).toHaveBeenCalledTimes(1);
    });
  });

  describe('saved Initiator workflows', () => {
    const workflow = workflowWithRunAs('initiator');
    const spaceId = 'default';
    const stored = { ...workflow, workflowUid: 'saved-uid', spaceId };
    const starter = httpServerMock.createKibanaRequest({ spaceId });
    const child = {
      spaceId,
      triggeredBy: 'workflow-step',
      parentWorkflowId: 'parent',
      parentWorkflowExecutionId: 'parent-run',
    };
    const asUser = (username: string) => {
      const profile = `u_${username}`;
      jest.mocked(coreStart.security.authc.getPrincipal).mockReturnValue({
        type: 'user',
        username,
        userProfileId: profile,
      });
      jest.mocked(coreStart.security.authc.getCurrentUser).mockReturnValue(
        securityServiceMock.createMockAuthenticatedUser({
          username,
          profile_uid: profile,
        })
      );
    };
    beforeEach(() => {
      mockGetWorkflow.mockResolvedValue(stored);
      asUser('alice');
    });

    it.each(['manual', 'api', 'saved test', 'draft test', 'step test'])(
      'uses the authenticated tester or caller for a %s, including the task and history',
      async (path) => {
        const isEphemeral = path === 'draft test' || path === 'step test';
        if (!workflow.definition) throw new Error('Missing definition');
        const model = {
          ...workflow,
          workflowUid: 'untrusted',
          isTestRun: path.endsWith('test'),
          isEphemeral,
          definition: isEphemeral ? { ...workflow.definition, name: 'Draft' } : workflow.definition,
        };
        for (const username of ['alice', 'bob']) {
          asUser(username);
          const caller = httpServerMock.createKibanaRequest({ spaceId });
          if (path === 'api') {
            jest.mocked(coreStart.security.authc.getPrincipal).mockReturnValue({
              type: 'api_key',
              apiKeyId: 'key',
              variant: 'uiam',
            });
            coreStart.userProfile.getCurrentProfileId.mockResolvedValue(`u_${username}`);
          }
          if (path === 'step test') {
            await pluginStart.executeWorkflowStep(model, 'step', undefined, {}, caller);
          } else {
            await pluginStart.executeWorkflow(
              model,
              {
                spaceId,
                triggeredBy: path === 'api' ? 'api' : 'manual',
                authenticatedUser: 'someone-else',
              },
              caller
            );
          }
          expect(mockCreateWorkflowExecution.mock.calls.at(-1)?.[0]).toMatchObject({
            workflowUid: 'saved-uid',
            executedBy: `u_${username}`,
            executedByUser: { username },
            effectiveIdentity: {
              type: 'user',
              mode: 'initiator',
              username,
              profileUid: `u_${username}`,
              realm: 'native1',
            },
          });
          expect(taskManager.schedule.mock.calls.at(-1)?.[1]?.request).toBe(caller);
        }
        expect(ownerCredentials.withRequest).not.toHaveBeenCalled();
        expect(getAuthenticatedUser).not.toHaveBeenCalled();
      }
    );

    it('checks and schedules with the actual user or owner parent credential', async () => {
      const parent = httpServerMock.createKibanaRequest({ spaceId });
      Object.defineProperty(parent, 'isFakeRequest', { value: true });
      jest.mocked(coreStart.security.authc.getPrincipal).mockReturnValue(null);
      coreStart.userProfile.getCurrentProfileId.mockResolvedValue('u_parent');
      const scoped = elasticsearchServiceMock.createScopedClusterClient();
      scoped.asCurrentUser.security.authenticate.mockResolvedValue({
        username: 'parent',
        enabled: true,
        authentication_realm: { name: 'native' },
      } as never);
      jest.spyOn(coreStart.elasticsearch.client, 'asScoped').mockReturnValue(scoped);
      security.authz.checkPrivilegesWithRequest.mockReturnValue({
        atSpace: jest.fn().mockResolvedValue({ hasAllRequested: true }),
      } as never);
      await pluginStart.executeWorkflow(workflow, child, parent);
      expect(security.authz.checkPrivilegesWithRequest).toHaveBeenCalledWith(parent);
      expect(coreStart.elasticsearch.client.asScoped).toHaveBeenCalledWith(parent);
      expect(mockCreateWorkflowExecution.mock.calls[0][0]).toMatchObject({
        executedByUser: { username: 'parent' },
        effectiveIdentity: {
          mode: 'initiator',
          username: 'parent',
          profileUid: 'u_parent',
        },
      });
      expect(taskManager.schedule.mock.calls[0][1]?.request).toBe(parent);
    });

    it('refuses a background service-account parent even with a user snapshot', async () => {
      await expect(
        withWorkflowBindingRequest(
          starter,
          'parent-run',
          {
            workloadType: 'workflow',
            workloadId: 'parent',
            spaceId,
            expectedServiceAccountId: 'kibana/parent',
          },
          () => pluginStart.executeWorkflow(workflow, child, starter)
        )
      ).rejects.toThrow('Choose Owner or a service account');
      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
      expect(taskManager.schedule).not.toHaveBeenCalled();
    });

    it.each([
      'alert',
      'cases.created',
      'scheduled',
      'schedule disguised as manual',
      'event disguised as manual',
      'fake manual',
      'bulk',
      'unsupported',
      'stale',
      'anonymous',
      'service_account',
      'missing user',
      'inline',
      'task-manager',
    ])('refuses %s even with a saved Initiator mode', async (path) => {
      if (path === 'anonymous')
        jest
          .mocked(coreStart.security.authc.getPrincipal)
          .mockReturnValue({ type: 'anonymous', username: 'anonymous' });
      if (path === 'service_account')
        jest.mocked(coreStart.security.authc.getPrincipal).mockReturnValue({
          type: 'service_account',
          serviceAccountId: 'kibana/runner',
          variant: 'uiam',
        });
      if (path === 'missing user')
        jest.mocked(coreStart.security.authc.getCurrentUser).mockReturnValue(null);
      const caller = httpServerMock.createKibanaRequest({ spaceId });
      if (path === 'fake manual') Object.defineProperty(caller, 'isFakeRequest', { value: true });
      if (path === 'bulk') {
        mockGetWorkflowExecutionStates.mockResolvedValue(new Map([['default:initiator', stored]]));
        await expect(
          pluginStart.bulkScheduleWorkflow(
            [{ workflow, context: { spaceId, triggeredBy: 'manual' } }],
            starter
          )
        ).resolves.toEqual([{ status: 'error', error: { message: UNSUPPORTED_INITIATOR } }]);
      } else {
        if (!workflow.definition) throw new Error('Missing definition');
        const model = {
          ...workflow,
          isEphemeral: path === 'inline',
          definition:
            path === 'stale' ? { ...workflow.definition, name: 'Stale' } : workflow.definition,
        };
        const start =
          path === 'schedule disguised as manual'
            ? pluginStart.scheduleWorkflow(model, { spaceId, triggeredBy: 'manual' }, starter, {
                authenticatedUser: 'alice',
              })
            : pluginStart.executeWorkflow(
                model,
                {
                  spaceId,
                  triggeredBy: ['alert', 'cases.created', 'scheduled', 'unsupported'].includes(path)
                    ? path
                    : 'manual',
                  source: path === 'task-manager' ? path : undefined,
                  metadata:
                    path === 'event disguised as manual'
                      ? { eventTriggerId: 'cases.created' }
                      : undefined,
                },
                caller
              );
        await expect(start).rejects.toThrow(
          path === 'stale' ? 'latest saved workflow' : 'Choose Owner or a service account'
        );
      }
      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
      expect(mockBulkCreateWorkflowExecutions).not.toHaveBeenCalled();
      expect(taskManager.schedule).not.toHaveBeenCalled();
    });

    it.each(['draft', 'step'])(
      'rejects an incompatible trigger introduced by a %s test',
      async (path) => {
        if (!workflow.definition) throw new Error('Missing definition');
        const model = {
          ...workflow,
          isTestRun: true,
          isEphemeral: true,
          definition: {
            ...workflow.definition,
            triggers: [{ type: 'alert' as const }],
          },
        };
        const test =
          path === 'step'
            ? pluginStart.executeWorkflowStep(model, 'step', undefined, {}, starter)
            : pluginStart.executeWorkflow(model, { spaceId }, starter);
        await expect(test).rejects.toThrow('Choose Owner or a service account');
        expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
      }
    );
  });

  describe.each(['owner', 'initiator'])('unverified Run as %s', (mode) => {
    const message =
      mode === 'initiator'
        ? UNSUPPORTED_INITIATOR
        : `Run as ${mode} isn't supported on this path yet.`;

    it.each([
      'manual',
      'scheduled',
      'alert',
      'event',
      'child',
      'inherited child',
      'saved test',
      'draft test',
      'step test',
      'service account shortcut',
    ])('refuses a %s before binding, persistence or scheduling', async (path) => {
      const workflow = workflowWithRunAs(mode);
      const context = { spaceId: 'default' };
      const accounts = coreStart.security.serviceAccounts;
      jest.spyOn(accounts, 'isEnabled').mockReturnValue(true);
      mockGetWorkflow.mockResolvedValue(null);
      const start = () => {
        switch (path) {
          case 'alert':
          case 'event':
            return pluginStart.scheduleWorkflow(
              workflow,
              { ...context, triggeredBy: path === 'event' ? 'connector.test' : 'alert' },
              request,
              { authenticatedUser: 'starter' }
            );
          case 'child':
          case 'inherited child':
            return pluginStart.executeWorkflow(
              workflow,
              {
                ...context,
                triggeredBy: 'workflow-step',
                inheritParentIdentity: path === 'inherited child',
              },
              request
            );
          case 'saved test':
          case 'draft test':
            return pluginStart.executeWorkflow(
              { ...workflow, isTestRun: true, isEphemeral: path === 'draft test' },
              context,
              request
            );
          case 'step test':
            return pluginStart.executeWorkflowStep(workflow, 'step', undefined, {}, request);
          case 'service account shortcut':
            return pluginStart.executeWorkflowAsServiceAccount(workflow, context);
          default:
            return pluginStart.executeWorkflow(
              workflow,
              { ...context, triggeredBy: path },
              request
            );
        }
      };

      await expect(start()).rejects.toThrow(message);
      expect(accounts.getWorkloadBinding).not.toHaveBeenCalled();
      expect(accounts.withScopedRequestForWorkload).not.toHaveBeenCalled();
      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
      expect(mockConcurrencyCheckConcurrency).not.toHaveBeenCalled();
      expect(taskManager.schedule).not.toHaveBeenCalled();
    });

    it.each(['manual', 'draft', 'step'])(
      'rejects a %s run that omits a stored mode',
      async (path) => {
        mockGetWorkflow.mockResolvedValueOnce(workflowWithRunAs(mode));
        const workflow = createWorkflow(mode, {
          isTestRun: path !== 'manual',
          isEphemeral: path !== 'manual',
          spaceId: 'test-space',
        });
        const run =
          path === 'step'
            ? pluginStart.executeWorkflowStep(workflow, 'step', undefined, {}, request)
            : pluginStart.executeWorkflow(workflow, { spaceId: 'test-space' }, request);

        await expect(run).rejects.toThrow(message);
        expect(mockGetWorkflow).toHaveBeenCalledWith(mode, 'test-space', expect.anything());
        expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
        expect(taskManager.schedule).not.toHaveBeenCalled();
      }
    );

    it('rejects a stale service account shortcut before minting a request', async () => {
      const accounts = coreStart.security.serviceAccounts;
      jest.spyOn(accounts, 'isEnabled').mockReturnValue(true);
      mockGetWorkflow.mockResolvedValueOnce(workflowWithRunAs(mode));
      const stale = { ...workflowWithRunAs('kibana/runner'), id: mode };
      await expect(
        pluginStart.executeWorkflowAsServiceAccount(stale, { spaceId: 'default' })
      ).rejects.toThrow(message);
      expect(accounts.withScopedRequestForWorkload).not.toHaveBeenCalled();
      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
    });

    it('rejects repeated bulk items that omit a stored mode using the batched state without extra getWorkflow reads', async () => {
      const item = { workflow: createWorkflow(mode), context: { spaceId: 'default' } };
      mockGetWorkflowExecutionStates.mockResolvedValue(
        new Map([[`default:${mode}`, workflowWithRunAs(mode)]])
      );
      const result = await pluginStart.bulkScheduleWorkflow([item, item], request);
      expect(result).toEqual([
        { status: 'error', error: { message } },
        { status: 'error', error: { message } },
      ]);
      expect(mockGetWorkflowExecutionStates).toHaveBeenCalledTimes(1);
      expect(mockGetWorkflow).not.toHaveBeenCalled();
      expect(mockBulkCreateWorkflowExecutions).not.toHaveBeenCalled();
      expect(taskManager.bulkSchedule).not.toHaveBeenCalled();
    });
  });

  it.each(['draft', 'step'])('runs an unsaved %s without a mode as the starter', async (path) => {
    mockGetWorkflow.mockResolvedValueOnce(null);
    const workflow = createWorkflow('draft', { isTestRun: true, isEphemeral: true });
    if (path === 'step') {
      await pluginStart.executeWorkflowStep(workflow, 'step', undefined, {}, request);
    } else {
      await pluginStart.executeWorkflow(workflow, { spaceId: 'default' }, request);
    }
    expect(mockCreateWorkflowExecution.mock.calls[0][0]).not.toHaveProperty('effectiveIdentity');
    expect(mockIsWorkflowEnabled).not.toHaveBeenCalled();
    expect(taskManager.schedule).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ request })
    );
  });

  it('only persists and schedules the supported items of a mixed bulk run', async () => {
    const workflows = [
      workflowWithRunAs('owner'),
      createWorkflow('legacy'),
      workflowWithRunAs('initiator'),
    ];
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map(workflows.map(({ id }) => [`default:${id}`, { enabled: true }]))
    );
    mockBulkCreateWorkflowExecutions.mockImplementationOnce(
      async (executions: Array<{ id: string }>) => executions.map(({ id }) => ({ id }))
    );
    const result = await pluginStart.bulkScheduleWorkflow(
      workflows.map((workflow) => ({ workflow, context: { spaceId: 'default' } })),
      request
    );
    expect(result).toEqual([
      { status: 'error', error: { message: "Run as owner isn't supported on this path yet." } },
      { status: 'scheduled', workflowExecutionId: expect.any(String) },
      { status: 'error', error: { message: UNSUPPORTED_INITIATOR } },
    ]);
    expect(mockBulkCreateWorkflowExecutions).toHaveBeenCalledWith(
      [expect.objectContaining({ workflowId: 'legacy' })],
      { refresh: 'wait_for' }
    );
    expect(taskManager.bulkSchedule.mock.calls[0][0]).toHaveLength(1);
  });

  const enableBoundWorkflow = () => {
    const workflow = createWorkflow('bound');
    if (!workflow.definition) throw new Error('Missing definition');
    workflow.definition.settings = { run_as: 'account' };
    jest.spyOn(coreStart.security.serviceAccounts, 'isEnabled').mockReturnValue(true);
    jest.spyOn(coreStart.security.serviceAccounts, 'getWorkloadBinding').mockResolvedValue({
      serviceAccountId: 'account',
    } as never);
    mockGetWorkflow.mockResolvedValue(workflow);
    mockGetWorkflowExecutionStates.mockResolvedValue(new Map([['default:bound', workflow]]));
    return workflow;
  };

  const delegatedRunner = (): WorkflowExecutionEngineModel =>
    createWorkflow('system-security-attack-discovery-worker', {
      definition: {
        name: 'Attack Discovery Runner',
        enabled: true,
        version: '1',
        triggers: [{ type: 'manual' }],
        steps: [
          {
            name: 'run_generation',
            type: 'workflow.execute',
            with: { 'workflow-id': 'child', 'run-as-mode': 'inherit' },
          },
        ],
      } as WorkflowExecutionEngineModel['definition'],
    });

  it('scheduleWorkflow refuses a delegated-identity workflow before persisting it', async () => {
    await expect(
      pluginStart.scheduleWorkflow(delegatedRunner(), { spaceId: 'default' }, request)
    ).rejects.toThrow(/cannot be run standalone/);
    expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
    expect(taskManager.schedule).not.toHaveBeenCalled();
  });

  it('scheduleWorkflow still attempts parent inheritance when the run is delegated by a parent', async () => {
    await expect(
      pluginStart.scheduleWorkflow(
        delegatedRunner(),
        { spaceId: 'default', inheritParentIdentity: true },
        request
      )
    ).rejects.toThrow(/parent executing as a service account/);
    expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
  });

  it('bulkScheduleWorkflow records a per-item error and does not persist a delegated-identity workflow', async () => {
    const results = await pluginStart.bulkScheduleWorkflow(
      [{ workflow: delegatedRunner(), context: { spaceId: 'default', triggeredBy: 'alert' } }],
      request
    );
    expect(results[0]).toEqual({
      status: 'error',
      error: { message: expect.stringContaining('cannot be run standalone') },
    });
    expect(mockBulkCreateWorkflowExecutions).not.toHaveBeenCalled();
    expect(mockConcurrencyCheckConcurrency).not.toHaveBeenCalled();
  });

  it.each(['executeWorkflow', 'scheduleWorkflow'] as const)(
    '%s rejects a bound execution when deletion wins during persistence',
    async (method) => {
      const workflow = enableBoundWorkflow();
      const gate = makeGate();
      let persisted!: () => void;
      const writing = new Promise<void>((resolve) => {
        persisted = resolve;
      });
      mockCreateWorkflowExecution.mockImplementationOnce(async (_execution, options) => {
        expect(options.refresh).toBe(method === 'executeWorkflow' ? true : 'wait_for');
        persisted();
        await gate.promise;
      });
      const result = pluginStart[method](workflow, { spaceId: 'default' }, request);
      const rejected = expect(result).rejects.toThrow('Workflow is disabled');
      await writing;
      // Deletion disabled/removed the workflow while the execution was not searchable.
      mockIsWorkflowEnabledRealtime.mockResolvedValue(false);
      gate.resolve(true);
      await rejected;
      expect(mockDiscardUnstartedExecution).toHaveBeenCalledWith(expect.any(String), 'default');
      expect(taskManager.schedule).not.toHaveBeenCalled();
    }
  );

  it('makes a bound execution visible before admitting it and scheduling its task', async () => {
    const workflow = enableBoundWorkflow();
    let searchable = false;
    mockCreateWorkflowExecution.mockImplementationOnce(async (_execution, options) => {
      expect(options.refresh).toBe(true);
      searchable = true;
    });
    mockIsWorkflowEnabledRealtime.mockImplementationOnce(async () => {
      expect(searchable).toBe(true);
      return true;
    });
    await pluginStart.executeWorkflow(workflow, { spaceId: 'default' }, request);
    // A deletion starting now must find the pending execution in its post-disable search.
    expect(searchable).toBe(true);
    expect(taskManager.schedule).toHaveBeenCalledTimes(1);
    expect(mockDiscardUnstartedExecution).not.toHaveBeenCalled();
  });

  it('fails closed and removes the unstarted run if the final workflow read fails', async () => {
    const workflow = enableBoundWorkflow();
    mockIsWorkflowEnabledRealtime.mockRejectedValueOnce(new Error('workflow store unavailable'));
    await expect(
      pluginStart.executeWorkflow(workflow, { spaceId: 'default' }, request)
    ).rejects.toThrow('workflow store unavailable');
    expect(mockDiscardUnstartedExecution).toHaveBeenCalledTimes(1);
    expect(taskManager.schedule).not.toHaveBeenCalled();
  });

  it('applies the admission check to a child before scheduling its own task', async () => {
    const workflow = enableBoundWorkflow();
    mockIsWorkflowEnabledRealtime.mockResolvedValueOnce(false);
    await expect(
      pluginStart.executeWorkflow(
        workflow,
        { spaceId: 'default', triggeredBy: 'workflow-step' },
        request
      )
    ).rejects.toThrow('Workflow is disabled');
    expect(mockDiscardUnstartedExecution).toHaveBeenCalledTimes(1);
    expect(taskManager.schedule).not.toHaveBeenCalled();
  });

  it('scheduleWorkflow writes a run for a full concurrency group as skipped and schedules no task', async () => {
    const workflow = createWorkflow('wf-a', {
      definition: {
        name: 'wf-a',
        enabled: true,
        version: '1',
        triggers: [{ type: 'alert' }],
        steps: [],
        settings: { concurrency: { key: 'same-group', strategy: 'drop', max: 1 } },
      },
    });
    mockEvaluateConcurrencyKey.mockReturnValue('same-group');
    mockGetAdmissionOverflow.mockResolvedValue(
      overflowSkip('Dropped due to concurrency limit (max: 1)')
    );

    await pluginStart.scheduleWorkflow(workflow, { spaceId: 'default' }, request);

    expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({ status: ExecutionStatus.SKIPPED }),
      { refresh: false }
    );
    expect(mockConcurrencyCheckConcurrency).not.toHaveBeenCalled();
    expect(taskManager.schedule).not.toHaveBeenCalled();
  });

  it('leaves the decision to the normal concurrency check when the check before the write fails', async () => {
    const workflow = createWorkflow('wf-a', {
      definition: {
        name: 'wf-a',
        enabled: true,
        version: '1',
        triggers: [{ type: 'alert' }],
        steps: [],
        settings: { concurrency: { key: 'same-group', strategy: 'drop', max: 1 } },
      },
    });
    mockEvaluateConcurrencyKey.mockReturnValue('same-group');
    mockGetAdmissionOverflow.mockRejectedValue(new Error('search failed'));
    mockConcurrencyCheckConcurrency.mockResolvedValue(true);

    await expect(
      pluginStart.scheduleWorkflow(workflow, { spaceId: 'default' }, request)
    ).resolves.toEqual({ workflowExecutionId: expect.any(String) });

    expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({ status: ExecutionStatus.PENDING }),
      { refresh: 'wait_for' }
    );
    expect(mockConcurrencyCheckConcurrency).toHaveBeenCalledTimes(1);
    expect(taskManager.schedule).toHaveBeenCalledTimes(1);
  });

  it.each([
    { method: 'executeWorkflow', contendedRefresh: 'wait_for', refresh: true },
    { method: 'scheduleWorkflow', contendedRefresh: 'wait_for', refresh: 'wait_for' },
    { method: 'scheduleWorkflow', contendedRefresh: true, refresh: true },
    { method: 'bulkScheduleWorkflow', contendedRefresh: 'wait_for', refresh: 'wait_for' },
    { method: 'bulkScheduleWorkflow', contendedRefresh: true, refresh: true },
  ] as const)(
    '$method writes a run that has to wait once, as queued, with refresh $refresh',
    async ({ method, contendedRefresh, refresh }) => {
      const workflow = createWorkflow('wf-a', {
        definition: {
          name: 'wf-a',
          enabled: true,
          version: '1',
          triggers: [{ type: 'manual' }],
          steps: [],
          settings: { concurrency: { key: 'same-group', strategy: 'queue', max: 1 } },
        },
      });
      mockGetWorkflowExecutionStates.mockResolvedValue(
        new Map([['default:wf-a', { enabled: true }]])
      );
      mockEvaluateConcurrencyKey.mockReturnValue('same-group');
      mockGetAdmissionOverflow.mockResolvedValue({ status: ExecutionStatus.QUEUED });
      mockGetConcurrencyGroupWriteRefresh.mockReturnValue(contendedRefresh);
      mockGetWorkflowExecutionById.mockImplementation(
        async () => mockCreateWorkflowExecution.mock.calls[0][0]
      );

      if (method === 'bulkScheduleWorkflow') {
        await pluginStart[method]([{ workflow, context: { spaceId: 'default' } }], request);
      } else {
        await pluginStart[method](workflow, { spaceId: 'default' }, request);
      }

      expect(mockCreateWorkflowExecution).toHaveBeenCalledTimes(1);
      expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({ status: ExecutionStatus.QUEUED }),
        { refresh }
      );
      expect(mockConcurrencyCheckConcurrency).not.toHaveBeenCalled();
      expect(taskManager.bulkSchedule).not.toHaveBeenCalled();
      // Only the task that waits for promotion.
      expect(taskManager.schedule).toHaveBeenCalledTimes(1);
      expect(taskManager.schedule).toHaveBeenCalledWith(
        expect.objectContaining({ runAt: expect.any(Date) }),
        expect.anything()
      );
    }
  );

  it('marks the group contended while more items of a bulk request need it', async () => {
    const workflow = createWorkflow('wf-a', {
      definition: {
        name: 'wf-a',
        enabled: true,
        version: '1',
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: { concurrency: { key: 'same-group', strategy: 'queue', max: 3 } },
      },
    });
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([['default:wf-a', { enabled: true }]])
    );
    mockEvaluateConcurrencyKey.mockReturnValue('same-group');
    mockConcurrencyCheckConcurrency.mockResolvedValue(true);
    const item = { workflow, context: { spaceId: 'default' } };

    await pluginStart.bulkScheduleWorkflow([item, item, item], request);

    // The queue drain inside each admission reuses the held lock and passes no options.
    const admissions = mockWithConcurrencyGroupLock.mock.calls.flatMap(([, , , , options]) =>
      options ? [options] : []
    );
    expect(admissions).toEqual([{ contended: true }, { contended: true }, { contended: false }]);
  });

  it('executeWorkflow wakes the waiting parent when its child is skipped for a full group', async () => {
    const workflow = createWorkflow('wf-child', {
      definition: {
        name: 'wf-child',
        enabled: true,
        version: '1',
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: { concurrency: { key: 'same-group', strategy: 'drop', max: 1 } },
      },
    });
    mockEvaluateConcurrencyKey.mockReturnValue('same-group');
    mockGetAdmissionOverflow.mockResolvedValue(
      overflowSkip('Dropped due to concurrency limit (max: 1)')
    );
    taskManager.runSoon.mockResolvedValue({ id: 'parent-task', conflict: false } as any);
    mockGetWorkflowExecutionById.mockImplementation(async (id: string) =>
      id === 'parent-run'
        ? { id, spaceId: 'default', status: ExecutionStatus.WAITING_FOR_CHILD, context: {} }
        : mockCreateWorkflowExecution.mock.calls[0][0]
    );

    await pluginStart.executeWorkflow(
      workflow,
      {
        spaceId: 'default',
        triggeredBy: 'workflow-step',
        parentWorkflowInvocation: 'sync',
        parentWorkflowExecutionId: 'parent-run',
      },
      request
    );

    expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({ status: ExecutionStatus.SKIPPED }),
      { refresh: false }
    );
    expect(taskManager.runSoon).toHaveBeenCalledWith(getWorkflowWakeTaskId('parent-run'));
    expect(taskManager.schedule).not.toHaveBeenCalled();
  });

  it('keeps a skipped bound run searchable before its admission check', async () => {
    const workflow = enableBoundWorkflow();
    if (!workflow.definition) throw new Error('Missing definition');
    workflow.definition.settings = {
      run_as: 'account',
      concurrency: { key: 'same-group', strategy: 'drop', max: 1 },
    };
    mockEvaluateConcurrencyKey.mockReturnValue('same-group');
    mockGetAdmissionOverflow.mockResolvedValue(
      overflowSkip('Dropped due to concurrency limit (max: 1)')
    );

    await pluginStart.executeWorkflow(workflow, { spaceId: 'default' }, request);

    expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({ status: ExecutionStatus.SKIPPED }),
      { refresh: true }
    );
    expect(taskManager.schedule).not.toHaveBeenCalled();
  });

  it('excludes a concurrently deleted bound item from bulk scheduling', async () => {
    const workflow = enableBoundWorkflow();
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions, options) => {
      expect(options.refresh).toBe('wait_for');
      mockIsWorkflowEnabledRealtime.mockResolvedValue(false);
      return executions.map(({ id }: { id: string }) => ({ id }));
    });
    const result = await pluginStart.bulkScheduleWorkflow(
      [{ workflow, context: { spaceId: 'default' } }],
      request
    );
    expect(result).toEqual([
      { status: 'error', error: { message: expect.stringContaining('Workflow is disabled') } },
    ]);
    expect(mockDiscardUnstartedExecution).toHaveBeenCalledTimes(1);
    expect(taskManager.bulkSchedule).not.toHaveBeenCalled();
  });

  it('returns [] immediately and skips license/ES/task-manager on empty input', async () => {
    const result = await pluginStart.bulkScheduleWorkflow([], request);

    expect(result).toEqual([]);
    expect(checkLicense).not.toHaveBeenCalled();
    expect(getAuthenticatedUser).not.toHaveBeenCalled();
    expect(mockGetWorkflowExecutionStates).not.toHaveBeenCalled();
    expect(mockBulkCreateWorkflowExecutions).not.toHaveBeenCalled();
    expect(taskManager.bulkSchedule).not.toHaveBeenCalled();
  });

  it('schedules every enabled item via one bulk create and one bulk taskManager call', async () => {
    const workflowA = createWorkflow('wf-a');
    const workflowB = createWorkflow('wf-b');
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([
        ['default:wf-a', { enabled: true }],
        ['default:wf-b', { enabled: true }],
      ])
    );
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }) => ({ id }))
    );

    const result = await pluginStart.bulkScheduleWorkflow(
      [
        { workflow: workflowA, context: { spaceId: 'default' } },
        { workflow: workflowB, context: { spaceId: 'default' } },
      ],
      request
    );

    expect(mockGetWorkflowExecutionStates).toHaveBeenCalledTimes(1);
    expect(mockGetWorkflowExecutionStates).toHaveBeenCalledWith(
      [
        { workflowId: 'wf-a', spaceId: 'default' },
        { workflowId: 'wf-b', spaceId: 'default' },
      ],
      { includeGlobal: true }
    );
    expect(mockBulkCreateWorkflowExecutions).toHaveBeenCalledTimes(1);
    expect(mockBulkCreateWorkflowExecutions).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ workflowId: 'wf-a' }),
        expect.objectContaining({ workflowId: 'wf-b' }),
      ]),
      { refresh: 'wait_for' }
    );
    expect(taskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    const [scheduledTasks, scheduleOptions] = taskManager.bulkSchedule.mock.calls[0];
    expect(scheduledTasks).toHaveLength(2);
    expect(scheduleOptions).toEqual({ request, cloneApiKey: true });

    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({
      status: 'scheduled',
      workflowExecutionId: expect.any(String),
    });
    expect(result[1]).toEqual({
      status: 'scheduled',
      workflowExecutionId: expect.any(String),
    });
  });

  describe('trigger quotas', () => {
    const quota = { max: 2, window: '1d', key: 'daily' };
    const quotaWorkflow = (id: string, settings?: WorkflowSettings) => {
      const workflow = createWorkflow(id);
      if (!workflow.definition) {
        throw new Error('Missing definition');
      }
      workflow.definition.triggers = [
        { type: 'alert', quota },
        { type: 'manual', quota },
      ];
      workflow.definition.settings = settings;
      return workflow;
    };
    const withoutConcurrency = quotaWorkflow('keyless');
    const withConcurrency = quotaWorkflow('keyed', {
      concurrency: { key: 'group', max: 1, strategy: 'cancel-in-progress' },
    });
    const context = { spaceId: 'default' };

    beforeEach(() => {
      mockEvaluateConcurrencyKey.mockReturnValue('group');
      mockGetWorkflowExecutionStates.mockResolvedValue(
        new Map([
          ['default:keyless', { enabled: true }],
          ['default:keyed', { enabled: true }],
        ])
      );
    });

    it('counts a batch of 100 once and schedules only the two remaining runs', async () => {
      mockCountQuotaUsage.mockResolvedValueOnce([0]);
      mockBulkCreateWorkflowExecutions.mockImplementationOnce(async (runs: EsWorkflowExecution[]) =>
        runs.map(({ id }) => ({ id }))
      );
      const items = Array.from({ length: 100 }, () => ({ workflow: withoutConcurrency, context }));

      const results = await pluginStart.bulkScheduleWorkflow(items, request);

      expect(mockCountQuotaUsage).toHaveBeenCalledTimes(1);
      expect(mockCountQuotaUsage).toHaveBeenCalledWith([
        expect.objectContaining({ workflowId: 'keyless', key: 'daily' }),
      ]);
      expect(mockCreateWorkflowExecution).not.toHaveBeenCalled();
      expect(mockBulkCreateWorkflowExecutions).toHaveBeenCalledTimes(1);
      const [first, second, ...skipped]: EsWorkflowExecution[] =
        mockBulkCreateWorkflowExecutions.mock.calls[0][0];
      expect(first.quotaKey).toBe('daily');
      expect(second.quotaKey).toBe('daily');
      expect(skipped).toHaveLength(items.length - 2);
      for (const run of skipped) {
        expect(run.status).toBe('skipped');
        expect(run.quotaKey).toBeUndefined();
      }
      expect(results).toEqual(
        [first, second, ...skipped].map(({ id }) => ({
          status: 'scheduled',
          workflowExecutionId: id,
        }))
      );
      expect(mockConcurrencyCheckConcurrency).not.toHaveBeenCalled();
      expect(taskManager.schedule).not.toHaveBeenCalled();
      expect(taskManager.bulkSchedule).toHaveBeenCalledTimes(1);
      expect(taskManager.bulkSchedule.mock.calls[0][0]).toMatchObject([
        { params: { workflowRunId: first.id } },
        { params: { workflowRunId: second.id } },
      ]);
    });

    it('frees the slot of a bulk item that Elasticsearch rejected', async () => {
      const workflow = quotaWorkflow('rejected');
      if (workflow.definition) {
        workflow.definition.triggers = workflow.definition.triggers.map((trigger) => ({
          ...trigger,
          quota: { ...quota, max: 1 },
        }));
      }
      mockGetWorkflowExecutionStates.mockResolvedValue(
        new Map([['default:rejected', { enabled: true }]])
      );
      mockCountQuotaUsage.mockResolvedValue([0]);
      mockBulkCreateWorkflowExecutions
        .mockImplementationOnce(async (runs: EsWorkflowExecution[]) =>
          runs.map(({ id }) => ({ id, error: 'mapper_parsing_exception' }))
        )
        .mockImplementationOnce(async (runs: EsWorkflowExecution[]) =>
          runs.map(({ id }) => ({ id }))
        );
      await pluginStart.bulkScheduleWorkflow([{ workflow, context }], request);
      await pluginStart.bulkScheduleWorkflow([{ workflow, context }], request);
      const [retry]: EsWorkflowExecution[] = mockBulkCreateWorkflowExecutions.mock.calls[1][0];
      expect(retry.quotaKey).toBe('daily');
      expect(mockCountQuotaUsage).toHaveBeenLastCalledWith([
        expect.objectContaining({ excludeIds: [] }),
      ]);
    });

    it('counts an admitted run until a concurrency drop, so another group can be skipped', async () => {
      const workflow = quotaWorkflow('keyed', {
        concurrency: { key: 'group', max: 1, strategy: 'drop' },
      });
      mockEvaluateConcurrencyKey.mockReturnValueOnce('busy').mockReturnValueOnce('free');
      // No search can see the other run yet, so this node adds it.
      mockCountQuotaUsage.mockResolvedValue([1]);
      mockConcurrencyCheckConcurrency.mockResolvedValueOnce(false);
      await pluginStart.bulkScheduleWorkflow(
        [
          { workflow, context },
          { workflow, context },
        ],
        request
      );
      const runs: EsWorkflowExecution[] = mockCreateWorkflowExecution.mock.calls.map(
        ([run]) => run
      );
      const busy = runs.find(({ concurrencyGroupKey }) => concurrencyGroupKey === 'busy');
      const free = runs.find(({ concurrencyGroupKey }) => concurrencyGroupKey === 'free');
      expect(busy?.quotaKey).toBe('daily');
      expect(free?.status).toBe('skipped');
      expect(free?.cancellationReason).toContain('Trigger quota reached');
      expect(mockConcurrencyCheckConcurrency).toHaveBeenCalledTimes(1);
      expect(taskManager.bulkSchedule.mock.calls.flatMap(([tasks]) => tasks)).toEqual([]);
    });

    it.each(['executeWorkflow', 'scheduleWorkflow'] as const)(
      '%s skips the run at quota before cancel-in-progress can cancel another run',
      async (method) => {
        mockCountQuotaUsage.mockResolvedValueOnce([quota.max]);

        const { workflowExecutionId } = await pluginStart[method](
          withConcurrency,
          context,
          request
        );

        expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
          expect.objectContaining({
            id: workflowExecutionId,
            status: 'skipped',
            concurrencyGroupKey: 'group',
            cancellationReason: expect.stringContaining('Trigger quota reached'),
          }),
          expect.anything()
        );
        expect(mockConcurrencyCheckConcurrency).not.toHaveBeenCalled();
        expect(taskManager.schedule).not.toHaveBeenCalled();
      }
    );

    it('still schedules bulk runs when the quota lookup fails', async () => {
      mockCountQuotaUsage.mockRejectedValue(new Error('Quota lookup failed'));
      mockGetWorkflowExecutionStates.mockResolvedValueOnce(
        new Map(['keyless', 'keyed'].map((id) => [`default:${id}`, { enabled: true }]))
      );
      mockBulkCreateWorkflowExecutions.mockImplementationOnce(async (runs: EsWorkflowExecution[]) =>
        runs.map(({ id }) => ({ id }))
      );
      const results = await pluginStart.bulkScheduleWorkflow(
        [
          { workflow: withoutConcurrency, context },
          { workflow: withConcurrency, context },
        ],
        request
      );
      expect(results.map(({ status }) => status)).toEqual(['scheduled', 'scheduled']);
      expect(mockBulkCreateWorkflowExecutions.mock.calls[0][0]).toMatchObject([
        { workflowId: 'keyless', quotaKey: 'daily' },
      ]);
      expect(mockCreateWorkflowExecution.mock.calls[0][0]).toMatchObject({
        workflowId: 'keyed',
        quotaKey: 'daily',
      });
      expect(taskManager.bulkSchedule.mock.calls[0][0]).toHaveLength(2);
    });

    it('takes no quota lock and checks the quota before concurrency', async () => {
      const order: string[] = [];
      mockWithConcurrencyGroupLock.mockImplementation(async (_lock, _spaceId, _key, fn) => {
        order.push('enter lock');
        const result = await fn();
        order.push('exit lock');
        return result;
      });
      mockCountQuotaUsage.mockImplementationOnce(async () => {
        order.push('count');
        return [0];
      });
      mockCreateWorkflowExecution.mockImplementationOnce(async (_execution, { refresh }) => {
        order.push(`create ${refresh}`);
      });
      mockConcurrencyCheckConcurrency.mockImplementationOnce(async () => {
        order.push('check');
        return true;
      });
      await pluginStart.bulkScheduleWorkflow([{ workflow: withConcurrency, context }], request);
      expect(order).toEqual(['enter lock', 'count', 'create wait_for', 'check', 'exit lock']);
    });
  });

  it.each([
    ['owner', true],
    ['executor', true],
    ['viewer', false],
    ['outsider', false],
    ['admin', false],
    [undefined, false],
  ])('checks current private ACLs for profile %s in the bulk query', async (profileId, allowed) => {
    coreStart.userProfile.getCurrentProfileId.mockResolvedValue(profileId ?? null);
    jest.spyOn(coreStart.security.authc, 'getCurrentUser').mockReturnValue(
      securityServiceMock.createMockAuthenticatedUser({
        roles: profileId === 'admin' ? ['superuser'] : [],
      })
    );
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([
        [
          'default:private',
          {
            enabled: true,
            owner_id: 'owner',
            access_control: {
              access_mode: 'private',
              entries: [
                { type: 'user', id: 'executor', role: 'executor', added_at: '2026-09-17' },
                { type: 'user', id: 'viewer', role: 'viewer', added_at: '2026-09-17' },
              ],
            },
          },
        ],
        ['default:public', { enabled: true }],
      ])
    );
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }) => ({ id }))
    );
    const result = await pluginStart.bulkScheduleWorkflow(
      ['private', 'private', 'public'].map((id) => ({
        workflow: createWorkflow(id),
        context: { spaceId: 'default' },
      })),
      request
    );
    expect(result.map(({ status }) => status)).toEqual([
      allowed ? 'scheduled' : 'error',
      allowed ? 'scheduled' : 'error',
      'scheduled',
    ]);
    expect(mockGetWorkflowExecutionStates).toHaveBeenCalledTimes(1);
    expect(coreStart.userProfile.getCurrentProfileId).toHaveBeenCalledTimes(1);
    expect(coreStart.userProfile.getCurrentProfileId).toHaveBeenCalledWith({ request });
    expect(mockBulkCreateWorkflowExecutions.mock.calls[0][0]).toHaveLength(allowed ? 3 : 1);
    const audit = coreStart.security.audit.asScoped(request).log;
    expect(audit).toHaveBeenCalledTimes(allowed ? 0 : 2);
    if (!allowed) {
      expect(audit).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({
            action: 'workflow_access_control_denied',
            outcome: 'failure',
          }),
          message: expect.stringContaining('"operation":"execute"'),
        })
      );
    }
  });

  it('persists admittedProfileUid only for private workflows in bulk scheduling', async () => {
    coreStart.userProfile.getCurrentProfileId.mockResolvedValue('executor');
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([
        [
          'default:private',
          {
            enabled: true,
            owner_id: 'owner',
            access_control: {
              access_mode: 'private',
              entries: [{ type: 'user', id: 'executor', role: 'executor', added_at: '2026-09-17' }],
            },
          },
        ],
        ['default:public', { enabled: true }],
      ])
    );
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }) => ({ id }))
    );

    await pluginStart.bulkScheduleWorkflow(
      ['private', 'public'].map((id) => ({
        workflow: createWorkflow(id),
        context: { spaceId: 'default' },
      })),
      request
    );

    const [executions] = mockBulkCreateWorkflowExecutions.mock.calls[0];
    expect(executions).toEqual([
      expect.objectContaining({ workflowId: 'private', admittedProfileUid: 'executor' }),
      expect.objectContaining({ workflowId: 'public' }),
    ]);
    expect(executions[1]).not.toHaveProperty('admittedProfileUid');
  });

  it('marks a disabled workflow as error and still schedules the rest', async () => {
    const enabledWorkflow = createWorkflow('wf-ok');
    const disabledWorkflow = createWorkflow('wf-bad');
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([
        ['default:wf-ok', { enabled: true }],
        ['default:wf-bad', { enabled: false }],
      ])
    );
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }) => ({ id }))
    );

    const result = await pluginStart.bulkScheduleWorkflow(
      [
        { workflow: enabledWorkflow, context: { spaceId: 'default' } },
        { workflow: disabledWorkflow, context: { spaceId: 'default' } },
      ],
      request
    );

    expect(mockBulkCreateWorkflowExecutions).toHaveBeenCalledTimes(1);
    const [bulkArgs] = mockBulkCreateWorkflowExecutions.mock.calls[0];
    expect(bulkArgs).toHaveLength(1);
    expect(bulkArgs[0]).toEqual(expect.objectContaining({ workflowId: 'wf-ok' }));

    expect(taskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    const [scheduledTasks] = taskManager.bulkSchedule.mock.calls[0];
    expect(scheduledTasks).toHaveLength(1);

    expect(result[0]).toEqual({
      status: 'scheduled',
      workflowExecutionId: expect.any(String),
    });
    expect(result[1]).toEqual({
      status: 'error',
      error: { message: 'Workflow is disabled: wf-bad. Enable the workflow to run it.' },
    });
  });

  it('maps per-doc ES bulk errors to per-item errors without dropping remaining items', async () => {
    const workflowA = createWorkflow('wf-a');
    const workflowB = createWorkflow('wf-b');
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([
        ['default:wf-a', { enabled: true }],
        ['default:wf-b', { enabled: true }],
      ])
    );
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }, idx) =>
        idx === 0 ? { id, error: 'version_conflict_engine_exception' } : { id }
      )
    );

    const result = await pluginStart.bulkScheduleWorkflow(
      [
        { workflow: workflowA, context: { spaceId: 'default' } },
        { workflow: workflowB, context: { spaceId: 'default' } },
      ],
      request
    );

    expect(taskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    const [scheduledTasks] = taskManager.bulkSchedule.mock.calls[0];
    expect(scheduledTasks).toHaveLength(1);

    expect(result[0]).toEqual({
      status: 'error',
      error: { message: 'version_conflict_engine_exception' },
    });
    expect(result[1]).toEqual({
      status: 'scheduled',
      workflowExecutionId: expect.any(String),
    });
  });

  it('returns scheduled for every persisted doc regardless of concurrency drops; only non-dropped tasks reach taskManager', async () => {
    const workflowA = createWorkflow('wf-a', {
      definition: {
        name: 'wf-a',
        enabled: true,
        version: '1',
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: {
          concurrency: { key: 'static-key', limit: 1, onCollision: 'drop' as const },
        },
      } as any,
    });
    const workflowB = createWorkflow('wf-b', {
      definition: {
        name: 'wf-b',
        enabled: true,
        version: '1',
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: {
          concurrency: { key: 'static-key', limit: 1, onCollision: 'drop' as const },
        },
      } as any,
    });
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([
        ['default:wf-a', { enabled: true }],
        ['default:wf-b', { enabled: true }],
      ])
    );
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }) => ({ id }))
    );
    // Spy on the plugin's internal concurrency helper to simulate a drop on the
    // second item without going through the full ConcurrencyManager machinery.
    const checkConcurrencyIfNeeded = jest
      .spyOn(
        plugin as unknown as { checkConcurrencyIfNeeded: (e: unknown) => Promise<boolean> },
        'checkConcurrencyIfNeeded'
      )
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    const result = await pluginStart.bulkScheduleWorkflow(
      [
        { workflow: workflowA, context: { spaceId: 'default' } },
        { workflow: workflowB, context: { spaceId: 'default' } },
      ],
      request
    );

    expect(checkConcurrencyIfNeeded).toHaveBeenCalledTimes(2);
    expect(taskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    const [scheduledTasks] = taskManager.bulkSchedule.mock.calls[0];
    expect(scheduledTasks).toHaveLength(1);

    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({
      status: 'scheduled',
      workflowExecutionId: expect.any(String),
    });
    expect(result[1]).toEqual({
      status: 'scheduled',
      workflowExecutionId: expect.any(String),
    });
  });

  it('writes a run for a full concurrency group as skipped, without a refresh or a task', async () => {
    const workflow = createWorkflow('wf-a', {
      definition: {
        name: 'wf-a',
        enabled: true,
        version: '1',
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: {
          concurrency: { key: 'same-group', strategy: 'queue', max: 1, 'queue-size': 1 },
        },
      },
    });
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([['default:wf-a', { enabled: true }]])
    );
    mockEvaluateConcurrencyKey.mockReturnValue('same-group');
    mockGetAdmissionOverflow.mockResolvedValue(overflowSkip('Queue full (queue-size: 1)'));

    const result = await pluginStart.bulkScheduleWorkflow(
      [{ workflow, context: { spaceId: 'default' } }],
      request
    );

    expect(mockGetAdmissionOverflow).toHaveBeenCalledWith(
      workflow.definition?.settings?.concurrency,
      'same-group',
      'default'
    );
    expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        status: ExecutionStatus.SKIPPED,
        cancelRequested: true,
        cancellationReason: 'Queue full (queue-size: 1)',
        cancelledBy: 'system',
      }),
      { refresh: false }
    );
    expect(publishFinishedWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({ status: ExecutionStatus.SKIPPED })
    );
    expect(mockConcurrencyCheckConcurrency).not.toHaveBeenCalled();
    expect(taskManager.bulkSchedule).not.toHaveBeenCalled();
    expect(result).toEqual([{ status: 'scheduled', workflowExecutionId: expect.any(String) }]);
  });

  it('serializes concurrency checks within the same concurrency group', async () => {
    const workflow = createWorkflow('wf-a', {
      definition: {
        name: 'wf-a',
        enabled: true,
        version: '1',
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: {
          concurrency: { key: 'same-group', limit: 1, onCollision: 'drop' as const },
        },
      } as any,
    });
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([['default:wf-a', { enabled: true }]])
    );
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }) => ({ id }))
    );
    mockEvaluateConcurrencyKey.mockReturnValue('same-group');

    const gate1 = makeGate();
    const gate2 = makeGate();
    const startedIds: string[] = [];
    mockConcurrencyCheckConcurrency.mockImplementation(
      async (_settings: unknown, _key: string, currentExecutionId: string) => {
        startedIds.push(currentExecutionId);
        return startedIds.length === 1 ? gate1.promise : gate2.promise;
      }
    );

    const pending = pluginStart.bulkScheduleWorkflow(
      [
        { workflow, context: { spaceId: 'default' } },
        { workflow, context: { spaceId: 'default' } },
      ],
      request
    );

    await new Promise((resolve) => setImmediate(resolve));
    expect(startedIds).toHaveLength(1);

    gate1.resolve(true);
    await new Promise((resolve) => setImmediate(resolve));
    expect(startedIds).toHaveLength(2);

    gate2.resolve(true);
    await pending;

    expect(mockConcurrencyCheckConcurrency).toHaveBeenCalledTimes(2);
  });

  it('runs concurrency checks for different concurrency groups in parallel', async () => {
    const workflowA = createWorkflow('wf-a', {
      definition: {
        name: 'wf-a',
        enabled: true,
        version: '1',
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: {
          concurrency: { key: 'group-a', limit: 1, onCollision: 'drop' as const },
        },
      } as any,
    });
    const workflowB = createWorkflow('wf-b', {
      definition: {
        name: 'wf-b',
        enabled: true,
        version: '1',
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: {
          concurrency: { key: 'group-b', limit: 1, onCollision: 'drop' as const },
        },
      } as any,
    });
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([
        ['default:wf-a', { enabled: true }],
        ['default:wf-b', { enabled: true }],
      ])
    );
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }) => ({ id }))
    );
    mockEvaluateConcurrencyKey.mockReturnValueOnce('group-a').mockReturnValueOnce('group-b');

    const gate1 = makeGate();
    const gate2 = makeGate();
    const startedIds: string[] = [];
    mockConcurrencyCheckConcurrency.mockImplementation(
      async (_settings: unknown, _key: string, currentExecutionId: string) => {
        startedIds.push(currentExecutionId);
        return startedIds.length === 1 ? gate1.promise : gate2.promise;
      }
    );

    const pending = pluginStart.bulkScheduleWorkflow(
      [
        { workflow: workflowA, context: { spaceId: 'default' } },
        { workflow: workflowB, context: { spaceId: 'default' } },
      ],
      request
    );

    await new Promise((resolve) => setImmediate(resolve));
    expect(startedIds).toHaveLength(2);

    gate1.resolve(true);
    gate2.resolve(true);
    await pending;

    expect(mockConcurrencyCheckConcurrency).toHaveBeenCalledTimes(2);
  });

  it('returns an error for each item whose lock times out and still schedules the other items', async () => {
    const workflowA = createWorkflow('wf-a', {
      definition: {
        name: 'wf-a',
        enabled: true,
        version: '1',
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: {
          concurrency: { key: 'group-a', limit: 1, onCollision: 'drop' as const },
        },
      } as any,
    });
    const workflowB = createWorkflow('wf-b', {
      definition: {
        name: 'wf-b',
        enabled: true,
        version: '1',
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: {
          concurrency: { key: 'group-b', limit: 1, onCollision: 'drop' as const },
        },
      } as any,
    });
    const workflowC = createWorkflow('wf-c');
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([
        ['default:wf-a', { enabled: true }],
        ['default:wf-b', { enabled: true }],
        ['default:wf-c', { enabled: true }],
      ])
    );
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }) => ({ id }))
    );
    mockEvaluateConcurrencyKey.mockImplementation(
      (settings?: { key?: string }) => settings?.key ?? null
    );
    mockWithConcurrencyGroupLock.mockImplementation(async (_lock, _spaceId, key, fn) => {
      if (key === 'group-a') {
        throw new Error('Lock wait timed out');
      }
      return fn();
    });

    const result = await pluginStart.bulkScheduleWorkflow(
      [
        { workflow: workflowA, context: { spaceId: 'default' } },
        { workflow: workflowA, context: { spaceId: 'default' } },
        { workflow: workflowB, context: { spaceId: 'default' } },
        { workflow: workflowC, context: { spaceId: 'default' } },
      ],
      request
    );

    expect(result[0]).toEqual({
      status: 'error',
      error: { message: 'Lock wait timed out' },
    });
    expect(result[1]).toEqual({
      status: 'error',
      error: { message: 'Lock wait timed out' },
    });
    expect(result[2]).toEqual({
      status: 'scheduled',
      workflowExecutionId: expect.any(String),
    });
    expect(result[3]).toEqual({
      status: 'scheduled',
      workflowExecutionId: expect.any(String),
    });
    expect(mockWithConcurrencyGroupLock).toHaveBeenCalledTimes(3);
    expect(mockCreateWorkflowExecution).toHaveBeenCalledTimes(1);
    expect(taskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    const [scheduledTasks] = taskManager.bulkSchedule.mock.calls[0];
    expect(scheduledTasks).toHaveLength(2);
  });

  it('keeps a decided execution when the blocked-execution follow-up fails', async () => {
    const workflow = createWorkflow('wf-a', {
      definition: {
        name: 'wf-a',
        enabled: true,
        version: '1',
        triggers: [{ type: 'manual' }],
        steps: [],
        settings: {
          concurrency: { key: 'same-group', limit: 1, onCollision: 'drop' as const },
        },
      } as any,
    });
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([['default:wf-a', { enabled: true }]])
    );
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }) => ({ id }))
    );
    mockEvaluateConcurrencyKey.mockReturnValue('same-group');
    jest
      .spyOn(
        plugin as unknown as { checkConcurrencyIfNeeded: (e: unknown) => Promise<boolean> },
        'checkConcurrencyIfNeeded'
      )
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    mockGetWorkflowExecutionById.mockRejectedValueOnce(new Error('execution read failed'));

    const result = await pluginStart.bulkScheduleWorkflow(
      [
        { workflow, context: { spaceId: 'default' } },
        { workflow, context: { spaceId: 'default' } },
      ],
      request
    );

    expect(result[0]).toEqual({
      status: 'scheduled',
      workflowExecutionId: expect.any(String),
    });
    expect(result[1]).toEqual({
      status: 'scheduled',
      workflowExecutionId: expect.any(String),
    });
    expect(mockDiscardUnstartedExecution).not.toHaveBeenCalled();
    expect(taskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    const [scheduledTasks] = taskManager.bulkSchedule.mock.calls[0];
    expect(scheduledTasks).toHaveLength(1);
  });

  it('skips bulkCreate and taskManager when no items are enabled', async () => {
    const disabledWorkflow = createWorkflow('wf-bad');
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([['default:wf-bad', { enabled: false }]])
    );

    const result = await pluginStart.bulkScheduleWorkflow(
      [{ workflow: disabledWorkflow, context: { spaceId: 'default' } }],
      request
    );

    expect(mockBulkCreateWorkflowExecutions).not.toHaveBeenCalled();
    expect(taskManager.bulkSchedule).not.toHaveBeenCalled();
    expect(result).toEqual([
      {
        status: 'error',
        error: { message: 'Workflow is disabled: wf-bad. Enable the workflow to run it.' },
      },
    ]);
  });

  it('still checks saved workflow enabled state for test runs', async () => {
    const testRunWorkflow = createWorkflow('wf-test', { isTestRun: true });
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([['default:wf-test', { enabled: false }]])
    );

    const result = await pluginStart.bulkScheduleWorkflow(
      [{ workflow: testRunWorkflow, context: { spaceId: 'default' } }],
      request
    );

    expect(mockGetWorkflowExecutionStates).toHaveBeenCalledWith(
      [{ workflowId: 'wf-test', spaceId: 'default' }],
      { includeGlobal: true }
    );
    expect(mockBulkCreateWorkflowExecutions).not.toHaveBeenCalled();
    expect(taskManager.bulkSchedule).not.toHaveBeenCalled();
    expect(result).toEqual([
      {
        status: 'error',
        error: { message: 'Workflow is disabled: wf-test. Enable the workflow to run it.' },
      },
    ]);
  });

  it('stamps the stored workflowUid onto a bulk run when the model omits it', async () => {
    const workflow = createWorkflow('wf-a');
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([['default:wf-a', { enabled: true, workflowUid: 'uid-current' }]])
    );
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }) => ({ id }))
    );

    await pluginStart.bulkScheduleWorkflow(
      [{ workflow, context: { spaceId: 'default' } }],
      request
    );

    expect(workflow.workflowUid).toBeUndefined();
    expect(mockBulkCreateWorkflowExecutions).toHaveBeenCalledWith(
      [expect.objectContaining({ workflowId: 'wf-a', workflowUid: 'uid-current' })],
      { refresh: 'wait_for' }
    );
  });

  it('omits workflowUid from a bulk run when the stored document has none', async () => {
    const workflow = createWorkflow('wf-a', { workflowUid: 'uid-caller' });
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([['default:wf-a', { enabled: true }]])
    );
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }) => ({ id }))
    );

    await pluginStart.bulkScheduleWorkflow(
      [{ workflow, context: { spaceId: 'default' } }],
      request
    );

    expect(workflow.workflowUid).toBe('uid-caller');
    expect(mockBulkCreateWorkflowExecutions).toHaveBeenCalledWith(
      [
        expect.not.objectContaining({
          workflowUid: expect.anything(),
        }),
      ],
      { refresh: 'wait_for' }
    );
  });

  it('keeps an ephemeral bulk run uid from the model', async () => {
    const workflow = createWorkflow('wf-ephemeral', {
      isEphemeral: true,
      workflowUid: 'uid-model',
    });
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([['default:wf-ephemeral', { enabled: true, workflowUid: 'uid-stored' }]])
    );
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }) => ({ id }))
    );

    await pluginStart.bulkScheduleWorkflow(
      [{ workflow, context: { spaceId: 'default' } }],
      request
    );

    expect(mockGetWorkflowExecutionStates).toHaveBeenCalledWith([], { includeGlobal: true });
    expect(mockBulkCreateWorkflowExecutions).toHaveBeenCalledWith(
      [expect.objectContaining({ workflowId: 'wf-ephemeral', workflowUid: 'uid-model' })],
      { refresh: 'wait_for' }
    );
  });

  it.each(['executeWorkflow', 'scheduleWorkflow'] as const)(
    '%s stamps the stored workflowUid when the model omits it',
    async (method) => {
      const workflow = createWorkflow('wf-a');
      mockGetWorkflow.mockResolvedValue({ workflowUid: 'uid-current' });

      await pluginStart[method](workflow, { spaceId: 'default' }, request);

      expect(workflow.workflowUid).toBeUndefined();
      expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({ workflowId: 'wf-a', workflowUid: 'uid-current' }),
        expect.anything()
      );
    }
  );

  it.each(['executeWorkflow', 'scheduleWorkflow'] as const)(
    '%s omits workflowUid when the stored document has none',
    async (method) => {
      const workflow = createWorkflow('wf-a', { workflowUid: 'uid-caller' });
      mockGetWorkflow.mockResolvedValue({ enabled: true });

      await pluginStart[method](workflow, { spaceId: 'default' }, request);

      expect(workflow.workflowUid).toBe('uid-caller');
      expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
        expect.not.objectContaining({ workflowUid: expect.anything() }),
        expect.anything()
      );
    }
  );

  it.each(['executeWorkflow', 'scheduleWorkflow'] as const)(
    '%s keeps an ephemeral run uid from the model',
    async (method) => {
      const workflow = createWorkflow('wf-ephemeral', {
        isEphemeral: true,
        workflowUid: 'uid-model',
      });
      mockGetWorkflow.mockResolvedValue({ workflowUid: 'uid-stored' });

      await pluginStart[method](workflow, { spaceId: 'default' }, request);

      expect(mockGetWorkflow).not.toHaveBeenCalled();
      expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
        expect.objectContaining({ workflowId: 'wf-ephemeral', workflowUid: 'uid-model' }),
        expect.anything()
      );
    }
  );

  it('skips saved workflow enabled checks for ephemeral workflows', async () => {
    const ephemeralWorkflow = createWorkflow('wf-ephemeral', { isEphemeral: true });
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }) => ({ id }))
    );

    const result = await pluginStart.bulkScheduleWorkflow(
      [{ workflow: ephemeralWorkflow, context: { spaceId: 'default' } }],
      request
    );

    expect(mockGetWorkflowExecutionStates).toHaveBeenCalledWith([], { includeGlobal: true });
    expect(mockBulkCreateWorkflowExecutions).toHaveBeenCalledWith(
      [expect.objectContaining({ workflowId: 'wf-ephemeral' })],
      { refresh: 'wait_for' }
    );
    expect(taskManager.bulkSchedule).toHaveBeenCalledTimes(1);
    expect(result).toEqual([
      {
        status: 'scheduled',
        workflowExecutionId: expect.any(String),
      },
    ]);
  });

  it('tests a disabled saved workflow without changing its enabled state', async () => {
    mockIsWorkflowEnabled.mockResolvedValue(false);

    const result = await pluginStart.executeWorkflow(
      createWorkflow('wf-test', { enabled: false, isTestRun: true, isEphemeral: false }),
      { spaceId: 'default' },
      request
    );

    expect(result).toEqual({ workflowExecutionId: expect.any(String) });
    expect(mockIsWorkflowEnabled).not.toHaveBeenCalled();
    expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({ workflowId: 'wf-test', isTestRun: true, isEphemeral: false }),
      { refresh: false }
    );
    expect(taskManager.schedule).toHaveBeenCalledTimes(1);
  });

  it('skips saved workflow enabled state for single ephemeral executions', async () => {
    mockIsWorkflowEnabled.mockResolvedValue(false);

    const result = await pluginStart.executeWorkflow(
      createWorkflow('wf-ephemeral', { isEphemeral: true }),
      { spaceId: 'default' },
      request
    );

    expect(result).toEqual({ workflowExecutionId: expect.any(String) });
    expect(mockIsWorkflowEnabled).not.toHaveBeenCalled();
    expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({ workflowId: 'wf-ephemeral' }),
      { refresh: false }
    );
    expect(taskManager.schedule).toHaveBeenCalledTimes(1);
    expect(taskManager.schedule).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ request, cloneApiKey: true })
    );
    expect(taskManager.schedule.mock.calls[0][0].priority).toBe(TaskPriority.Standard);
  });

  it('fails a single execution without scheduling when no identity is attached', async () => {
    (getAuthenticatedUser as jest.Mock).mockResolvedValueOnce(undefined);

    const result = await pluginStart.executeWorkflow(
      createWorkflow('wf-no-identity'),
      { spaceId: 'default' },
      request
    );

    expect(result).toEqual({ workflowExecutionId: expect.any(String) });
    expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: 'wf-no-identity',
        status: 'failed',
        executedBy: UNKNOWN_EXECUTION_IDENTITY,
        error: {
          type: MISSING_EXECUTION_IDENTITY_ERROR_TYPE,
          message: MISSING_EXECUTION_IDENTITY_MESSAGE,
        },
      }),
      { refresh: false }
    );
    expect(taskManager.schedule).not.toHaveBeenCalled();
  });

  it('schedules connector-triggered workflows with the authenticated ingress principal', async () => {
    const authenticatedUser = 'service-account-id';
    const workflow = {
      id: 'wf-connector-event',
      name: 'Connector event workflow',
      enabled: true,
      spaceId: 'default',
      definition: {
        name: 'Connector event workflow',
        enabled: true,
        version: '1',
        triggers: [{ type: 'connector.test', 'connector-id': 'connector-1' }],
        steps: [],
      },
      yaml: 'name: Connector event workflow',
      isTestRun: false,
      valid: true,
    };
    mockGetWorkflowsSubscribedToTrigger.mockResolvedValue([workflow]);
    (getAuthenticatedUser as jest.Mock).mockResolvedValueOnce(undefined);

    await pluginStart.triggerEvents.emitEvent({
      triggerId: 'connector.test',
      payload: { connectorId: 'connector-1' },
      request: { headers: { authorization: 'Bearer essu_token' } } as KibanaRequest,
      authenticatedUser,
    });

    expect(mockCreateWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: workflow.id,
        executedBy: authenticatedUser,
      }),
      { refresh: false }
    );
    expect(taskManager.schedule).toHaveBeenCalledTimes(1);
    expect(getAuthenticatedUser).not.toHaveBeenCalled();
  });

  it('persists bulk executions as failed and does not schedule when no identity is attached', async () => {
    jest.mocked(publishFinishedWorkflowExecution).mockClear();
    (getAuthenticatedUser as jest.Mock).mockResolvedValueOnce(undefined);
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([['default:wf-a', { enabled: true }]])
    );
    mockBulkCreateWorkflowExecutions.mockImplementation(async (executions: Array<{ id: string }>) =>
      executions.map(({ id }) => ({ id }))
    );

    const result = await pluginStart.bulkScheduleWorkflow(
      [{ workflow: createWorkflow('wf-a'), context: { spaceId: 'default' } }],
      request
    );

    expect(mockBulkCreateWorkflowExecutions).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          workflowId: 'wf-a',
          status: 'failed',
          executedBy: UNKNOWN_EXECUTION_IDENTITY,
          error: {
            type: MISSING_EXECUTION_IDENTITY_ERROR_TYPE,
            message: MISSING_EXECUTION_IDENTITY_MESSAGE,
          },
        }),
      ],
      { refresh: 'wait_for' }
    );
    expect(taskManager.bulkSchedule).not.toHaveBeenCalled();
    expect(publishFinishedWorkflowExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: 'wf-a',
        status: 'failed',
        isTestRun: false,
      })
    );
    expect(result).toEqual([
      {
        status: 'scheduled',
        workflowExecutionId: expect.any(String),
      },
    ]);
  });

  it('rejects a stale service-account model when the stored workflow uses an unsupported run_as mode', async () => {
    mockGetWorkflowExecutionStates.mockResolvedValue(
      new Map([['default:wf-owner', workflowWithRunAs('owner')]])
    );
    const staleWorkflow = createWorkflow('wf-owner');
    if (staleWorkflow.definition) {
      staleWorkflow.definition.settings = { run_as: 'sa-1' };
    }

    const result = await pluginStart.bulkScheduleWorkflow(
      [{ workflow: staleWorkflow, context: { spaceId: 'default' } }],
      request
    );

    expect(result).toEqual([
      {
        status: 'error',
        error: { message: "Run as owner isn't supported on this path yet." },
      },
    ]);
    expect(mockBulkCreateWorkflowExecutions).not.toHaveBeenCalled();
  });
});
