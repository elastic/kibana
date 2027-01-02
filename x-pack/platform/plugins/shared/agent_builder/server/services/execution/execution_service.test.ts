/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lastValueFrom, of, Subject, throwError, toArray } from 'rxjs';
import { loggerMock } from '@kbn/logging-mocks';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { userProfileServiceMock } from '@kbn/core-user-profile-server-mocks';
import { inferenceMock } from '@kbn/inference-plugin/server/mocks';
import {
  InferenceConnectorType,
  InferenceTaskErrorCode,
  type InferenceConnector,
} from '@kbn/inference-common';
import type { SearchInferenceEndpointsPluginStart } from '@kbn/search-inference-endpoints/server';
import type { ChatEvent, ConverseInput } from '@kbn/agent-builder-common';
import {
  AgentBuilderErrorCode,
  AgentExecutionMode,
  CONVERSATION_SCHEMA_VERSION,
  ChatEventType,
  ChatTriggerMode,
  ConversationOriginType,
  ConversationParentRelation,
  ConversationRoundStatus,
  EventActorType,
  ExecutionStatus,
  TimelineEventType,
  createConversationBusyError,
  createConversationWriteConflictError,
  createRequestAbortedError,
  createAgentNotFoundError,
  isBadRequestError,
  isConversationBusyError,
  isConversationPausedError,
  isConversationWriteConflictError,
} from '@kbn/agent-builder-common';
import { AGENT_BUILDER_INFERENCE_FEATURE_ID } from '@kbn/agent-builder-common/constants';
import type { AgentExecution } from '@kbn/agent-builder-server/execution';
import type { AgentExecutionClient } from './persistence';
import type { AttachmentServiceStart } from '../attachments';
import {
  createAgentsServiceStartMock,
  createConversationClientMock,
  createEmptyConversation,
  createMockedAgentRegistry,
  createMockedInternalAgent,
  createRound,
} from '../../test_utils';
import { findConversationEvent } from './utils/chat_response';

// Mock persistence module
const mockExecutionClient: jest.Mocked<AgentExecutionClient> = {
  create: jest.fn(),
  get: jest.fn(),
  updateStatus: jest.fn(),
  createEventBatch: jest.fn(),
  publishBatchCount: jest.fn(),
  updateHeartbeat: jest.fn(),
  peek: jest.fn(),
  delete: jest.fn(),
  readEvents: jest.fn(),
  find: jest.fn().mockResolvedValue([]),
};

jest.mock('./persistence', () => ({
  createAgentExecutionClient: () => mockExecutionClient,
}));

const conflictError = () =>
  Object.assign(new Error('version conflict'), {
    statusCode: 409,
  });

// Mock execution_runner module
const mockHandleAgentExecution = jest.fn();
const mockCollectAndWriteEvents = jest.fn();

jest.mock('./execution_runner', () => ({
  handleAgentExecution: (...args: any[]) => mockHandleAgentExecution(...args),
  collectAndWriteEvents: (...args: any[]) => mockCollectAndWriteEvents(...args),
}));

// Mock abort monitor
jest.mock('./task/abort_monitor', () => ({
  AbortMonitor: jest.fn().mockImplementation(() => ({
    start: jest.fn(),
    stop: jest.fn(),
    getSignal: jest.fn().mockReturnValue(new AbortController().signal),
  })),
}));

// Mock heartbeat reporter
jest.mock('./task/heartbeat_reporter', () => ({
  HeartbeatReporter: jest.fn().mockImplementation(() => ({
    start: jest.fn(),
    stop: jest.fn(),
  })),
}));

const mockTaskManagerSchedule = jest.fn();
const mockTaskManagerEnsureScheduled = jest.fn();
const mockTaskManagerRemoveIfExists = jest.fn();
const mockTaskManagerRunSoon = jest.fn();

import { actionsMock } from '@kbn/actions-plugin/server/mocks';
import { createAgentExecutionService } from './execution_service';
import { CallbackDeliveryService } from './callback';
import { ABORT_WAIT_FOR_TERMINAL_TIMEOUT_MS, FOLLOW_POLL_INTERVAL_MS } from './constants';

describe('AgentExecutionService', () => {
  const logger = loggerMock.create();
  const elasticsearch = elasticsearchServiceMock.createStart();
  const taskManager = {
    schedule: mockTaskManagerSchedule,
    ensureScheduled: mockTaskManagerEnsureScheduled,
    removeIfExists: mockTaskManagerRemoveIfExists,
    runSoon: mockTaskManagerRunSoon,
  } as any;

  // Reports to a parent read the experimental features setting through this client.
  const uiSettings = {
    asScopedToClient: jest.fn().mockReturnValue({ get: jest.fn().mockResolvedValue(true) }),
  } as any;

  const savedObjects = {
    getScopedClient: jest.fn(),
  } as any;

  const meteringService = {
    reportExecution: jest.fn(),
  } as any;

  const attachmentsService: AttachmentServiceStart = {
    validateAttachmentInputs: jest.fn().mockImplementation(async (attachments) =>
      attachments?.map((attachment: { type: string; data: unknown }) => ({
        id: 'attachment-1',
        type: attachment.type,
        data: attachment.data,
      }))
    ),
    getTypeDefinition: jest.fn(),
    getRegisteredTypeIds: jest.fn().mockReturnValue([]),
    createStateManager: jest.fn(),
    mergeAttachmentInputs: jest.fn(),
  };

  const getSmlTypeDefinition = jest.fn((typeId: string) =>
    typeId === 'dashboard' ? { attachmentType: 'dashboard-attachment' } : undefined
  );

  const conversationClient = createConversationClientMock();
  const conversationService = {
    getScopedClient: jest.fn().mockImplementation(async () => conversationClient),
    getScopedClientAsUser: jest.fn().mockImplementation(async () => conversationClient),
  };

  const inference = inferenceMock.createStartContract();
  const getForFeature: jest.MockedFn<
    SearchInferenceEndpointsPluginStart['endpoints']['getForFeature']
  > = jest.fn();
  const searchInferenceEndpoints: SearchInferenceEndpointsPluginStart = {
    features: {
      register: jest.fn(),
      get: jest.fn(),
      getAll: jest.fn(),
      updateRecommendedEndpoints: jest.fn(),
    },
    endpoints: { getForFeature },
  };

  const agentRegistry = createMockedAgentRegistry();
  const agentService = createAgentsServiceStartMock();
  const callbackDeliveryService = new CallbackDeliveryService({
    actions: actionsMock.createSetup(),
    logger,
  });
  const resolveConversation = jest.spyOn(callbackDeliveryService, 'resolveConversation');
  const runOnBeforeNewConversation = jest.spyOn(
    callbackDeliveryService,
    'runOnBeforeNewConversation'
  );

  const service = createAgentExecutionService({
    logger,
    elasticsearch,
    security: {} as any,
    userProfile: userProfileServiceMock.createStart(),
    taskManager,
    inference,
    conversationService: conversationService as any,
    agentService,
    runAgent: jest.fn(),
    attachmentsService,
    getSmlTypeDefinition,
    uiSettings,
    savedObjects,
    meteringService,
    searchInferenceEndpoints,
    callbackDeliveryService,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    resolveConversation.mockResolvedValue(undefined);
    getForFeature.mockResolvedValue({ endpoints: [], warnings: [], soEntryFound: false });
    agentService.getRegistry.mockResolvedValue(agentRegistry);
    agentRegistry.get.mockResolvedValue(createMockedInternalAgent({ id: 'agent-1' }));
    (attachmentsService.validateAttachmentInputs as jest.Mock).mockImplementation(
      async (attachments) =>
        attachments?.map((attachment: { type: string; data: unknown }) => ({
          id: 'attachment-1',
          type: attachment.type,
          data: attachment.data,
        }))
    );
    mockExecutionClient.create.mockResolvedValue({
      executionId: 'test-id',
      '@timestamp': new Date().toISOString(),
      status: ExecutionStatus.scheduled,
      agentId: 'agent-1',
      executionMode: AgentExecutionMode.conversation,
      spaceId: 'default',
      agentParams: {
        nextInput: { message: 'hello' },
        conversationId: 'conv-1',
        roundId: 'round-1',
        conversationOperation: 'UPDATE',
        receivedAt: '2024-01-01T00:00:00.000Z',
      },
    });
  });

  describe('a background sub-agent finishing', () => {
    const request = httpServerMock.createKibanaRequest();
    const childRecord = {
      executionId: 'child-1',
      '@timestamp': new Date().toISOString(),
      status: ExecutionStatus.scheduled,
      agentId: 'child-agent',
      executionMode: AgentExecutionMode.standalone,
      spaceId: 'default',
      parentExecutionId: 'parent-1',
      owner: { id: 'profile-1', username: 'alice' },
      agentParams: { nextInput: { message: 'go' }, parentTriggerMode: ChatTriggerMode.Always },
    };

    let wakeRun: jest.SpyInstance;

    afterEach(() => {
      wakeRun.mockRestore();
    });

    it('wakes the parent conversation with its own request and leaves the retry to a task when it is busy', async () => {
      let finish!: () => void;
      mockHandleAgentExecution.mockResolvedValue(of());
      mockCollectAndWriteEvents.mockReturnValue(
        new Promise<{ batchCount: number }>(
          (resolve) => (finish = () => resolve({ batchCount: 0 }))
        )
      );
      mockExecutionClient.create.mockResolvedValueOnce(childRecord as never);
      mockExecutionClient.get.mockImplementation(async (id: string) =>
        id === 'parent-1'
          ? ({
              executionId: 'parent-1',
              agentId: 'parent-agent',
              executionMode: AgentExecutionMode.conversation,
              agentParams: { conversationId: 'parent-conv', nextInput: { message: 'start' } },
            } as never)
          : // Read back once the run settled, so the record carries its terminal status.
            ({ ...childRecord, status: ExecutionStatus.completed } as never)
      );
      conversationClient.get.mockResolvedValue({
        id: 'parent-conv',
        rounds: [],
        events: [],
        state: { background_executions: { 'child-1': { execution_id: 'child-1' } } },
      } as never);

      await service.executeAgent({
        mode: AgentExecutionMode.standalone,
        request,
        params: {
          agentId: 'child-agent',
          nextInput: { message: 'go' },
          parentExecutionId: 'parent-1',
          parentTriggerMode: ChatTriggerMode.Always,
        },
        useTaskManager: false,
      });

      wakeRun = jest
        .spyOn(service, 'maybeExecuteAgent')
        .mockRejectedValue(
          createConversationBusyError({ conversationId: 'parent-conv', activeExecutionId: 'other' })
        );
      finish();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(wakeRun).toHaveBeenCalledWith(
        expect.objectContaining({
          mode: AgentExecutionMode.conversation,
          request,
          useTaskManager: true,
          params: expect.objectContaining({
            conversationId: 'parent-conv',
            actor: expect.objectContaining({ id: 'child-agent' }),
          }),
        })
      );
      expect(mockTaskManagerEnsureScheduled).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'agent-wake-child-1',
          taskType: 'agent-builder:wake-parent',
          params: { childExecutionId: 'child-1' },
        }),
        { request, cloneApiKey: true }
      );
      expect(mockTaskManagerRemoveIfExists).not.toHaveBeenCalled();
    });
  });

  describe('executeAgent with an agent bound to a service account', () => {
    const boundAgent = createMockedInternalAgent({ id: 'agent-1', service_account_id: 'sa-1' });
    const checkPrivileges = jest.fn();
    const securityPlugin = {
      authz: {
        checkPrivilegesDynamicallyWithRequest: jest.fn().mockReturnValue(checkPrivileges),
        actions: { api: { get: (privilege: string) => `api:${privilege}` } },
      },
    } as any;
    const createBoundService = ({
      serviceAccountsEnabled = true,
      principalServiceAccountId,
    }: { serviceAccountsEnabled?: boolean; principalServiceAccountId?: string } = {}) =>
      createAgentExecutionService({
        logger,
        elasticsearch,
        security: {
          serviceAccounts: { isEnabled: () => serviceAccountsEnabled },
          authc: {
            getPrincipal: () =>
              principalServiceAccountId
                ? { type: 'service_account', serviceAccountId: principalServiceAccountId }
                : undefined,
          },
        } as any,
        userProfile: userProfileServiceMock.createStart(),
        taskManager,
        securityPlugin,
        inference,
        conversationService: conversationService as any,
        agentService,
        runAgent: jest.fn(),
        attachmentsService,
        uiSettings,
        savedObjects,
        meteringService,
        searchInferenceEndpoints,
        callbackDeliveryService,
        getSmlTypeDefinition,
      });
    const converse = (
      boundService: ReturnType<typeof createBoundService>,
      useTaskManager?: boolean,
      request = httpServerMock.createKibanaRequest()
    ) =>
      boundService.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        useTaskManager,
      });

    beforeEach(() => {
      agentRegistry.get.mockResolvedValue(boundAgent);
      checkPrivileges.mockResolvedValue({ hasAllRequested: true });
      mockExecutionClient.create.mockImplementation(async (params) => ({
        '@timestamp': new Date().toISOString(),
        status: ExecutionStatus.scheduled,
        ...params,
        agentParams: {
          ...params.agentParams,
          conversationId: 'conv-1',
          roundId: 'round-1',
          conversationOperation: 'UPDATE',
          receivedAt: '2024-01-01T00:00:00.000Z',
        },
      }));
    });

    it('checks the caller can use the agent before anything else', async () => {
      await converse(createBoundService(), true);

      expect(agentRegistry.get).toHaveBeenCalledWith('agent-1', { access: 'use' });
      expect(checkPrivileges).toHaveBeenCalledWith({
        kibana: ['api:agentBuilder:invokeBoundAgents'],
      });
    });

    it('refuses a caller without the invoke privilege before creating anything', async () => {
      checkPrivileges.mockResolvedValue({ hasAllRequested: false });

      await expect(converse(createBoundService(), true)).rejects.toMatchObject({
        meta: { statusCode: 403 },
        message: expect.stringContaining('service account "sa-1"'),
      });

      expect(mockExecutionClient.create).not.toHaveBeenCalled();
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
    });

    it('assertCanRunAgent applies the start-of-run check to a caller joining a run', async () => {
      const boundService = createBoundService();
      const request = httpServerMock.createKibanaRequest();

      await expect(
        boundService.assertCanRunAgent({ request, agentId: 'agent-1' })
      ).resolves.toBeUndefined();
      expect(agentRegistry.get).toHaveBeenCalledWith('agent-1', { access: 'use' });

      checkPrivileges.mockResolvedValue({ hasAllRequested: false });
      await expect(
        boundService.assertCanRunAgent({ request, agentId: 'agent-1' })
      ).rejects.toMatchObject({ meta: { statusCode: 403 } });
    });

    it('checks the privilege for the agent the conversation resolves to, not the requested one', async () => {
      resolveConversation.mockResolvedValueOnce({
        conversationId: 'investigation-1',
        agentId: 'agent-1',
      });
      conversationClient.get.mockResolvedValueOnce(
        createEmptyConversation({
          id: 'investigation-1',
          agent_id: 'agent-1',
          schema_version: CONVERSATION_SCHEMA_VERSION,
        })
      );
      agentRegistry.get.mockImplementation(async (agentId: string) =>
        agentId === 'agent-1' ? boundAgent : createMockedInternalAgent({ id: agentId })
      );
      checkPrivileges.mockResolvedValue({ hasAllRequested: false });

      await expect(
        createBoundService().executeAgent({
          mode: AgentExecutionMode.conversation,
          request: httpServerMock.createKibanaRequest(),
          params: {
            agentId: 'unbound-agent',
            origin: { type: ConversationOriginType.Slack, external_conversation_id: 'thread-1' },
            nextInput: { message: 'hello' },
          },
          useTaskManager: true,
        })
      ).rejects.toMatchObject({ meta: { statusCode: 403 } });

      expect(agentRegistry.get).toHaveBeenCalledWith('agent-1', { access: 'use' });
      expect(conversationClient.create).not.toHaveBeenCalled();
      expect(conversationClient.appendEvents).not.toHaveBeenCalled();
      expect(mockExecutionClient.create).not.toHaveBeenCalled();
    });

    it('refuses to run a bound agent in the background before creating anything', async () => {
      await expect(
        createBoundService().executeAgent({
          mode: AgentExecutionMode.standalone,
          request: httpServerMock.createKibanaRequest(),
          params: {
            agentId: 'agent-1',
            parentExecutionId: 'parent-1',
            parentTriggerMode: ChatTriggerMode.Always,
            nextInput: { message: 'hello' },
          },
          useTaskManager: true,
        })
      ).rejects.toMatchObject({
        meta: { statusCode: 400 },
        message: expect.stringContaining('cannot run in the background'),
      });

      expect(mockExecutionClient.create).not.toHaveBeenCalled();
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
    });

    it('refuses to run a bound agent while service accounts are disabled', async () => {
      await expect(
        converse(createBoundService({ serviceAccountsEnabled: false }), true)
      ).rejects.toMatchObject({
        meta: { statusCode: 403 },
        message: expect.stringContaining('disabled'),
      });

      expect(mockExecutionClient.create).not.toHaveBeenCalled();
    });

    it('records the service account on the execution and schedules the task with runAs', async () => {
      const result = await converse(createBoundService(), true);

      expect(mockExecutionClient.create).toHaveBeenCalledWith(
        expect.objectContaining({
          owner: { id: 'user-1', username: 'alice' },
          runAs: { type: 'service_account', serviceAccountId: 'sa-1' },
        })
      );
      expect(mockTaskManagerSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          params: { executionId: result.executionId },
          runAs: {
            workloadType: 'agent',
            workloadId: 'agent-1',
            spaceId: 'default',
            expectedServiceAccountId: 'sa-1',
          },
        }),
        undefined
      );
    });

    it('runs through Task Manager even when local execution was requested', async () => {
      await converse(createBoundService(), false);

      expect(mockTaskManagerSchedule).toHaveBeenCalledWith(
        expect.objectContaining({ runAs: expect.objectContaining({ workloadId: 'agent-1' }) }),
        undefined
      );
    });

    it('refuses runtime configuration overrides on a bound agent before creating anything', async () => {
      await expect(
        createBoundService().executeAgent({
          mode: AgentExecutionMode.conversation,
          request: httpServerMock.createKibanaRequest(),
          params: {
            agentId: 'agent-1',
            nextInput: { message: 'hello' },
            configurationOverrides: { tools: [{ tool_ids: ['*'] }] },
          },
          useTaskManager: true,
        })
      ).rejects.toMatchObject({
        meta: { statusCode: 403 },
        message: expect.stringContaining('configuration overrides'),
      });

      expect(mockExecutionClient.create).not.toHaveBeenCalled();
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
    });

    it('accepts runtime configuration overrides from a request already running as the account', async () => {
      await createBoundService({ principalServiceAccountId: 'sa-1' }).executeAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        params: {
          agentId: 'agent-1',
          nextInput: { message: 'hello' },
          configurationOverrides: { instructions: 'be brief' },
        },
        useTaskManager: true,
      });

      expect(mockExecutionClient.create).toHaveBeenCalledWith(
        expect.objectContaining({ runAs: { type: 'service_account', serviceAccountId: 'sa-1' } })
      );
    });

    describe('when the request already runs as the bound service account', () => {
      const sameAccount = () => createBoundService({ principalServiceAccountId: 'sa-1' });

      it('runs inline instead of nesting a Task Manager task when local execution was requested', async () => {
        mockHandleAgentExecution.mockResolvedValue(of());
        mockCollectAndWriteEvents.mockResolvedValue({ batchCount: 0 });
        const request = httpServerMock.createKibanaRequest();

        const result = await converse(sameAccount(), false, request);

        expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
        expect(mockExecutionClient.create).toHaveBeenCalledWith(
          expect.objectContaining({
            runAs: { type: 'service_account', serviceAccountId: 'sa-1' },
          })
        );
        expect(mockHandleAgentExecution).toHaveBeenCalledWith(
          expect.objectContaining({
            request,
            execution: expect.objectContaining({ executionId: result.executionId }),
          })
        );
      });

      it('runs inline for a fake request, as an unbound agent would', async () => {
        mockHandleAgentExecution.mockResolvedValue(of());
        mockCollectAndWriteEvents.mockResolvedValue({ batchCount: 0 });
        const fakeRequest = Object.assign(httpServerMock.createKibanaRequest(), {
          isFakeRequest: true,
        });

        await converse(sameAccount(), undefined, fakeRequest);

        expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
        expect(mockHandleAgentExecution).toHaveBeenCalled();
      });

      it('still schedules with runAs and without the request when Task Manager is used', async () => {
        await converse(sameAccount(), true);

        expect(mockTaskManagerSchedule).toHaveBeenCalledWith(
          expect.objectContaining({ runAs: expect.objectContaining({ workloadId: 'agent-1' }) }),
          undefined
        );
      });

      it('still forces Task Manager for a request of another service account', async () => {
        await converse(createBoundService({ principalServiceAccountId: 'sa-other' }), false);

        expect(mockTaskManagerSchedule).toHaveBeenCalledWith(
          expect.objectContaining({ runAs: expect.objectContaining({ workloadId: 'agent-1' }) }),
          undefined
        );
        expect(mockHandleAgentExecution).not.toHaveBeenCalled();
      });
    });

    it('leaves an unbound agent on the caller credentials', async () => {
      agentRegistry.get.mockResolvedValue(createMockedInternalAgent({ id: 'agent-1' }));
      const request = httpServerMock.createKibanaRequest();

      await createBoundService().executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        useTaskManager: true,
      });

      expect(checkPrivileges).not.toHaveBeenCalled();
      expect(mockExecutionClient.create).toHaveBeenCalledWith(
        expect.not.objectContaining({ runAs: expect.anything() })
      );
      expect(mockTaskManagerSchedule).toHaveBeenCalledWith(expect.anything(), {
        request,
        cloneApiKey: true,
      });
    });
  });

  describe('executeAgent (TM mode)', () => {
    it('should create an execution document and schedule a task', async () => {
      const request = httpServerMock.createKibanaRequest();

      const result = await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: {
          agentId: 'agent-1',
          nextInput: { message: 'hello' },
        },
        useTaskManager: true,
      });

      expect(result.executionId).toBeDefined();
      expect(result.events$).toBeDefined();

      expect(mockExecutionClient.create).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId: 'agent-1',
          spaceId: 'default',
          owner: { id: 'user-1', username: 'alice' },
          agentParams: expect.objectContaining({
            agentId: 'agent-1',
            nextInput: { message: 'hello' },
          }),
        })
      );

      expect(mockTaskManagerSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          taskType: 'agent-builder:run-agent',
          params: { executionId: result.executionId },
          scope: ['agent-builder'],
        }),
        { request, cloneApiKey: true }
      );
      expect(mockTaskManagerRunSoon).not.toHaveBeenCalled();
    });

    it('requests an immediate claim of the scheduled task when asked to', async () => {
      mockTaskManagerRunSoon.mockResolvedValue({ id: 'task-id' });

      const result = await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        params: {
          agentId: 'agent-1',
          nextInput: { message: 'hello' },
        },
        useTaskManager: true,
        requestImmediateClaim: true,
      });

      expect(mockTaskManagerRunSoon).toHaveBeenCalledWith(`agent-${result.executionId}`, {
        requestImmediateClaim: true,
      });
      expect(mockTaskManagerRunSoon.mock.invocationCallOrder[0]).toBeGreaterThan(
        mockTaskManagerSchedule.mock.invocationCallOrder[0]
      );
    });

    it('does not fail the execution when the immediate claim request fails', async () => {
      mockTaskManagerRunSoon.mockRejectedValue(new Error('task is already running'));

      const result = await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        params: {
          agentId: 'agent-1',
          nextInput: { message: 'hello' },
        },
        useTaskManager: true,
        requestImmediateClaim: true,
      });
      await new Promise(process.nextTick);

      expect(result.executionId).toBeDefined();
      expect(logger.debug).toHaveBeenCalledWith(
        expect.stringContaining('Could not request an immediate claim')
      );
    });
  });

  describe('owner attribution', () => {
    it('pins a service account owner with its principal type on the execution', async () => {
      conversationClient.getUser.mockReturnValueOnce({
        id: 'service_account:kibana/automation',
        username: 'kibana/automation',
        type: 'service_account',
        isAdmin: true,
      });
      const request = httpServerMock.createKibanaRequest();

      await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        useTaskManager: true,
      });

      expect(mockExecutionClient.create.mock.calls[0][0].owner).toEqual({
        id: 'service_account:kibana/automation',
        username: 'kibana/automation',
        type: 'service_account',
      });
    });
  });

  describe('executeAgent with a caller-provided executionId', () => {
    it('throws when an execution with the same id already exists, regardless of its status', async () => {
      mockExecutionClient.create.mockRejectedValueOnce(conflictError());
      const request = httpServerMock.createKibanaRequest();

      await expect(
        service.executeAgent({
          mode: AgentExecutionMode.conversation,
          request,
          executionId: 'exec-1',
          params: {
            agentId: 'agent-1',
            nextInput: { message: 'hello' },
          },
          useTaskManager: true,
        })
      ).rejects.toThrow('Execution with id exec-1 already exists');
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
    });
  });

  describe('executeAgent (local mode)', () => {
    it('should create an execution document and execute locally', async () => {
      const request = httpServerMock.createKibanaRequest();
      const fakeEvent: ChatEvent = {
        type: 'message_chunk',
        data: { message_id: 'm1', text_chunk: 'hello' },
      } as any;

      mockHandleAgentExecution.mockResolvedValue(of(fakeEvent));
      mockCollectAndWriteEvents.mockResolvedValue({ batchCount: 0 });

      const result = await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: {
          agentId: 'agent-1',
          nextInput: { message: 'hello' },
        },
        useTaskManager: false,
      });

      expect(result.executionId).toBeDefined();
      expect(result.events$).toBeDefined();

      // Should have created the execution doc
      expect(mockExecutionClient.create).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId: 'agent-1',
        })
      );

      // Should NOT have scheduled a TM task
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();

      // Should have updated status to running, marking the execution as stored in batches
      expect(mockExecutionClient.updateStatus).toHaveBeenCalledWith(
        result.executionId,
        ExecutionStatus.running,
        { batchCount: 0 }
      );

      // Should have called handleAgentExecution
      expect(mockHandleAgentExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          request,
          execution: expect.objectContaining({
            executionId: result.executionId,
            agentId: 'agent-1',
          }),
        })
      );
    });

    it("stores the workflow execution id with the execution's params, for round telemetry", async () => {
      const request = httpServerMock.createKibanaRequest();
      mockHandleAgentExecution.mockResolvedValue(of());
      mockCollectAndWriteEvents.mockResolvedValue({ batchCount: 0 });

      await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: {
          agentId: 'agent-1',
          nextInput: { message: 'hello' },
          workflowExecutionId: 'workflow-run-1',
        },
        useTaskManager: false,
      });

      expect(mockExecutionClient.create).toHaveBeenCalledWith(
        expect.objectContaining({
          agentParams: expect.objectContaining({ workflowExecutionId: 'workflow-run-1' }),
        })
      );
    });

    it('validates attachments and throws on invalid attachment', async () => {
      (attachmentsService.validateAttachmentInputs as jest.Mock).mockRejectedValue(
        new Error('Attachment validation failed: boom')
      );

      const request = httpServerMock.createKibanaRequest();

      await expect(
        service.executeAgent({
          mode: AgentExecutionMode.conversation,
          request,
          params: {
            agentId: 'agent-1',
            nextInput: {
              message: 'hello',
              attachments: [{ type: 'some_type', data: { foo: 'bar' } }],
            },
          },
        })
      ).rejects.toThrow('Attachment validation failed: boom');

      expect(attachmentsService.validateAttachmentInputs).toHaveBeenCalledWith(
        [{ type: 'some_type', data: { foo: 'bar' } }],
        request
      );
      expect(mockExecutionClient.create).not.toHaveBeenCalled();
    });

    describe('items linked in the message', () => {
      const execute = (message: string, attachments?: unknown[]) =>
        service.executeAgent({
          mode: AgentExecutionMode.conversation,
          request: httpServerMock.createKibanaRequest(),
          params: { agentId: 'agent-1', nextInput: { message, attachments } as any },
        });
      const validated = () => {
        const inputs = (
          attachmentsService.validateAttachmentInputs as jest.Mock
        ).mock.calls.flatMap(([attachments]) => attachments ?? []);
        return inputs.length > 0 ? inputs : undefined;
      };

      it('attaches them by reference', async () => {
        await execute(
          'See [#dashboard/Sales](sml://dashboard%3Adash-1) and [#x](sml://dashboard:dash-2)'
        );

        expect(validated()).toEqual([
          { type: 'dashboard-attachment', origin: 'dash-1', description: 'dashboard/Sales' },
          { type: 'dashboard-attachment', origin: 'dash-2', description: 'x' },
        ]);
      });

      it('adds them after the attachments of the request, once each', async () => {
        const attachment = { type: 'some_type', data: { foo: 'bar' } };

        await execute('[a](sml://dashboard:dash-1) [b](sml://dashboard:dash-1)', [attachment]);

        expect(validated()).toEqual([
          attachment,
          { type: 'dashboard-attachment', origin: 'dash-1', description: 'a' },
        ]);
      });

      it('reads escaped labels after many brackets without slowing down', async () => {
        await execute(
          `${'['.repeat(200_000)} [#dashboard/\\[Elastic\\] Rules](sml://dashboard:dash-2)`
        );

        expect(validated()).toEqual([
          {
            type: 'dashboard-attachment',
            origin: 'dash-2',
            description: 'dashboard/[Elastic] Rules',
          },
        ]);
      });

      // The pattern used to take about 40 seconds on this input, so the Jest timeout guards it.
      it('does not slow down on text with many brackets and no links', async () => {
        await execute('['.repeat(200_000));

        expect(validated()).toBeUndefined();
      }, 10_000);

      it('does not attach link-shaped text inside an escaped label', async () => {
        await execute(
          '[#dashboard/Report \\](sml://dashboard:private-id)](sml://dashboard:real-id)'
        );

        expect(validated()).toEqual([
          {
            type: 'dashboard-attachment',
            origin: 'real-id',
            description: 'dashboard/Report ](sml://dashboard:private-id)',
          },
        ]);
      });

      it('still attaches a link whose label ends in a backslash', async () => {
        await execute('[#dashboard/Back\\\\](sml://dashboard:dash-9)');

        expect(validated()).toEqual([
          { type: 'dashboard-attachment', origin: 'dash-9', description: 'dashboard/Back\\' },
        ]);
      });

      it('attaches at most 30 linked items, in the order they appear', async () => {
        const links = Array.from(
          { length: 40 },
          (_, index) => `[a](sml://dashboard:dash-${index + 1})`
        );

        await execute(links.join(' '));

        const origins = (validated() as Array<{ origin: string }>).map(({ origin }) => origin);
        expect(origins).toHaveLength(30);
        expect(origins[0]).toBe('dash-1');
        expect(origins[29]).toBe('dash-30');
      });

      it('sends the message without the linked items that cannot be attached', async () => {
        (attachmentsService.validateAttachmentInputs as jest.Mock).mockImplementation(
          async (attachments: Array<{ origin?: string }> | undefined) => {
            if (attachments?.some(({ origin }) => origin === 'dash-1')) {
              throw new Error('Failed to resolve content from origin');
            }
            return attachments;
          }
        );

        await execute('[a](sml://dashboard:dash-1) [b](sml://dashboard:dash-2)');

        expect(mockExecutionClient.create).toHaveBeenCalled();
        expect(validated()).toContainEqual(expect.objectContaining({ origin: 'dash-2' }));
      });

      it('skips types that cannot be attached and ids that are not entry ids', async () => {
        await execute('[a](sml://visualization:vis-1) [b](sml://dashboard) [c](sml://dashboard%)');

        expect(validated()).toBeUndefined();
      });
    });

    it('should return a live observable that emits events from the agent stream', async () => {
      const request = httpServerMock.createKibanaRequest();
      const eventsSubject = new Subject<ChatEvent>();
      const fakeEvent: ChatEvent = {
        type: 'message_chunk',
        data: { message_id: 'm1', text_chunk: 'hello' },
      } as any;

      mockHandleAgentExecution.mockResolvedValue(eventsSubject.asObservable());
      mockCollectAndWriteEvents.mockImplementation(({ events$ }: { events$: any }) => {
        return new Promise<{ batchCount: number }>((resolve) => {
          events$.subscribe({ complete: () => resolve({ batchCount: 0 }) });
        });
      });

      const { events$, conversationId } = await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        useTaskManager: false,
      });

      const receivedEvents: ChatEvent[] = [];
      events$.subscribe({ next: (e) => receivedEvents.push(e) });

      eventsSubject.next(fakeEvent);
      eventsSubject.complete();

      // Allow microtasks to settle
      await new Promise((resolve) => setTimeout(resolve, 10));

      // The request created the conversation, so its id is reported before the run's own events.
      expect(receivedEvents).toEqual([
        { type: ChatEventType.conversationIdSet, data: { conversation_id: conversationId } },
        fakeEvent,
      ]);
    });

    it('does not report a conversation id for a run that continues an existing conversation', async () => {
      const request = httpServerMock.createKibanaRequest();
      const eventsSubject = new Subject<ChatEvent>();

      const existing = createEmptyConversation({ id: 'conversation-1', agent_id: 'agent-1' });
      conversationClient.exists.mockResolvedValue(true);
      conversationClient.get.mockResolvedValue(existing);
      mockHandleAgentExecution.mockResolvedValue(eventsSubject.asObservable());

      const { events$, conversationId } = await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: {
          agentId: 'agent-1',
          conversationId: existing.id,
          nextInput: { message: 'hello' },
        },
        useTaskManager: false,
      });

      const receivedEvents: ChatEvent[] = [];
      events$.subscribe({ next: (event) => receivedEvents.push(event) });

      eventsSubject.complete();
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(receivedEvents).toEqual([]);
      // Reported on the result whether or not the event was emitted, so a caller that never
      // reads the stream still learns the conversation.
      expect(conversationId).toBe(existing.id);
    });

    it('rejects a new conversation for an agent the caller cannot use, before storing anything', async () => {
      const request = httpServerMock.createKibanaRequest();
      conversationClient.exists.mockResolvedValue(false);
      agentRegistry.get.mockRejectedValue(createAgentNotFoundError({ agentId: 'missing-agent' }));

      await expect(
        service.executeAgent({
          mode: AgentExecutionMode.conversation,
          request,
          params: {
            agentId: 'missing-agent',
            conversationId: 'new-conversation',
            autoCreateConversationWithId: true,
            nextInput: { message: 'hello' },
          },
          useTaskManager: false,
        })
      ).rejects.toThrow('Agent missing-agent not found');

      expect(agentRegistry.get).toHaveBeenCalledWith('missing-agent', { access: 'use' });
      expect(conversationClient.create).not.toHaveBeenCalled();
      expect(mockExecutionClient.create).not.toHaveBeenCalled();
    });

    it('does not re-check the agent when continuing an existing conversation', async () => {
      const request = httpServerMock.createKibanaRequest();
      const existing = createEmptyConversation({ id: 'conversation-1', agent_id: 'agent-1' });
      conversationClient.exists.mockResolvedValue(true);
      conversationClient.get.mockResolvedValue(existing);
      mockHandleAgentExecution.mockResolvedValue(of());

      await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: {
          agentId: 'agent-1',
          conversationId: existing.id,
          autoCreateConversationWithId: true,
          nextInput: { message: 'hello' },
        },
        useTaskManager: false,
      });

      // `resolveExecutionIdentity` now reads the agent with use access on every run, continuing
      // conversations included; this guard only adds the read on the `trigger_mode: 'never'`
      // path, which never reaches it.
      expect(agentRegistry.get).toHaveBeenCalledWith('agent-1', { access: 'use' });
      expect(agentRegistry.get).toHaveBeenCalledTimes(1);
    });
  });

  describe('executeAgent without input', () => {
    const execute = (nextInput: ConverseInput) =>
      service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        params: { agentId: 'agent-1', nextInput },
        useTaskManager: false,
      });

    beforeEach(() => {
      mockHandleAgentExecution.mockResolvedValue(of());
      mockCollectAndWriteEvents.mockResolvedValue({ batchCount: 0 });
    });

    it.each<[string, ConverseInput]>([
      ['an empty message', { message: '' }],
      ['a whitespace-only message', { message: '   ' }],
      ['no message, attachment or prompt response', {}],
      ['only empty collections', { message: '', attachments: [], prompts: {} }],
    ])('refuses %s as a bad request, before anything is written', async (_, nextInput) => {
      const error = await execute(nextInput).catch((e) => e);

      expect(isBadRequestError(error)).toBe(true);
      expect(error.message).toBe(
        'No input was provided: a message, attachments or prompt responses are required'
      );
      expect(attachmentsService.validateAttachmentInputs).not.toHaveBeenCalled();
      expect(conversationClient.create).not.toHaveBeenCalled();
      expect(conversationClient.appendEvents).not.toHaveBeenCalled();
      expect(mockExecutionClient.create).not.toHaveBeenCalled();
    });

    const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

    it('accepts attachments without a message', async () => {
      const { executionId } = await execute({
        message: '',
        attachments: [{ type: 'some_type', data: { foo: 'bar' } }],
      });
      await settle();

      expect(mockExecutionClient.create).toHaveBeenCalledTimes(1);
      expect(mockExecutionClient.updateStatus).toHaveBeenLastCalledWith(
        executionId,
        ExecutionStatus.completed,
        { batchCount: 0 }
      );
    });

    it('accepts prompt responses without a message', async () => {
      const { executionId } = await execute({ prompts: { 'prompt-1': { allow: true } } });
      await settle();

      expect(mockExecutionClient.create).toHaveBeenCalledTimes(1);
      expect(mockExecutionClient.updateStatus).toHaveBeenLastCalledWith(
        executionId,
        ExecutionStatus.completed,
        { batchCount: 0 }
      );
    });
  });

  describe('executeAgent (local mode) — execution status alignment', () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

    it('records aborted (not failed) when the live stream errors with RequestAbortedError', async () => {
      const request = httpServerMock.createKibanaRequest();
      const aborted = createRequestAbortedError('Converse request was aborted');
      mockHandleAgentExecution.mockResolvedValue(throwError(() => aborted));
      mockCollectAndWriteEvents.mockRejectedValue(aborted);

      const { executionId } = await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        useTaskManager: false,
      });
      await settle();

      expect(mockExecutionClient.updateStatus).toHaveBeenLastCalledWith(
        executionId,
        ExecutionStatus.aborted,
        { error: expect.objectContaining({ code: AgentBuilderErrorCode.requestAborted }) }
      );
    });

    it('records failed when the live stream errors with any other error', async () => {
      const request = httpServerMock.createKibanaRequest();
      const failure = new Error('llm exploded');
      mockHandleAgentExecution.mockResolvedValue(throwError(() => failure));
      mockCollectAndWriteEvents.mockRejectedValue(failure);

      const { executionId } = await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        useTaskManager: false,
      });
      await settle();

      expect(mockExecutionClient.updateStatus).toHaveBeenLastCalledWith(
        executionId,
        ExecutionStatus.failed,
        { error: expect.objectContaining({ message: 'llm exploded' }) }
      );
    });

    it('records failed with the error when the setup rejects before the stream exists, then rethrows', async () => {
      const request = httpServerMock.createKibanaRequest();
      mockHandleAgentExecution.mockRejectedValue(new Error('registry down'));

      await expect(
        service.executeAgent({
          mode: AgentExecutionMode.conversation,
          request,
          params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
          useTaskManager: false,
        })
      ).rejects.toThrow('registry down');

      const statuses = mockExecutionClient.updateStatus.mock.calls.map(([, status]) => status);
      expect(statuses).toEqual([ExecutionStatus.running, ExecutionStatus.failed]);
      expect(mockExecutionClient.updateStatus).toHaveBeenLastCalledWith(
        expect.any(String),
        ExecutionStatus.failed,
        { error: expect.objectContaining({ message: 'registry down' }) }
      );
    });

    it('records the response and the batch count with the completed status', async () => {
      const request = httpServerMock.createKibanaRequest();
      mockHandleAgentExecution.mockResolvedValue(of());
      mockCollectAndWriteEvents.mockResolvedValue({
        batchCount: 1,
        response: { message: 'done' },
      });

      const { executionId } = await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        useTaskManager: false,
      });
      await settle();

      expect(mockExecutionClient.updateStatus).toHaveBeenLastCalledWith(
        executionId,
        ExecutionStatus.completed,
        { response: { message: 'done' }, batchCount: 1 }
      );
    });

    it('records the batches created before a failure with the failed status', async () => {
      const request = httpServerMock.createKibanaRequest();
      mockHandleAgentExecution.mockResolvedValue(of());
      mockCollectAndWriteEvents.mockImplementation(
        async ({ onBatchCreated }: { onBatchCreated?: (batchCount: number) => void }) => {
          onBatchCreated?.(1);
          onBatchCreated?.(2);
          throw new Error('llm exploded');
        }
      );

      const { executionId } = await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        useTaskManager: false,
      });
      await settle();

      expect(mockExecutionClient.updateStatus).toHaveBeenLastCalledWith(
        executionId,
        ExecutionStatus.failed,
        { error: expect.objectContaining({ message: 'llm exploded' }), batchCount: 2 }
      );
    });

    it('records a failure and rethrows when the execution cannot be marked as running', async () => {
      const request = httpServerMock.createKibanaRequest();
      mockExecutionClient.updateStatus.mockRejectedValueOnce(new Error('mapping'));

      await expect(
        service.executeAgent({
          mode: AgentExecutionMode.conversation,
          request,
          params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
          useTaskManager: false,
        })
      ).rejects.toThrow('mapping');

      expect(mockHandleAgentExecution).not.toHaveBeenCalled();
      expect(mockExecutionClient.updateStatus).toHaveBeenLastCalledWith(
        expect.any(String),
        ExecutionStatus.failed,
        { error: expect.objectContaining({ message: 'mapping' }) }
      );
    });

    it('records aborted when the setup rejects with RequestAbortedError', async () => {
      const request = httpServerMock.createKibanaRequest();
      mockHandleAgentExecution.mockRejectedValue(createRequestAbortedError('stop'));

      await expect(
        service.executeAgent({
          mode: AgentExecutionMode.conversation,
          request,
          params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
          useTaskManager: false,
        })
      ).rejects.toThrow();

      expect(mockExecutionClient.updateStatus).toHaveBeenLastCalledWith(
        expect.any(String),
        ExecutionStatus.aborted,
        { error: expect.objectContaining({ code: AgentBuilderErrorCode.requestAborted }) }
      );
    });
  });

  describe('executeAgent (auto-detection)', () => {
    it('should run locally when request.isFakeRequest is true', async () => {
      const request = httpServerMock.createKibanaRequest();
      // Simulate a fakeRequest (running on TM already)
      Object.defineProperty(request, 'isFakeRequest', { value: true });

      mockHandleAgentExecution.mockResolvedValue(of());
      mockCollectAndWriteEvents.mockResolvedValue({ batchCount: 0 });

      const result = await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        // useTaskManager NOT provided -> auto-detect
      });

      expect(result.executionId).toBeDefined();
      // Should NOT schedule a TM task
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
      // Should have updated status to running (local path)
      expect(mockExecutionClient.updateStatus).toHaveBeenCalledWith(
        result.executionId,
        ExecutionStatus.running,
        { batchCount: 0 }
      );
    });

    it('should run on TM by default for a regular request', async () => {
      const request = httpServerMock.createKibanaRequest();

      const result = await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        // useTaskManager NOT provided -> auto-detect
      });

      expect(result.executionId).toBeDefined();
      // Should have scheduled a TM task
      expect(mockTaskManagerSchedule).toHaveBeenCalled();
      // Should NOT have called handleAgentExecution (remote path)
      expect(mockHandleAgentExecution).not.toHaveBeenCalled();
    });

    it('should honour explicit useTaskManager=true even when isFakeRequest is true', async () => {
      const request = httpServerMock.createKibanaRequest();
      Object.defineProperty(request, 'isFakeRequest', { value: true });

      const result = await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        useTaskManager: true,
      });

      expect(result.executionId).toBeDefined();
      // Should have scheduled a TM task despite fakeRequest
      expect(mockTaskManagerSchedule).toHaveBeenCalled();
    });

    it('should honour explicit useTaskManager=false for a regular request', async () => {
      const request = httpServerMock.createKibanaRequest();

      mockHandleAgentExecution.mockResolvedValue(of());
      mockCollectAndWriteEvents.mockResolvedValue({ batchCount: 0 });

      const result = await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        useTaskManager: false,
      });

      expect(result.executionId).toBeDefined();
      // Should NOT schedule a TM task
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
      // Should have run locally
      expect(mockHandleAgentExecution).toHaveBeenCalled();
    });
  });

  describe('abortExecution', () => {
    afterEach(() => {
      // the wait-for-terminal tests install persistent peek/readEvents answers
      mockExecutionClient.peek.mockReset();
      mockExecutionClient.readEvents.mockReset();
    });

    it('should update status to aborted for running execution', async () => {
      mockExecutionClient.peek
        .mockResolvedValueOnce({ status: ExecutionStatus.running, cursor: 0 })
        .mockResolvedValue({ status: ExecutionStatus.aborted, cursor: 1 });
      mockExecutionClient.readEvents.mockResolvedValue({
        events: [{ type: 'execution_aborted', id: 'r1::execution_aborted' } as never],
        cursor: 1,
      });

      const result = await service.abortExecution('exec-1');

      expect(mockExecutionClient.updateStatus).toHaveBeenCalledWith(
        'exec-1',
        ExecutionStatus.aborted,
        { abortReason: { source: 'api' } }
      );
      expect(result).toEqual({ acknowledged: true, terminalPersisted: true });
    });

    it('waits for the terminal event to land on the execution document, reading only new events', async () => {
      mockExecutionClient.peek
        .mockResolvedValueOnce({ status: ExecutionStatus.running, cursor: 3 })
        .mockResolvedValueOnce({ status: ExecutionStatus.aborted, cursor: 3 })
        .mockResolvedValueOnce({ status: ExecutionStatus.aborted, cursor: 5 });
      mockExecutionClient.readEvents.mockResolvedValue({
        events: [
          { type: 'tool_call' } as never,
          { type: 'execution_aborted', id: 'r1::execution_aborted' } as never,
        ],
        cursor: 5,
      });

      const result = await service.abortExecution('exec-1');

      expect(result.terminalPersisted).toBe(true);
      expect(mockExecutionClient.readEvents).toHaveBeenCalledTimes(1);
      expect(mockExecutionClient.readEvents).toHaveBeenCalledWith('exec-1', 3);
    });

    it('waits for the terminal event from the cursor read before the abort', async () => {
      // first peek: before the abort. Second peek: inside the wait, the cursor has moved by one
      // batch, which holds more than one event.
      mockExecutionClient.peek
        .mockResolvedValueOnce({ status: ExecutionStatus.running, cursor: 4 })
        .mockResolvedValueOnce({ status: ExecutionStatus.aborted, cursor: 5 });
      mockExecutionClient.readEvents.mockResolvedValueOnce({
        events: [
          { type: 'tool_call' } as never,
          { type: 'execution_aborted', id: 'r1::execution_aborted' } as never,
        ],
        cursor: 5,
      });

      const result = await service.abortExecution('exec-1');

      expect(mockExecutionClient.get).not.toHaveBeenCalled();
      expect(mockExecutionClient.readEvents).toHaveBeenCalledWith('exec-1', 4);
      expect(result).toEqual({ acknowledged: true, terminalPersisted: true });
    });

    it('keeps waiting from the cursor each read returns', async () => {
      mockExecutionClient.peek
        .mockResolvedValueOnce({ status: ExecutionStatus.running, cursor: 1 })
        .mockResolvedValueOnce({ status: ExecutionStatus.aborted, cursor: 2 })
        .mockResolvedValueOnce({ status: ExecutionStatus.aborted, cursor: 3 });
      mockExecutionClient.readEvents
        .mockResolvedValueOnce({
          events: [{ type: 'tool_call' } as never, { type: 'tool_result' } as never],
          cursor: 2,
        })
        .mockResolvedValueOnce({
          events: [{ type: 'execution_aborted', id: 'r1::execution_aborted' } as never],
          cursor: 3,
        });

      jest.useFakeTimers();
      try {
        const promise = service.abortExecution('exec-1');
        await jest.advanceTimersByTimeAsync(FOLLOW_POLL_INTERVAL_MS);

        expect(await promise).toEqual({ acknowledged: true, terminalPersisted: true });
        expect(mockExecutionClient.readEvents.mock.calls).toEqual([
          ['exec-1', 1],
          ['exec-1', 2],
        ]);
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not wait when asked not to, or when the execution had not started', async () => {
      mockExecutionClient.peek.mockResolvedValue({
        status: ExecutionStatus.running,
        cursor: 0,
      });
      expect(await service.abortExecution('exec-1', { waitForTerminal: false })).toEqual({
        acknowledged: true,
        terminalPersisted: false,
      });
      // the read made before the abort, and nothing after it
      expect(mockExecutionClient.peek).toHaveBeenCalledTimes(1);
      expect(mockExecutionClient.readEvents).not.toHaveBeenCalled();

      mockExecutionClient.peek.mockClear();
      mockExecutionClient.peek.mockResolvedValue({
        status: ExecutionStatus.scheduled,
        cursor: 0,
      });
      expect(await service.abortExecution('exec-2')).toEqual({
        acknowledged: true,
        terminalPersisted: false,
      });
      expect(mockExecutionClient.peek).toHaveBeenCalledTimes(1);
      expect(mockExecutionClient.readEvents).not.toHaveBeenCalled();
    });

    it('reports terminalPersisted=false when the record never lands within the bound', async () => {
      jest.useFakeTimers();
      try {
        mockExecutionClient.peek
          .mockResolvedValueOnce({ status: ExecutionStatus.running, cursor: 0 })
          .mockResolvedValue({ status: ExecutionStatus.aborted, cursor: 0 });

        const promise = service.abortExecution('exec-1');
        await jest.advanceTimersByTimeAsync(ABORT_WAIT_FOR_TERMINAL_TIMEOUT_MS + 1000);

        expect(await promise).toEqual({ acknowledged: true, terminalPersisted: false });
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('did not record its interruption')
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it('should warn and no-op for a non-existent execution', async () => {
      mockExecutionClient.peek.mockResolvedValue(undefined);

      await expect(service.abortExecution('exec-1')).resolves.toEqual({
        acknowledged: false,
        terminalPersisted: false,
      });
      expect(mockExecutionClient.updateStatus).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalled();
    });

    it('should quietly no-op for a terminal execution', async () => {
      mockExecutionClient.peek.mockResolvedValue({
        status: ExecutionStatus.completed,
        cursor: 0,
      });

      await expect(service.abortExecution('exec-1')).resolves.toEqual({
        acknowledged: false,
        terminalPersisted: false,
      });
      expect(mockExecutionClient.updateStatus).not.toHaveBeenCalled();
      expect(logger.warn).not.toHaveBeenCalled();
    });
  });

  describe('abort reasons', () => {
    afterEach(() => {
      // both tests install a persistent peek answer
      mockExecutionClient.peek.mockReset();
    });

    it('records the reason given to abortExecution', async () => {
      mockExecutionClient.peek.mockResolvedValue({
        status: ExecutionStatus.running,
        cursor: 0,
      });

      await service.abortExecution('exec-1', {
        reason: {
          source: 'api',
          actor: { type: EventActorType.user, id: 'u1', username: 'alice' },
        },
        waitForTerminal: false,
      });

      expect(mockExecutionClient.updateStatus).toHaveBeenCalledWith(
        'exec-1',
        ExecutionStatus.aborted,
        {
          abortReason: {
            source: 'api',
            actor: { type: EventActorType.user, id: 'u1', username: 'alice' },
          },
        }
      );
    });

    it('records a caller abort when the provided signal fires, cascading the original actor', async () => {
      const request = httpServerMock.createKibanaRequest();
      mockHandleAgentExecution.mockResolvedValue(of());
      mockCollectAndWriteEvents.mockResolvedValue({ batchCount: 0 });
      const abortController = new AbortController();

      await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: {
          agentId: 'agent-1',
          nextInput: { message: 'hello' },
          parentExecutionId: 'parent-1',
        },
        useTaskManager: false,
        abortSignal: abortController.signal,
      });
      mockExecutionClient.peek.mockResolvedValue({
        status: ExecutionStatus.running,
        cursor: 0,
      });

      abortController.abort({
        source: 'api',
        actor: { type: EventActorType.user, id: 'u1', username: 'alice' },
      });
      await new Promise((resolve) => setTimeout(resolve, 10));

      // the client mock's create() answers with a fixed id, so match the aborted id loosely
      expect(mockExecutionClient.updateStatus).toHaveBeenLastCalledWith(
        expect.any(String),
        ExecutionStatus.aborted,
        {
          abortReason: {
            source: 'caller',
            parent_execution_id: 'parent-1',
            actor: { type: EventActorType.user, id: 'u1', username: 'alice' },
          },
        }
      );
    });
  });

  describe('followExecution', () => {
    // Detailed behavior is tested in execution_follower.test.ts.
    // This smoke test verifies that service.followExecution delegates correctly.
    it('should delegate to followExecution$ and return an observable', async () => {
      const chunk: ChatEvent = {
        type: ChatEventType.messageChunk,
        data: { message_id: 'm1', text_chunk: 'hello' },
      };
      const terminal = {
        id: 'round-1::execution_failed',
        type: TimelineEventType.executionFailed,
      } as unknown as ChatEvent;

      // a failed execution, whose single batch holds a chunk and the terminal event
      mockExecutionClient.peek.mockResolvedValueOnce({
        status: ExecutionStatus.failed,
        cursor: 1,
        error: { code: AgentBuilderErrorCode.internalError, message: 'llm exploded' },
      });
      mockExecutionClient.readEvents.mockResolvedValueOnce({
        events: [chunk, terminal],
        cursor: 1,
      });

      const receivedEvents: ChatEvent[] = [];
      const error = await new Promise<Error>((resolve, reject) => {
        service.followExecution('exec-1').subscribe({
          next: (event) => receivedEvents.push(event),
          error: resolve,
          complete: () => reject(new Error('Expected an error, not completion')),
        });
      });

      // the stored events are emitted, then the error of the execution
      expect(receivedEvents).toEqual([chunk, terminal]);
      expect(error.message).toBe('llm exploded');
      expect(mockExecutionClient.readEvents).toHaveBeenCalledTimes(1);
    });
  });

  describe('executeAgent with metadata', () => {
    it('should pass metadata to executionClient.create', async () => {
      const request = httpServerMock.createKibanaRequest();
      const metadata = { source: 'test', username: 'user1' };

      mockHandleAgentExecution.mockResolvedValue(of());
      mockCollectAndWriteEvents.mockResolvedValue({ batchCount: 0 });

      await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        useTaskManager: false,
        metadata,
      });

      expect(mockExecutionClient.create).toHaveBeenCalledWith(
        expect.objectContaining({ metadata })
      );
    });

    it('should pass undefined metadata when not provided (backward compat)', async () => {
      const request = httpServerMock.createKibanaRequest();

      mockHandleAgentExecution.mockResolvedValue(of());
      mockCollectAndWriteEvents.mockResolvedValue({ batchCount: 0 });

      await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request,
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        useTaskManager: false,
      });

      expect(mockExecutionClient.create).toHaveBeenCalledWith(
        expect.objectContaining({ metadata: undefined })
      );
    });
  });

  describe('executeAgent with a reasoning level', () => {
    const createEisConnector = (
      supportedEffortLevels: string[],
      connectorId = '.anthropic-claude-haiku-chat_completion'
    ): InferenceConnector => ({
      type: InferenceConnectorType.Inference,
      name: 'Claude Haiku',
      connectorId,
      config: {},
      capabilities: {},
      isInferenceEndpoint: true,
      isPreconfigured: true,
      isEis: true,
      metadata: { capabilities: { reasoning: { supported_effort_levels: supportedEffortLevels } } },
    });

    const executeWithReasoningLevel = ({
      connectorId,
      inferenceFeatureId,
    }: { connectorId?: string; inferenceFeatureId?: string } = {}) =>
      service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        params: {
          agentId: 'agent-1',
          connectorId,
          inferenceFeatureId,
          reasoningLevel: 'xhigh',
          nextInput: { message: 'hello' },
        },
        useTaskManager: true,
      });

    it('validates the requested connector', async () => {
      inference.getConnectorById.mockResolvedValueOnce(createEisConnector(['xhigh']));

      await executeWithReasoningLevel({ connectorId: 'connector-1' });

      expect(inference.getConnectorById).toHaveBeenCalledWith('connector-1', expect.anything());
      expect(getForFeature).not.toHaveBeenCalled();
      expect(mockExecutionClient.peek).not.toHaveBeenCalled();
      expect(mockExecutionClient.create).toHaveBeenCalled();
    });

    it('does not resolve a connector when the agent declares an inference feature', async () => {
      agentRegistry.get.mockResolvedValue(
        createMockedInternalAgent({
          id: 'agent-1',
          configuration: { tools: [], inference_feature_id: 'my_feature' },
        })
      );

      await executeWithReasoningLevel();

      expect(agentRegistry.get).toHaveBeenCalledWith('agent-1');
      expect(getForFeature).not.toHaveBeenCalled();
      expect(inference.getConnectorById).not.toHaveBeenCalled();
      expect(mockExecutionClient.create).toHaveBeenCalled();
    });

    it('does not resolve a connector when the params carry inferenceFeatureId', async () => {
      await executeWithReasoningLevel({ inferenceFeatureId: 'my_feature' });

      expect(getForFeature).not.toHaveBeenCalled();
      expect(inference.getConnectorById).not.toHaveBeenCalled();
      expect(mockExecutionClient.create).toHaveBeenCalledWith(
        expect.objectContaining({
          agentParams: expect.objectContaining({ inferenceFeatureId: 'my_feature' }),
        })
      );
    });

    it('validates the Agent Builder default endpoint when no connector or feature applies', async () => {
      getForFeature.mockResolvedValueOnce({
        endpoints: [createEisConnector(['high'], 'default-endpoint')],
        warnings: [],
        soEntryFound: false,
      });

      await expect(executeWithReasoningLevel()).rejects.toMatchObject({
        code: InferenceTaskErrorCode.requestError,
      });

      expect(getForFeature).toHaveBeenCalledWith(
        AGENT_BUILDER_INFERENCE_FEATURE_ID,
        expect.anything()
      );
      expect(inference.getConnectorById).not.toHaveBeenCalled();
      expect(mockExecutionClient.create).not.toHaveBeenCalled();
    });

    it('persists and schedules nothing when the model does not support the level', async () => {
      inference.getConnectorById.mockResolvedValueOnce(createEisConnector(['high', 'low']));

      await expect(executeWithReasoningLevel({ connectorId: 'connector-1' })).rejects.toMatchObject(
        { code: InferenceTaskErrorCode.requestError, meta: { status: 400 } }
      );

      expect(conversationClient.create).not.toHaveBeenCalled();
      expect(conversationClient.appendEvents).not.toHaveBeenCalled();
      expect(mockExecutionClient.create).not.toHaveBeenCalled();
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
    });

    it('reads the inference feature of the agent the origin resolves to', async () => {
      resolveConversation.mockResolvedValueOnce({
        conversationId: 'investigation-1',
        agentId: 'investigation-agent',
      });
      conversationClient.get.mockResolvedValueOnce(
        createEmptyConversation({
          id: 'investigation-1',
          agent_id: 'investigation-agent',
          schema_version: CONVERSATION_SCHEMA_VERSION,
        })
      );
      agentRegistry.get.mockImplementation(async (agentId: string) =>
        createMockedInternalAgent({
          id: agentId,
          configuration: {
            tools: [],
            ...(agentId === 'investigation-agent'
              ? { inference_feature_id: 'investigation_feature' }
              : {}),
          },
        })
      );
      // Would reject the level if the default endpoint were consulted instead of the agent feature.
      getForFeature.mockResolvedValue({
        endpoints: [createEisConnector(['high'], 'default-endpoint')],
        warnings: [],
        soEntryFound: false,
      });

      await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        params: {
          agentId: 'agent-1',
          reasoningLevel: 'xhigh',
          origin: { type: ConversationOriginType.Slack, external_conversation_id: 'thread-1' },
          nextInput: { message: 'hello' },
        },
        useTaskManager: true,
      });

      expect(agentRegistry.get).toHaveBeenCalledWith('investigation-agent');
      expect(getForFeature).not.toHaveBeenCalled();
      expect(inference.getConnectorById).not.toHaveBeenCalled();
      expect(mockExecutionClient.create).toHaveBeenCalled();
    });

    it('starts the execution when the requested connector cannot be resolved', async () => {
      inference.getConnectorById.mockRejectedValueOnce(
        new Error("No connector or inference endpoint found for ID 'connector-1'")
      );

      await executeWithReasoningLevel({ connectorId: 'connector-1' });

      expect(mockExecutionClient.create).toHaveBeenCalled();
    });

    it('starts the execution when the feature resolves no endpoints', async () => {
      await executeWithReasoningLevel();

      expect(inference.getConnectorById).not.toHaveBeenCalled();
      expect(mockExecutionClient.create).toHaveBeenCalled();
    });

    it('does not resolve a connector when no reasoning level is requested', async () => {
      await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        useTaskManager: true,
      });

      expect(getForFeature).not.toHaveBeenCalled();
      expect(inference.getConnectorById).not.toHaveBeenCalled();
    });

    describe('with an idempotency key', () => {
      const executeWithKey = () =>
        service.executeAgent({
          mode: AgentExecutionMode.conversation,
          request: httpServerMock.createKibanaRequest(),
          executionId: 'exec-1',
          metadata: { execution_idempotency_key: 'Ev123' },
          params: {
            agentId: 'agent-1',
            connectorId: 'connector-1',
            reasoningLevel: 'xhigh',
            nextInput: { message: 'hello' },
          },
          useTaskManager: true,
        });

      it('validates the first delivery', async () => {
        inference.getConnectorById.mockResolvedValueOnce(createEisConnector(['high', 'low']));

        await expect(executeWithKey()).rejects.toMatchObject({
          code: InferenceTaskErrorCode.requestError,
        });

        expect(mockExecutionClient.peek).toHaveBeenCalledWith('exec-1');
        expect(mockExecutionClient.create).not.toHaveBeenCalled();
      });

      it('returns the existing execution on replay without validating', async () => {
        const existing = { status: ExecutionStatus.scheduled, cursor: 0 };
        mockExecutionClient.peek.mockResolvedValueOnce(existing).mockResolvedValueOnce(existing);
        mockExecutionClient.create.mockRejectedValueOnce(conflictError());

        const result = await executeWithKey();

        expect(inference.getConnectorById).not.toHaveBeenCalled();
        expect(result.executionId).toBe('exec-1');
      });
    });
  });

  describe('executeAgent model source', () => {
    // The runner is mocked here, so the model source itself is asserted in `execution_runner.test.ts`
    // (`model source of a stored execution`); this pins what the service hands it for such a record.
    it('dispatches a stored record with its connectorId and no inferenceFeatureId to the run', async () => {
      // A record as the request node stored it: a connector only, no inferenceFeatureId.
      mockExecutionClient.create.mockResolvedValueOnce({
        executionId: 'test-id',
        '@timestamp': new Date().toISOString(),
        status: ExecutionStatus.scheduled,
        agentId: 'agent-1',
        executionMode: AgentExecutionMode.conversation,
        spaceId: 'default',
        agentParams: {
          agentId: 'agent-1',
          connectorId: 'connector-1',
          nextInput: { message: 'hi' },
          conversationId: 'conv-1',
          roundId: 'round-1',
          conversationOperation: 'UPDATE',
          receivedAt: '2024-01-01T00:00:00.000Z',
        },
      });
      mockHandleAgentExecution.mockResolvedValue(of());
      mockCollectAndWriteEvents.mockResolvedValue({ batchCount: 0 });

      await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        params: { agentId: 'agent-1', connectorId: 'connector-1', nextInput: { message: 'hi' } },
        useTaskManager: false,
      });

      expect(mockHandleAgentExecution).toHaveBeenCalledTimes(1);
      const { execution } = mockHandleAgentExecution.mock.calls[0][0];
      expect(execution.agentParams).toEqual(
        expect.objectContaining({ agentId: 'agent-1', connectorId: 'connector-1' })
      );
      expect(execution.agentParams).not.toHaveProperty('inferenceFeatureId');
    });

    it('persists the internal inferenceFeatureId on the execution record', async () => {
      await service.executeAgent({
        mode: AgentExecutionMode.standalone,
        request: httpServerMock.createKibanaRequest(),
        params: {
          agentId: 'agent-1',
          inferenceFeatureId: 'my_feature',
          nextInput: { message: 'hi' },
        },
        useTaskManager: true,
      });

      expect(mockExecutionClient.create).toHaveBeenCalledWith(
        expect.objectContaining({
          agentParams: expect.objectContaining({ inferenceFeatureId: 'my_feature' }),
        })
      );
    });
  });

  describe('executeAgent for a sub-agent', () => {
    const executeSubAgent = () =>
      service.executeAgent({
        mode: AgentExecutionMode.standalone,
        request: httpServerMock.createKibanaRequest(),
        params: { agentId: 'agent-1', parentExecutionId: 'parent-1', nextInput: { message: 'hi' } },
        useTaskManager: true,
      });

    it("acts as the parent execution's owner", async () => {
      mockExecutionClient.peek.mockResolvedValueOnce({
        status: ExecutionStatus.running,
        cursor: 0,
        owner: { id: 'profile-1', username: 'alice' },
      });

      await executeSubAgent();

      expect(mockExecutionClient.peek).toHaveBeenCalledWith('parent-1');
      expect(conversationService.getScopedClientAsUser).toHaveBeenCalledWith(
        expect.objectContaining({ user: expect.objectContaining({ id: 'profile-1' }) })
      );
    });

    it('acts as the request user when the parent has no recorded owner', async () => {
      mockExecutionClient.peek.mockResolvedValueOnce({
        status: ExecutionStatus.running,
        cursor: 0,
      });

      await executeSubAgent();

      expect(conversationService.getScopedClientAsUser).not.toHaveBeenCalled();
    });

    it("stamps the parent's root execution as its own root", async () => {
      mockExecutionClient.peek.mockResolvedValueOnce({
        status: ExecutionStatus.running,
        cursor: 0,
        rootExecutionId: 'root-1',
      });

      await executeSubAgent();

      expect(mockExecutionClient.create).toHaveBeenCalledWith(
        expect.objectContaining({ parentExecutionId: 'parent-1', rootExecutionId: 'root-1' })
      );
    });

    it('stamps its own id as the root when it has no parent', async () => {
      await service.executeAgent({
        mode: AgentExecutionMode.standalone,
        request: httpServerMock.createKibanaRequest(),
        executionId: 'exec-1',
        params: { agentId: 'agent-1', nextInput: { message: 'hi' } },
        useTaskManager: true,
      });

      expect(mockExecutionClient.peek).not.toHaveBeenCalled();
      expect(mockExecutionClient.create).toHaveBeenCalledWith(
        expect.objectContaining({ executionId: 'exec-1', rootExecutionId: 'exec-1' })
      );
    });

    it('stamps the root of the sub-agent execution a wake run reports', async () => {
      mockExecutionClient.peek.mockResolvedValueOnce({
        status: ExecutionStatus.completed,
        cursor: 0,
        rootExecutionId: 'root-1',
      });
      conversationClient.exists.mockResolvedValue(true);
      conversationClient.get.mockResolvedValue(
        createEmptyConversation({ id: 'conv-1', agent_id: 'agent-1' })
      );

      await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        executionId: 'wake-1',
        params: {
          conversationId: 'conv-1',
          nextInput: { message: 'finished' },
          reportsBackgroundExecution: 'child-1',
        },
        useTaskManager: true,
      });

      expect(mockExecutionClient.peek).toHaveBeenCalledWith('child-1');
      expect(mockExecutionClient.create).toHaveBeenCalledWith(
        expect.objectContaining({ executionId: 'wake-1', rootExecutionId: 'root-1' })
      );
    });

    it('a wake run acts as the owner of the sub-agent execution it reports', async () => {
      mockExecutionClient.peek.mockResolvedValueOnce({
        status: ExecutionStatus.completed,
        cursor: 0,
        owner: { id: 'profile-1', username: 'alice' },
      });

      await service
        .executeAgent({
          mode: AgentExecutionMode.conversation,
          request: httpServerMock.createKibanaRequest(),
          params: {
            conversationId: 'conv-1',
            nextInput: { message: 'finished' },
            reportsBackgroundExecution: 'child-1',
          },
          useTaskManager: true,
        })
        .catch(() => undefined);

      expect(mockExecutionClient.peek).toHaveBeenCalledWith('child-1');
      expect(conversationService.getScopedClientAsUser).toHaveBeenCalledWith(
        expect.objectContaining({ user: expect.objectContaining({ id: 'profile-1' }) })
      );

      mockExecutionClient.peek.mockResolvedValueOnce({
        status: ExecutionStatus.completed,
        cursor: 0,
        owner: { id: 'profile-1', username: 'alice' },
      });
      await service
        .maybeExecuteAgent({
          mode: AgentExecutionMode.conversation,
          request: httpServerMock.createKibanaRequest(),
          params: {
            conversationId: 'conv-1',
            nextInput: { message: 'finished' },
            reportsBackgroundExecution: 'child-1',
            triggerMode: ChatTriggerMode.Never,
          },
          useTaskManager: true,
        })
        .catch(() => undefined);

      expect(conversationService.getScopedClientAsUser).toHaveBeenCalledTimes(2);
    });
  });

  describe('executeAgent with an idempotency key', () => {
    const executeWithKey = (executionIdempotencyKey: string) =>
      service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        executionId: 'exec-1',
        metadata: { execution_idempotency_key: executionIdempotencyKey },
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        useTaskManager: true,
      });

    it('returns the existing execution without scheduling a new task on replay', async () => {
      mockExecutionClient.create.mockRejectedValueOnce(conflictError());
      mockExecutionClient.peek.mockResolvedValueOnce({
        status: ExecutionStatus.completed,
        cursor: 3,
      });

      const result = await executeWithKey('Ev123');

      expect(result.executionId).toBe('exec-1');
      expect(result.events$).toBeDefined();
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
    });

    it('reports the conversation the existing execution stored, not the one the replay resolved', async () => {
      mockExecutionClient.create.mockRejectedValueOnce(conflictError());
      mockExecutionClient.peek.mockResolvedValueOnce({
        status: ExecutionStatus.running,
        cursor: 1,
        conversationId: 'conversation-from-first-request',
      });

      const result = await executeWithKey('Ev123');

      expect(result.conversationId).toBe('conversation-from-first-request');
    });

    it('leaves dispatch to the original delivery when the existing execution is still scheduled', async () => {
      mockExecutionClient.create.mockRejectedValueOnce(conflictError());
      mockExecutionClient.peek.mockResolvedValueOnce({
        status: ExecutionStatus.scheduled,
        cursor: 0,
      });

      const result = await executeWithKey('Ev123');

      expect(result.executionId).toBe('exec-1');
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
    });

    it('rethrows create errors that are not duplicate-execution errors', async () => {
      mockExecutionClient.create.mockRejectedValueOnce(new Error('boom'));

      await expect(executeWithKey('Ev123')).rejects.toThrow('boom');
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
    });
  });

  describe('findExecutions', () => {
    it('should delegate to executionClient.find with auto-injected spaceId', async () => {
      const request = httpServerMock.createKibanaRequest();
      mockExecutionClient.find.mockResolvedValue([]);

      await service.findExecutions(request, {
        filter: { metadata: { source: 'test' } },
      });

      expect(mockExecutionClient.find).toHaveBeenCalledWith(
        expect.objectContaining({
          spaceId: 'default',
          filter: { metadata: { source: 'test' } },
        })
      );
    });

    it('should use explicit spaceId when provided, overriding the default', async () => {
      const request = httpServerMock.createKibanaRequest();
      mockExecutionClient.find.mockResolvedValue([]);

      await service.findExecutions(request, {
        spaceId: 'my-space',
        filter: { status: [ExecutionStatus.running] },
      });

      expect(mockExecutionClient.find).toHaveBeenCalledWith(
        expect.objectContaining({ spaceId: 'my-space' })
      );
    });

    it('should use default spaceId when spaceId is undefined in options', async () => {
      const request = httpServerMock.createKibanaRequest();
      mockExecutionClient.find.mockResolvedValue([]);

      await service.findExecutions(request, { spaceId: undefined });

      expect(mockExecutionClient.find).toHaveBeenCalledWith(
        expect.objectContaining({ spaceId: 'default' })
      );
    });

    it('should use defaults when no options provided', async () => {
      const request = httpServerMock.createKibanaRequest();
      mockExecutionClient.find.mockResolvedValue([]);

      await service.findExecutions(request);

      expect(mockExecutionClient.find).toHaveBeenCalledWith(
        expect.objectContaining({ spaceId: 'default' })
      );
    });

    it('should return results from executionClient.find', async () => {
      const request = httpServerMock.createKibanaRequest();
      const fakeExecution = {
        executionId: 'exec-1',
        '@timestamp': new Date().toISOString(),
        status: ExecutionStatus.running,
        agentId: 'agent-1',
        executionMode: AgentExecutionMode.conversation,
        spaceId: 'default',
        agentParams: {
          nextInput: { message: 'hello' },
          conversationId: 'conv-1',
          roundId: 'round-1',
          conversationOperation: 'UPDATE' as const,
          receivedAt: '2024-01-01T00:00:00.000Z',
        },
        metadata: { source: 'test' },
      };
      mockExecutionClient.find.mockResolvedValue([fakeExecution]);

      const results = await service.findExecutions(request);
      expect(results).toEqual([fakeExecution]);
    });
  });
  describe('user message persistence', () => {
    const conversation = createEmptyConversation({
      id: 'conversation-1',
      agent_id: 'agent-1',
      schema_version: CONVERSATION_SCHEMA_VERSION,
    });

    const converse = ({
      useTaskManager,
      ...params
    }: Record<string, unknown> & { useTaskManager?: boolean } = {}) =>
      service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        useTaskManager,
        params: {
          agentId: 'agent-1',
          conversationId: 'conversation-1',
          nextInput: { message: 'Hello' },
          ...params,
        },
      });

    beforeEach(() => {
      conversationClient.get.mockResolvedValue(conversation);
      conversationClient.exists.mockResolvedValue(true);
      conversationClient.appendEvents.mockResolvedValue(conversation);
      conversationClient.create.mockResolvedValue(conversation);
    });

    describe('with an origin and no conversation id', () => {
      const origin = {
        type: ConversationOriginType.Slack,
        external_conversation_id: 'thread-1',
      };
      const boundConversation = createEmptyConversation({
        id: 'investigation-1',
        agent_id: 'investigation-agent',
        schema_version: CONVERSATION_SCHEMA_VERSION,
      });

      it('continues the conversation the origin resolves to, on the agent it resolves to', async () => {
        resolveConversation.mockResolvedValueOnce({
          conversationId: 'investigation-1',
          agentId: 'investigation-agent',
        });
        conversationClient.get.mockResolvedValueOnce(boundConversation);

        await converse({ conversationId: undefined, origin });

        expect(resolveConversation).toHaveBeenCalledWith(
          {
            origin: { type: ConversationOriginType.Slack, external_conversation_id: 'thread-1' },
            spaceId: 'default',
            request: expect.anything(),
          },
          conversationClient
        );
        expect(conversationClient.get).toHaveBeenCalledWith('investigation-1');
        const [{ agentId, agentParams }] = mockExecutionClient.create.mock.calls[0];
        expect(agentId).toBe('investigation-agent');
        expect(agentParams).toMatchObject({
          agentId: 'investigation-agent',
          conversationId: 'investigation-1',
          conversationOperation: 'UPDATE',
        });
      });

      it('continues the conversation the origin resolves to, on the requested agent when no agent is resolved', async () => {
        resolveConversation.mockResolvedValueOnce({ conversationId: 'investigation-1' });
        conversationClient.get.mockResolvedValueOnce(boundConversation);

        await converse({ conversationId: undefined, origin });

        const [{ agentId, agentParams }] = mockExecutionClient.create.mock.calls[0];
        expect(agentId).toBe('agent-1');
        expect(agentParams).toMatchObject({
          agentId: 'agent-1',
          conversationId: 'investigation-1',
          conversationOperation: 'UPDATE',
        });
      });

      it('starts a conversation with the origin when nothing resolves it', async () => {
        await converse({ conversationId: undefined, origin });

        const [{ agentId, agentParams }] = mockExecutionClient.create.mock.calls[0];
        expect(agentId).toBe('agent-1');
        expect(agentParams).toMatchObject({ agentId: 'agent-1', conversationOperation: 'CREATE' });
      });

      it('does not resolve the origin when the request names its conversation, and keeps the requested agent', async () => {
        conversationClient.get.mockResolvedValueOnce(boundConversation);

        await converse({ conversationId: 'investigation-1', origin });

        expect(resolveConversation).not.toHaveBeenCalled();
        const [{ agentId }] = mockExecutionClient.create.mock.calls[0];
        expect(agentId).toBe('agent-1');
      });

      it('propagates a resolver error', async () => {
        resolveConversation.mockRejectedValueOnce(new Error('lookup failed'));

        await expect(converse({ conversationId: undefined, origin })).rejects.toThrow(
          'lookup failed'
        );
        expect(mockExecutionClient.create).not.toHaveBeenCalled();
      });

      it('runs the hooks for a new conversation on the requested agent before recording the execution', async () => {
        await converse({ conversationId: undefined, origin });

        expect(runOnBeforeNewConversation).toHaveBeenCalledWith({
          origin,
          spaceId: 'default',
          request: expect.anything(),
          agentId: 'agent-1',
        });
        expect(runOnBeforeNewConversation.mock.invocationCallOrder[0]).toBeLessThan(
          mockExecutionClient.create.mock.invocationCallOrder[0]
        );
      });

      it('does not run the hooks for a caller who may not run the agent', async () => {
        agentRegistry.get.mockImplementation(async (agentId, options) => {
          if (options?.access === 'use') {
            throw new Error('forbidden');
          }
          return createMockedInternalAgent({ id: agentId });
        });

        await expect(converse({ conversationId: undefined, origin })).rejects.toThrow('forbidden');
        expect(runOnBeforeNewConversation).not.toHaveBeenCalled();
      });

      it('does not run the hooks for a replayed delivery', async () => {
        mockExecutionClient.peek.mockResolvedValue({
          status: ExecutionStatus.scheduled,
          cursor: 0,
        });
        mockExecutionClient.create.mockRejectedValueOnce(conflictError());

        await service.executeAgent({
          mode: AgentExecutionMode.conversation,
          request: httpServerMock.createKibanaRequest(),
          executionId: 'exec-1',
          metadata: { execution_idempotency_key: 'Ev123' },
          params: { agentId: 'agent-1', origin, nextInput: { message: 'Hello' } },
        });

        expect(runOnBeforeNewConversation).not.toHaveBeenCalled();
      });

      it.each([
        ['gives back what the hooks took when the opening message is refused', true],
        ['keeps what the hooks took when the opening message write may have landed', false],
      ])('%s', async (_name, refused) => {
        const release = jest.fn().mockResolvedValue(undefined);
        runOnBeforeNewConversation.mockResolvedValueOnce(release);
        conversationClient.create.mockRejectedValueOnce(
          refused
            ? createConversationWriteConflictError({ conversationId: 'conversation-1' })
            : new Error('read after write failed')
        );

        await expect(converse({ conversationId: undefined, origin })).rejects.toBeDefined();
        expect(release).toHaveBeenCalledTimes(refused ? 1 : 0);
      });

      it('keeps what the hooks took once the opening message is written', async () => {
        const release = jest.fn().mockResolvedValue(undefined);
        runOnBeforeNewConversation.mockResolvedValueOnce(release);

        await converse({ conversationId: undefined, origin });

        expect(release).not.toHaveBeenCalled();
      });

      it('writes nothing when a hook refuses the turn', async () => {
        runOnBeforeNewConversation.mockRejectedValueOnce(new Error('limit reached'));

        await expect(converse({ conversationId: undefined, origin })).rejects.toThrow(
          'limit reached'
        );
        expect(conversationClient.create).not.toHaveBeenCalled();
        expect(conversationClient.appendEvents).not.toHaveBeenCalled();
        expect(mockExecutionClient.create).not.toHaveBeenCalled();
      });

      it('does not run the hooks for a turn that continues a conversation', async () => {
        resolveConversation.mockResolvedValueOnce({ conversationId: 'investigation-1' });
        conversationClient.get.mockResolvedValueOnce(boundConversation);

        await converse({ conversationId: undefined, origin });

        expect(runOnBeforeNewConversation).not.toHaveBeenCalled();
      });
    });

    it('writes the opening user message on the round it reserved', async () => {
      await converse();

      expect(conversationClient.appendEvents).toHaveBeenCalledTimes(1);
      const [{ events }] = conversationClient.appendEvents.mock.calls[0];
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ data: { message: 'Hello' } });

      const [{ agentParams }] = mockExecutionClient.create.mock.calls[0];
      const { roundId } = agentParams as { roundId?: string };
      expect(events[0].id).toBe(`${roundId}::user_message`);
    });

    it('writes nothing to an existing conversation it does not store, and records the run as such', async () => {
      await converse({ storeConversation: false });

      expect(conversationClient.appendEvents).not.toHaveBeenCalled();
      expect(conversationClient.create).not.toHaveBeenCalled();
      const [{ agentParams }] = mockExecutionClient.create.mock.calls[0];
      expect(agentParams).toMatchObject({
        conversationId: 'conversation-1',
        storeConversation: false,
        conversationOperation: 'UPDATE',
      });
    });

    it('writes the opening user message without waiting for a refresh', async () => {
      await converse();

      const [, options] = conversationClient.appendEvents.mock.calls[0];
      expect(options).toMatchObject({ refresh: false });
    });

    it('passes the author decoration to the client and stores it for the run', async () => {
      const author = { full_name: 'Attack Discovery Review' };

      await converse({ author });

      expect(conversationClient.getAuthor).toHaveBeenCalledWith(undefined, author);
      const [{ agentParams }] = mockExecutionClient.create.mock.calls[0];
      expect(agentParams).toMatchObject({ author });
    });

    it('falls back to the conversation owner when the requester has no author, as the round rewrite does', async () => {
      await converse();

      const [{ events }] = conversationClient.appendEvents.mock.calls[0];
      expect(events[0].actor).toMatchObject({ id: 'unknown', username: 'unknown' });
    });

    it('trims the message once, so the receipt-time write and the stored execution agree', async () => {
      await converse({ nextInput: { message: '  hi  ' } });

      // The receipt-time event, written before the run is dispatched.
      const [{ events }] = conversationClient.appendEvents.mock.calls[0];
      expect(events[0]).toMatchObject({ data: { message: 'hi' } });

      // What the record stores for the run to read back: the same trimmed text, so the round the
      // completed run rewrites carries it too instead of the untrimmed original.
      const [{ agentParams }] = mockExecutionClient.create.mock.calls[0];
      expect((agentParams as { nextInput: { message: string } }).nextInput.message).toBe('hi');
    });

    it('stores the receipt time, so a run rebuilding the message keeps its created_at', async () => {
      await converse();

      const [{ events }] = conversationClient.appendEvents.mock.calls[0];
      const [{ agentParams }] = mockExecutionClient.create.mock.calls[0];
      expect((agentParams as { receivedAt: string }).receivedAt).toBe(events[0].created_at);
    });

    it('records the execution before writing, so a replayed request cannot duplicate the message', async () => {
      mockExecutionClient.create.mockRejectedValueOnce(
        Object.assign(new Error('conflict'), { statusCode: 409 })
      );
      mockExecutionClient.peek.mockResolvedValue({
        status: ExecutionStatus.running,
      } as Awaited<ReturnType<AgentExecutionClient['peek']>>);

      await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        executionId: 'exec-1',
        metadata: { execution_idempotency_key: 'slack-event-1' },
        params: {
          agentId: 'agent-1',
          conversationId: 'conversation-1',
          nextInput: { message: 'Hello' },
        },
      });

      expect(conversationClient.appendEvents).not.toHaveBeenCalled();
    });

    it('creates the conversation the request asked for, carrying readOnly', async () => {
      conversationClient.exists.mockResolvedValue(false);

      await converse({
        conversationId: undefined,
        readOnly: true,
        autoCreateConversationWithId: true,
      });

      expect(conversationClient.create).toHaveBeenCalledWith(
        expect.objectContaining({ read_only: true }),
        { source: 'execution' }
      );
      expect(conversationClient.appendEvents).not.toHaveBeenCalled();
    });

    it('attributes a conversation created for a sub-agent to the parent execution', async () => {
      conversationClient.exists.mockResolvedValue(false);
      mockExecutionClient.peek.mockResolvedValueOnce({
        status: ExecutionStatus.running,
        cursor: 0,
        agentId: 'parent-agent',
        owner: { id: 'profile-1', username: 'alice' },
      });

      await converse({
        conversationId: undefined,
        autoCreateConversationWithId: true,
        parentExecutionId: 'parent-1',
      });

      // The record id only names the parent for `peek`: it is not a conversation `execution_id`.
      expect(mockExecutionClient.peek).toHaveBeenCalledWith('parent-1');
      expect(conversationClient.create).toHaveBeenCalledWith(expect.anything(), {
        source: 'execution',
        activity: { actor: { type: EventActorType.agent, id: 'parent-agent' } },
      });
    });

    it('creates with no attribution when the parent execution is no longer recorded', async () => {
      conversationClient.exists.mockResolvedValue(false);
      mockExecutionClient.peek.mockResolvedValueOnce(undefined);

      await converse({
        conversationId: undefined,
        autoCreateConversationWithId: true,
        parentExecutionId: 'parent-1',
      });

      expect(conversationClient.create).toHaveBeenCalledTimes(1);
      expect(conversationClient.create).toHaveBeenCalledWith(expect.anything(), {
        source: 'execution',
      });
    });

    it('leaves a conversation paused on a prompt to the resume path', async () => {
      conversationClient.get.mockResolvedValue({
        ...conversation,
        rounds: [createRound({ id: 'round-1', status: ConversationRoundStatus.awaitingPrompt })],
      });

      await converse();

      expect(conversationClient.appendEvents).not.toHaveBeenCalled();
      expect(mockExecutionClient.create).toHaveBeenCalledTimes(1);
    });

    it('marks the execution failed, instead of leaving it scheduled, when the write itself fails', async () => {
      const writeError = new Error('ES unavailable');
      conversationClient.appendEvents.mockRejectedValue(writeError);

      await expect(converse()).rejects.toThrow('ES unavailable');

      const [{ executionId }] = mockExecutionClient.create.mock.calls[0];
      expect(mockExecutionClient.updateStatus).toHaveBeenCalledWith(
        executionId,
        ExecutionStatus.failed,
        expect.objectContaining({ error: expect.objectContaining({ message: 'ES unavailable' }) })
      );
      // Never dispatched: a replay with the same idempotency key must not schedule a task over a
      // conversation whose opening message never landed.
      expect(mockHandleAgentExecution).not.toHaveBeenCalled();
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
    });

    it('waits for the write before handing off to the runner', async () => {
      let releaseWrite!: () => void;
      conversationClient.appendEvents.mockReturnValue(
        new Promise((resolve) => {
          releaseWrite = () => resolve(conversation);
        })
      );

      const pending = converse({ useTaskManager: false });
      await new Promise(process.nextTick);

      expect(mockHandleAgentExecution).not.toHaveBeenCalled();

      releaseWrite();
      await pending;

      expect(mockHandleAgentExecution).toHaveBeenCalledTimes(1);
    });
  });

  describe('maybeExecuteAgent with trigger_mode never', () => {
    const conversation = createEmptyConversation({
      id: 'conversation-1',
      agent_id: 'agent-1',
      schema_version: CONVERSATION_SCHEMA_VERSION,
    });

    const append = (params: Record<string, unknown> = {}) =>
      service.maybeExecuteAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        params: {
          agentId: 'agent-1',
          conversationId: 'conversation-1',
          autoCreateConversationWithId: true,
          triggerMode: ChatTriggerMode.Never,
          nextInput: { message: 'Pool limit is now 200' },
          ...params,
        },
      });

    beforeEach(() => {
      conversationClient.exists.mockResolvedValue(true);
      conversationClient.get.mockResolvedValue(conversation);
      conversationClient.appendEvents.mockResolvedValue(conversation);
      conversationClient.create.mockResolvedValue(conversation);
      (attachmentsService.createStateManager as jest.Mock).mockReturnValue({
        getAll: () => [],
        drainChanges: () => [],
      });
    });

    it('passes the author decoration to the conversation client', async () => {
      const author = { full_name: 'Attack Discovery Review' };

      await append({ author });

      expect(conversationClient.getAuthor).toHaveBeenCalledWith(undefined, author);
    });

    it('writes the service account name the client resolved onto the message actor', async () => {
      conversationClient.getAuthor.mockReturnValueOnce({
        id: 'service_account:kibana/alertzero-workers',
        username: 'kibana/alertzero-workers',
        type: 'service_account',
        full_name: 'Attack Discovery Review',
      });

      await append({ author: { full_name: 'Attack Discovery Review' } });

      const [{ events }] = conversationClient.appendEvents.mock.calls[0];
      expect(events[0].actor).toMatchObject({
        type: 'user',
        id: 'service_account:kibana/alertzero-workers',
        username: 'kibana/alertzero-workers',
        principal_type: 'service_account',
        full_name: 'Attack Discovery Review',
      });
    });

    it('persists the message without recording an execution', async () => {
      await append();

      expect(conversationClient.appendEvents).toHaveBeenCalledTimes(1);
      const [{ events }] = conversationClient.appendEvents.mock.calls[0];
      expect(events[0]).toMatchObject({ data: { message: 'Pool limit is now 200' } });
      // A standalone message must not look round-derived, or a round write would drop it.
      expect(events[0].id).not.toContain('::user_message');
      // The caller refreshes its conversation list from the response, so the write waits for it.
      expect(conversationClient.appendEvents.mock.calls[0][1]).not.toHaveProperty('refresh');

      expect(mockExecutionClient.create).not.toHaveBeenCalled();
      expect(mockHandleAgentExecution).not.toHaveBeenCalled();
    });

    it('reports the conversation through the same events an execution would', async () => {
      const events = await lastValueFrom((await append()).events$.pipe(toArray()));

      expect(events.map(({ type }) => type)).toEqual([ChatEventType.conversationUpdated]);
      expect(findConversationEvent(events).data.conversation_id).toBe('conversation-1');
    });

    it('does not create a conversation for an agent the caller cannot use', async () => {
      conversationClient.exists.mockResolvedValue(false);
      agentRegistry.get.mockRejectedValue(createAgentNotFoundError({ agentId: 'agent-1' }));

      await expect(append({ conversationId: undefined })).rejects.toThrow(
        'Agent agent-1 not found'
      );

      expect(agentRegistry.get).toHaveBeenCalledWith('agent-1', { access: 'use' });
      expect(conversationClient.create).not.toHaveBeenCalled();
      expect(conversationClient.appendEvents).not.toHaveBeenCalled();
    });

    it('creates the conversation when the request names none', async () => {
      conversationClient.exists.mockResolvedValue(false);

      const events = await lastValueFrom(
        (await append({ conversationId: undefined })).events$.pipe(toArray())
      );

      expect(conversationClient.create).toHaveBeenCalledTimes(1);
      expect(events.map(({ type }) => type)).toEqual([
        ChatEventType.conversationIdSet,
        ChatEventType.conversationCreated,
      ]);
    });

    it('appends to a conversation that predates canonical event storage', async () => {
      // The client derives such a conversation's timeline from its rounds and promotes the
      // document on write, so there is nothing to reject here.
      conversationClient.get.mockResolvedValue({ ...conversation, schema_version: undefined });

      await append();

      expect(conversationClient.appendEvents).toHaveBeenCalledTimes(1);
    });

    it('persists an attachment-only message with its attachments linked to it', async () => {
      (attachmentsService.createStateManager as jest.Mock).mockReturnValue({
        getAll: () => [],
        drainChanges: () => [
          {
            kind: 'added',
            attachment_id: 'attachment-1',
            attachment_type: 'text',
            current_version: 1,
          },
        ],
      });

      await append({
        nextInput: { attachments: [{ type: 'text', data: { content: 'alert reason' } }] },
      });

      expect(attachmentsService.mergeAttachmentInputs).toHaveBeenCalledWith(
        expect.objectContaining({
          inputs: [{ id: 'attachment-1', type: 'text', data: { content: 'alert reason' } }],
        })
      );

      const [{ events }] = conversationClient.appendEvents.mock.calls[0];
      const [userMessage, attachmentEvent] = events;
      expect(userMessage).toMatchObject({ type: TimelineEventType.userMessage });
      expect(userMessage.data).toEqual({ message: '' });
      expect(attachmentEvent).toMatchObject({
        type: TimelineEventType.attachmentAdded,
        trigger_event_id: userMessage.id,
        data: { attachment_id: 'attachment-1', source: 'chat_input', format: 2 },
      });
      expect(attachmentEvent).not.toHaveProperty('execution_id');
    });

    it('requires something to say', async () => {
      const error = await append({ nextInput: { message: '  ' } }).catch((thrown) => thrown);

      expect(isBadRequestError(error)).toBe(true);
      expect(error.message).toContain('input or attachments');
      expect(conversationClient.exists).not.toHaveBeenCalled();
      expect(conversationClient.get).not.toHaveBeenCalled();
    });

    it('attributes a relayed message to its origin author, as a run would', async () => {
      const author = { id: 'U123', username: 'slack-bob' };
      conversationClient.getAuthor.mockImplementationOnce((originAuthor) => originAuthor);

      await append({
        origin: {
          type: ConversationOriginType.Slack,
          external_conversation_id: 'T1/C1/1700000000.000',
          author,
        },
      });

      expect(conversationClient.getAuthor).toHaveBeenCalledWith(author, undefined);
      const [{ events }] = conversationClient.appendEvents.mock.calls[0];
      expect(events[0].actor).toMatchObject({
        type: 'external',
        id: 'U123',
        username: 'slack-bob',
        origin: { type: ConversationOriginType.Slack },
      });
    });
  });

  describe('executeAgent on a busy conversation', () => {
    const conversation = createEmptyConversation({
      id: 'conversation-1',
      agent_id: 'agent-1',
      schema_version: CONVERSATION_SCHEMA_VERSION,
    });

    const converse = (params: Record<string, unknown> = {}) =>
      service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        useTaskManager: true,
        params: {
          agentId: 'agent-1',
          conversationId: 'conversation-1',
          nextInput: { message: 'Hello' },
          ...params,
        },
      });

    const appendedActiveExecution = () => {
      const [{ activeExecution }] = conversationClient.appendEvents.mock.calls[0];
      return activeExecution;
    };

    beforeEach(() => {
      conversationClient.get.mockResolvedValue(conversation);
      conversationClient.exists.mockResolvedValue(true);
      conversationClient.appendEvents.mockResolvedValue(conversation);
      conversationClient.create.mockResolvedValue(conversation);
      conversationClient.update.mockResolvedValue(conversation);
      // The dispatch path reads the id back from the created record.
      mockExecutionClient.create.mockImplementation(
        async (params) =>
          ({
            '@timestamp': new Date().toISOString(),
            status: ExecutionStatus.scheduled,
            ...params,
          }) as AgentExecution
      );
    });

    it('refuses with conversationBusy, deletes its execution record and schedules nothing', async () => {
      conversationClient.appendEvents.mockRejectedValueOnce(
        createConversationBusyError({
          conversationId: 'conversation-1',
          activeExecutionId: 'other-exec',
        })
      );

      const error = await converse().catch((thrown) => thrown);

      expect(isConversationBusyError(error)).toBe(true);
      const [{ executionId }] = mockExecutionClient.create.mock.calls[0];
      expect(mockExecutionClient.delete).toHaveBeenCalledWith(executionId);
      expect(mockExecutionClient.updateStatus).not.toHaveBeenCalledWith(
        expect.anything(),
        ExecutionStatus.failed,
        expect.anything()
      );
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
    });

    it('refuses a background report while the conversation waits on a prompt, deleting its record', async () => {
      conversationClient.get.mockResolvedValue({
        ...conversation,
        rounds: [createRound({ id: 'round-1', status: ConversationRoundStatus.awaitingPrompt })],
      });

      const error = await converse({ reportsBackgroundExecution: 'child-1' }).catch(
        (thrown) => thrown
      );

      expect(isConversationPausedError(error)).toBe(true);
      expect(conversationClient.update).not.toHaveBeenCalled();
      expect(conversationClient.appendEvents).not.toHaveBeenCalled();
      const [{ executionId }] = mockExecutionClient.create.mock.calls[0];
      expect(mockExecutionClient.delete).toHaveBeenCalledWith(executionId);
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
    });

    it('still refuses when deleting the refused execution record fails', async () => {
      conversationClient.appendEvents.mockRejectedValueOnce(
        createConversationBusyError({
          conversationId: 'conversation-1',
          activeExecutionId: 'other-exec',
        })
      );
      mockExecutionClient.delete.mockRejectedValueOnce(new Error('ES unavailable'));

      const error = await converse().catch((thrown) => thrown);

      expect(isConversationBusyError(error)).toBe(true);
      expect(logger.warn).toHaveBeenCalled();
    });

    it('deletes its record when the active execution write keeps conflicting', async () => {
      conversationClient.appendEvents.mockRejectedValueOnce(
        createConversationWriteConflictError({ conversationId: 'conversation-1' })
      );

      const error = await converse().catch((thrown) => thrown);

      expect(isConversationWriteConflictError(error)).toBe(true);
      const [{ executionId }] = mockExecutionClient.create.mock.calls[0];
      expect(mockExecutionClient.delete).toHaveBeenCalledWith(executionId);
      expect(mockExecutionClient.updateStatus).not.toHaveBeenCalledWith(
        expect.anything(),
        ExecutionStatus.failed,
        expect.anything()
      );
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();
    });

    it('releases the active execution when scheduling fails after setting it', async () => {
      const scheduleError = new Error('task manager unavailable');
      mockTaskManagerSchedule.mockRejectedValueOnce(scheduleError);

      const error = await converse().catch((thrown) => thrown);

      expect(error).toBe(scheduleError);
      const [{ executionId }] = mockExecutionClient.create.mock.calls[0];
      expect(conversationClient.update).toHaveBeenCalledWith(
        { id: 'conversation-1' },
        {
          source: 'execution',
          access: 'converse',
          retryOnConflict: true,
          activeExecution: { action: 'release', executionId },
        }
      );
    });

    it('rethrows the scheduling error when releasing the active execution fails', async () => {
      const scheduleError = new Error('task manager unavailable');
      mockTaskManagerSchedule.mockRejectedValueOnce(scheduleError);
      conversationClient.update.mockRejectedValueOnce(new Error('ES unavailable'));

      const error = await converse().catch((thrown) => thrown);

      expect(error).toBe(scheduleError);
      expect(logger.warn).toHaveBeenCalled();
    });

    it('does not release when scheduling fails without an active execution', async () => {
      mockTaskManagerSchedule.mockRejectedValueOnce(new Error('task manager unavailable'));

      await converse({ storeConversation: false }).catch(() => undefined);

      expect(conversationClient.update).not.toHaveBeenCalled();
    });

    it('marks the execution failed when scheduling fails', async () => {
      mockTaskManagerSchedule.mockRejectedValueOnce(new Error('task manager unavailable'));

      await converse().catch(() => undefined);

      const [{ executionId }] = mockExecutionClient.create.mock.calls[0];
      expect(mockExecutionClient.updateStatus).toHaveBeenCalledWith(
        executionId,
        ExecutionStatus.failed,
        { error: expect.objectContaining({ message: 'task manager unavailable' }) }
      );
    });

    it('rethrows the scheduling error when recording the failed status fails', async () => {
      const scheduleError = new Error('task manager unavailable');
      mockTaskManagerSchedule.mockRejectedValueOnce(scheduleError);
      mockExecutionClient.updateStatus.mockRejectedValueOnce(new Error('ES unavailable'));

      const error = await converse().catch((thrown) => thrown);

      expect(error).toBe(scheduleError);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('after it failed to schedule: ES unavailable')
      );
    });

    it('a keyed redelivery after a scheduling failure follows the failed execution without scheduling', async () => {
      const keyed = () =>
        service.executeAgent({
          mode: AgentExecutionMode.conversation,
          request: httpServerMock.createKibanaRequest(),
          useTaskManager: true,
          executionId: 'exec-1',
          metadata: { execution_idempotency_key: 'Ev123' },
          params: {
            agentId: 'agent-1',
            conversationId: 'conversation-1',
            nextInput: { message: 'Hello' },
          },
        });

      mockTaskManagerSchedule.mockRejectedValueOnce(new Error('task manager unavailable'));

      await expect(keyed()).rejects.toThrow('task manager unavailable');

      expect(mockExecutionClient.updateStatus).toHaveBeenCalledWith(
        'exec-1',
        ExecutionStatus.failed,
        expect.anything()
      );

      mockExecutionClient.create.mockRejectedValueOnce(conflictError());
      mockExecutionClient.peek.mockResolvedValueOnce({
        status: ExecutionStatus.failed,
        cursor: 0,
        conversationId: 'conversation-1',
      });

      const result = await keyed();

      expect(result.executionId).toBe('exec-1');
      expect(conversationClient.appendEvents).toHaveBeenCalledTimes(1);
      expect(mockTaskManagerSchedule).toHaveBeenCalledTimes(1);
    });

    it('a keyed redelivery runs normally once the holder is free', async () => {
      const keyed = () =>
        service.executeAgent({
          mode: AgentExecutionMode.conversation,
          request: httpServerMock.createKibanaRequest(),
          useTaskManager: true,
          executionId: 'exec-1',
          metadata: { execution_idempotency_key: 'Ev123' },
          params: {
            agentId: 'agent-1',
            conversationId: 'conversation-1',
            nextInput: { message: 'Hello' },
          },
        });

      conversationClient.appendEvents.mockRejectedValueOnce(
        createConversationBusyError({
          conversationId: 'conversation-1',
          activeExecutionId: 'other-exec',
        })
      );

      const refused = await keyed().catch((thrown) => thrown);

      expect(isConversationBusyError(refused)).toBe(true);
      expect(mockExecutionClient.delete).toHaveBeenCalledWith('exec-1');
      expect(mockTaskManagerSchedule).not.toHaveBeenCalled();

      const result = await keyed();

      expect(result.executionId).toBe('exec-1');
      expect(mockExecutionClient.create).toHaveBeenCalledTimes(2);
      expect(conversationClient.appendEvents).toHaveBeenCalledTimes(2);
      expect(conversationClient.appendEvents.mock.calls[1][0].activeExecution).toMatchObject({
        executionId: 'exec-1',
      });
      expect(mockTaskManagerSchedule).toHaveBeenCalledTimes(1);
    });

    it("sets the active execution with the round's user message", async () => {
      await converse();

      const [{ executionId }] = mockExecutionClient.create.mock.calls[0];
      expect(appendedActiveExecution()).toEqual({
        action: 'acquire',
        executionId,
        timelineExecutionId: expect.stringMatching(/::execution$/),
      });
    });

    it('sets the active execution with an update without fields on a HITL resume', async () => {
      conversationClient.get.mockResolvedValue({
        ...conversation,
        rounds: [createRound({ id: 'round-1', status: ConversationRoundStatus.awaitingPrompt })],
      });

      await converse();

      const [{ executionId }] = mockExecutionClient.create.mock.calls[0];
      expect(conversationClient.update).toHaveBeenCalledWith(
        { id: 'conversation-1' },
        {
          source: 'execution',
          access: 'converse',
          retryOnConflict: true,
          activeExecution: {
            action: 'acquire',
            executionId,
            timelineExecutionId: 'round-1::execution::1',
          },
        }
      );
      expect(conversationClient.appendEvents).not.toHaveBeenCalled();
    });

    it('sets the active execution for a sub-agent conversation too', async () => {
      conversationClient.get.mockResolvedValue({
        ...conversation,
        parent_conversation: { id: 'parent-1', relation: ConversationParentRelation.subagent },
      });

      await converse();

      expect(appendedActiveExecution()).toEqual(
        expect.objectContaining({ executionId: expect.any(String) })
      );
    });

    it('does not set the active execution when storeConversation is false', async () => {
      await converse({ storeConversation: false });

      expect(conversationClient.appendEvents).not.toHaveBeenCalled();
      expect(conversationClient.create).not.toHaveBeenCalled();
      expect(conversationClient.update).not.toHaveBeenCalled();
    });

    it('still returns the existing execution on an idempotent replay without setting the active execution', async () => {
      mockExecutionClient.create.mockRejectedValueOnce(conflictError());
      mockExecutionClient.peek.mockResolvedValueOnce({
        status: ExecutionStatus.completed,
        cursor: 3,
      });

      const result = await service.executeAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        executionId: 'exec-1',
        metadata: { execution_idempotency_key: 'Ev123' },
        params: { agentId: 'agent-1', nextInput: { message: 'hello' } },
        useTaskManager: true,
      });

      expect(result.executionId).toBe('exec-1');
      expect(conversationClient.appendEvents).not.toHaveBeenCalled();
      expect(conversationClient.create).not.toHaveBeenCalled();
      expect(conversationClient.update).not.toHaveBeenCalled();
      expect(mockExecutionClient.delete).not.toHaveBeenCalled();
    });

    it('trigger_mode never appends without setting the active execution', async () => {
      (attachmentsService.createStateManager as jest.Mock).mockReturnValue({
        getAccessedRefs: () => [],
        getAll: () => [],
        drainChanges: () => [],
      });

      await service.maybeExecuteAgent({
        mode: AgentExecutionMode.conversation,
        request: httpServerMock.createKibanaRequest(),
        params: {
          agentId: 'agent-1',
          conversationId: 'conversation-1',
          triggerMode: ChatTriggerMode.Never,
          nextInput: { message: 'Pool limit is now 200' },
        },
      });

      expect(conversationClient.appendEvents).toHaveBeenCalledTimes(1);
      expect(appendedActiveExecution()).toBeUndefined();
      expect(conversationClient.update).not.toHaveBeenCalled();
    });
  });
});
