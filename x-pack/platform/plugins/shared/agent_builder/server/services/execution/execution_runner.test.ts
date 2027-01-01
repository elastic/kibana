/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  concat,
  lastValueFrom,
  mergeMap,
  of,
  shareReplay,
  Subject,
  tap,
  throwError,
  timer,
  toArray,
  type Observable,
} from 'rxjs';
import {
  AgentBuilderErrorCode,
  AgentExecutionMode,
  ChatEventType,
  ConversationAccessControlMode,
  ConversationOriginType,
  EventActorType,
  TimelineEventType,
  isRequestAbortedError,
  serviceAccountUserId,
  type ChatAgentEvent,
  type ChatEvent,
  type ConversationRoundAuthor,
  type RoundCompleteEvent,
  type RoundInterruptedEvent,
  type RoundStartedEvent,
  type UserIdAndName,
  CONVERSATION_SCHEMA_VERSION,
  ConversationRoundStatus,
  DEFAULT_CONVERSATION_TITLE,
  ExecutionStatus,
} from '@kbn/agent-builder-common';
import type {
  ConversationAgentExecution,
  StoredConversationExecutionParams,
} from '@kbn/agent-builder-server';
import {
  elasticsearchServiceMock,
  httpServerMock,
  loggingSystemMock,
  securityServiceMock,
} from '@kbn/core/server/mocks';
import { userProfileServiceMock } from '@kbn/core-user-profile-server-mocks';
import { inferenceMock } from '@kbn/inference-plugin/server/mocks';
import type { SearchInferenceEndpointsPluginStart } from '@kbn/search-inference-endpoints/server';
import { asSpaceId } from '@kbn/core-spaces-common';
import { UserAttributes } from '@kbn/inference-tracing';
import { CANCELLATION_DEADLINE_MS } from './constants';
import { collectAndWriteEvents, handleAgentExecution, setUserAttributes } from './execution_runner';
import {
  EVENT_BATCH_MAX_EVENTS,
  EVENT_BATCH_RETRY_INITIAL_MS,
  EVENT_BATCH_RETRY_MAX_MS,
  FINAL_FLUSH_MAX_ATTEMPTS,
  FINAL_FLUSH_RETRY_DELAY_MS,
} from './constants';
import type { EventBatch } from './persistence';
import {
  createAgentsServiceStartMock,
  createConversationClientMock,
  createEmptyConversation,
  createMockedAgentRegistry,
  createMockedInternalAgent,
  createRound,
} from '../../test_utils';
import { resolveServices as actualResolveServices } from './utils/resolve_services';
import { pausedAndResumedRoundTimeline } from '../../test_utils/timeline';
import { loadTracingPrivacySettings, withConverseSpan } from '../../tracing';
import { executeAgent$, generateTitle, resolveServices } from './utils';
import type { Span } from '@opentelemetry/api';

jest.mock('./utils', () => {
  const actual = jest.requireActual('./utils');

  return {
    ...actual,
    executeAgent$: jest.fn(),
    resolveServices: jest.fn(),
    generateTitle: jest.fn(),
  };
});

jest.mock('uuid', () => {
  const actual = jest.requireActual('uuid');
  return {
    ...actual,
    v4: jest.fn(() => 'round-1'),
  };
});

const mockSpanSetAttribute = jest.fn();

jest.mock('../../tracing', () => {
  const actual = jest.requireActual('../../tracing');

  return {
    ...actual,
    withConverseSpan: jest.fn(
      (_opts: unknown, cb: (span: { setAttribute: jest.Mock }) => unknown) =>
        cb({ setAttribute: mockSpanSetAttribute })
    ),
    loadTracingPrivacySettings: jest.fn().mockResolvedValue({
      enabled: true,
      includeUserPrompts: true,
      includeLlmResponses: true,
      includeToolDetails: true,
      includeSystemPrompt: true,
      includeRealNames: true,
      includeRealIds: true,
      includeUserData: true,
    }),
  };
});

const executeAgentMock = executeAgent$ as jest.MockedFunction<typeof executeAgent$>;
const resolveServicesMock = resolveServices as jest.MockedFunction<typeof resolveServices>;
const withConverseSpanMock = withConverseSpan as jest.MockedFunction<typeof withConverseSpan>;
const loadTracingPrivacySettingsMock = loadTracingPrivacySettings as jest.MockedFunction<
  typeof loadTracingPrivacySettings
>;
const generateTitleMock = generateTitle as jest.MockedFunction<typeof generateTitle>;

const createModelProviderMock = () => ({
  getDefaultModel: jest.fn().mockResolvedValue({
    chatModel: { getConnector: () => ({ type: '.gen-ai' }) },
  }),
  selectModel: jest.fn().mockResolvedValue({
    chatModel: { getConnector: () => ({ type: '.gen-ai' }) },
  }),
});

const createTelemetryMocks = () => ({
  meteringService: { reportExecution: jest.fn().mockResolvedValue(undefined) },
  trackingService: { trackConversationRound: jest.fn(), trackError: jest.fn() },
  analyticsService: {
    reportRoundComplete: jest.fn(),
    reportExecutionComplete: jest.fn(),
    reportRoundError: jest.fn(),
    reportConversationSnapshot: jest.fn(),
  },
});
type TelemetryMocks = ReturnType<typeof createTelemetryMocks>;

const createUserProfileMock = () => {
  const userProfile = userProfileServiceMock.createStart();
  userProfile.bulkGet.mockResolvedValue([]);
  return userProfile;
};

const createDeps = ({
  conversationClient,
  telemetry = createTelemetryMocks(),
  analyticsService,
  userProfile = createUserProfileMock(),
}: {
  conversationClient: ReturnType<typeof createConversationClientMock>;
  telemetry?: TelemetryMocks;
  analyticsService?: { reportRoundComplete?: jest.Mock; reportRoundError?: jest.Mock };
  userProfile?: ReturnType<typeof createUserProfileMock>;
}) =>
  ({
    userProfile,
    logger: loggingSystemMock.createLogger(),
    runAgent: jest.fn(),
    agentService: {
      getRegistry: jest
        .fn()
        .mockResolvedValue({ get: jest.fn().mockResolvedValue({ name: 'Test agent' }) }),
    },
    ...telemetry,
    analyticsService: { ...telemetry.analyticsService, ...analyticsService },
    conversationService: {
      getScopedClientAsUser: jest.fn().mockResolvedValue(conversationClient),
    },
    uiSettings: {
      asScopedToClient: jest.fn().mockReturnValue({}),
    },
    savedObjects: {
      getScopedClient: jest.fn().mockReturnValue({}),
    },
  }) as never;

/**
 * Factories for the two `ChatAgentEvent`s that show up in every persistence-flow test.
 * Keep them permissive: callers can override any field via `overrides`.
 */
const makeRoundStartedEvent = (
  roundId: string = 'round-1',
  overrides: Partial<RoundStartedEvent['data']> = {}
): RoundStartedEvent =>
  ({
    type: ChatEventType.roundStarted,
    data: {
      round_id: roundId,
      input: { message: 'Hello' },
      started_at: '2024-01-01T00:00:00.000Z',
      ...overrides,
    },
  }) as RoundStartedEvent;

const makeRoundCompleteEvent = (roundId: string = 'round-1'): RoundCompleteEvent =>
  ({
    type: ChatEventType.roundComplete,
    // The END append is scoped to the started round, so the completed round must carry its id.
    data: { round: createRound({ id: roundId }) },
  }) as RoundCompleteEvent;

const mockAgentStream = (
  events: ChatAgentEvent[],
  mode: 'sync' | 'asyncShared' = 'sync',
  error?: Error
): void => {
  if (mode === 'sync') {
    executeAgentMock.mockReturnValue(of(...events) as Observable<ChatAgentEvent>);
    return;
  }
  const stream$: Observable<ChatAgentEvent> = error
    ? (concat(
        of(...events),
        throwError(() => error)
      ) as Observable<ChatAgentEvent>)
    : (of(...events) as Observable<ChatAgentEvent>);
  executeAgentMock.mockReturnValue(
    timer(0).pipe(
      mergeMap(() => stream$),
      shareReplay()
    )
  );
};

const stubResolveServices = (
  conversationClient: ReturnType<typeof createConversationClientMock>
): void => {
  resolveServicesMock.mockResolvedValue({
    conversationClient,
    defaultModel: { connectorId: 'connector-1' },
    modelProvider: createModelProviderMock(),
  } as never);
};

const runHandle = ({
  agentParams,
  conversationClient,
  telemetry,
  executionId = 'execution-1',
}: {
  agentParams: Record<string, unknown>;
  conversationClient: ReturnType<typeof createConversationClientMock>;
  telemetry?: TelemetryMocks;
  executionId?: string;
}) =>
  handleAgentExecution({
    execution: {
      executionId,
      executionMode: AgentExecutionMode.conversation,
      owner: { id: 'owner-1', username: 'owner' },
      // what the execution service stores: the round it opened and how it resolved the conversation
      agentParams: {
        conversationId: 'conversation-1',
        roundId: 'round-1',
        conversationOperation: 'UPDATE',
        receivedAt: '2024-01-01T00:00:00.000Z',
        ...agentParams,
      },
    } as never,
    deps: createDeps({ conversationClient, telemetry }),
    request: { headers: {} } as never,
    abortSignal: new AbortController().signal,
  });

const flushMicrotasks = () => new Promise((resolve) => setImmediate(resolve));

describe('handleAgentExecution', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    generateTitleMock.mockReturnValue(of('Generated title'));
  });

  it('forwards structured output settings on a standalone run', async () => {
    const conversationClient = createConversationClientMock();
    stubResolveServices(conversationClient);
    executeAgentMock.mockReturnValue(
      of({
        type: ChatEventType.messageComplete,
        data: { message_id: 'm-1', message_content: '' },
      } as ChatAgentEvent)
    );
    const outputSchema = {
      type: 'object',
      properties: { summary: { type: 'string' } },
    };

    const events$ = await handleAgentExecution({
      execution: {
        executionId: 'execution-1',
        executionMode: AgentExecutionMode.standalone,
        agentId: 'test-agent',
        agentParams: {
          nextInput: { message: 'summarize' },
          structuredOutput: true,
          outputSchema,
        },
      } as never,
      deps: createDeps({ conversationClient }),
      request: { headers: {} } as never,
      abortSignal: new AbortController().signal,
    });
    await lastValueFrom(events$.pipe(toArray()));

    expect(executeAgentMock).toHaveBeenCalledWith(
      expect.objectContaining({
        structuredOutput: true,
        outputSchema,
        executionMode: AgentExecutionMode.standalone,
      })
    );
  });

  it('forwards the caller reasoningLevel to the agent run unchanged', async () => {
    const conversationClient = createConversationClientMock();
    stubResolveServices(conversationClient);
    executeAgentMock.mockReturnValue(
      of({
        type: ChatEventType.messageComplete,
        data: { message_id: 'm-1', message_content: '' },
      } as ChatAgentEvent)
    );

    const events$ = await handleAgentExecution({
      execution: {
        executionId: 'execution-1',
        executionMode: AgentExecutionMode.standalone,
        agentId: 'test-agent',
        agentParams: {
          nextInput: { message: 'summarize' },
          reasoningLevel: 'low',
        },
      } as never,
      deps: createDeps({ conversationClient }),
      request: { headers: {} } as never,
      abortSignal: new AbortController().signal,
    });
    await lastValueFrom(events$.pipe(toArray()));

    expect(resolveServicesMock).toHaveBeenCalledTimes(1);
    expect(resolveServicesMock.mock.calls[0][0]).not.toHaveProperty('reasoningLevel');
    expect(executeAgentMock).toHaveBeenCalledWith(
      expect.objectContaining({ reasoningLevel: 'low' })
    );
  });

  it('passes the resolved defaultModel to the agent run', async () => {
    const conversationClient = createConversationClientMock();
    resolveServicesMock.mockResolvedValue({
      defaultModel: { featureId: 'my_feature' },
      modelProvider: createModelProviderMock(),
    } as never);
    executeAgentMock.mockReturnValue(
      of({
        type: ChatEventType.messageComplete,
        data: { message_id: 'm-1', message_content: '' },
      } as ChatAgentEvent)
    );

    const events$ = await handleAgentExecution({
      execution: {
        executionId: 'execution-1',
        executionMode: AgentExecutionMode.standalone,
        agentId: 'test-agent',
        agentParams: {
          nextInput: { message: 'summarize' },
          connectorId: 'connector-1',
          inferenceFeatureId: 'my_feature',
        },
      } as never,
      deps: createDeps({ conversationClient }),
      request: { headers: {} } as never,
      abortSignal: new AbortController().signal,
    });
    await lastValueFrom(events$.pipe(toArray()));

    expect(resolveServicesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: 'test-agent',
        connectorId: 'connector-1',
        inferenceFeatureId: 'my_feature',
      })
    );
    expect(executeAgentMock).toHaveBeenCalledWith(
      expect.objectContaining({ defaultModel: { featureId: 'my_feature' } })
    );
    expect(executeAgentMock.mock.calls[0][0]).not.toHaveProperty('defaultConnectorId');
  });

  it('passes the resolved defaultModel to a conversation run', async () => {
    const conversation = createEmptyConversation({
      id: 'conversation-1',
      agent_id: 'test-agent',
      user: { id: 'owner-id', username: 'owner' },
    });
    const conversationClient = createConversationClientMock();
    conversationClient.get.mockResolvedValue(conversation);
    conversationClient.replaceRoundEvents.mockResolvedValue(conversation);
    resolveServicesMock.mockResolvedValue({
      defaultModel: { featureId: 'my_feature' },
      modelProvider: createModelProviderMock(),
    } as never);
    mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);

    const events$ = await runHandle({
      agentParams: { inferenceFeatureId: 'my_feature' },
      conversationClient,
    });
    await lastValueFrom(events$.pipe(toArray()));

    expect(resolveServicesMock).toHaveBeenCalledWith(
      expect.objectContaining({ inferenceFeatureId: 'my_feature' })
    );
    expect(executeAgentMock).toHaveBeenCalledWith(
      expect.objectContaining({ defaultModel: { featureId: 'my_feature' } })
    );
  });

  describe('model source of a stored execution', () => {
    afterEach(() => {
      resolveServicesMock.mockReset();
    });

    // Runs the real `resolveServices` against a stored record, so the source handed to the run is
    // the one derived from `agent_params`, not a stub.
    const runStoredStandaloneExecution = async (agentParams: Record<string, unknown>) => {
      const agentRegistry = createMockedAgentRegistry();
      agentRegistry.get.mockResolvedValue(createMockedInternalAgent({ id: 'test-agent' }));
      const agentService = createAgentsServiceStartMock();
      agentService.getRegistry.mockResolvedValue(agentRegistry);
      const getForFeature: jest.MockedFn<
        SearchInferenceEndpointsPluginStart['endpoints']['getForFeature']
      > = jest.fn();
      resolveServicesMock.mockImplementation(actualResolveServices);
      executeAgentMock.mockReturnValue(
        of({
          type: ChatEventType.messageComplete,
          data: { message_id: 'm-1', message_content: '' },
        } as ChatAgentEvent)
      );

      const events$ = await handleAgentExecution({
        execution: {
          executionId: 'execution-1',
          executionMode: AgentExecutionMode.standalone,
          agentId: 'test-agent',
          agentParams: { nextInput: { message: 'summarize' }, ...agentParams },
        } as never,
        deps: {
          ...(createDeps({ conversationClient: createConversationClientMock() }) as object),
          agentService,
          inference: inferenceMock.createStartContract(),
          searchInferenceEndpoints: { endpoints: { getForFeature } },
          security: securityServiceMock.createStart(),
          elasticsearch: elasticsearchServiceMock.createStart(),
        } as never,
        request: httpServerMock.createKibanaRequest(),
        abortSignal: new AbortController().signal,
      });
      await lastValueFrom(events$.pipe(toArray()));
      return { getForFeature };
    };

    it('runs a stored execution without inferenceFeatureId on the connector path', async () => {
      const { getForFeature } = await runStoredStandaloneExecution({
        connectorId: 'connector-1',
      });

      expect(executeAgentMock).toHaveBeenCalledWith(
        expect.objectContaining({ defaultModel: { connectorId: 'connector-1' } })
      );
      expect(getForFeature).not.toHaveBeenCalled();
    });

    it('runs a stored execution carrying inferenceFeatureId on the feature path', async () => {
      const { getForFeature } = await runStoredStandaloneExecution({
        inferenceFeatureId: 'my_feature',
      });

      expect(executeAgentMock).toHaveBeenCalledWith(
        expect.objectContaining({ defaultModel: { featureId: 'my_feature' } })
      );
      expect(getForFeature).not.toHaveBeenCalled();
    });
  });

  it('loads tracing privacy settings from the request-scoped saved objects client', async () => {
    const conversation = createEmptyConversation({
      id: 'conversation-1',
      agent_id: 'test-agent',
      user: { id: 'owner-id', username: 'owner' },
    });
    const conversationClient = createConversationClientMock();
    conversationClient.get.mockResolvedValue(conversation);
    conversationClient.update.mockResolvedValue(conversation);
    stubResolveServices(conversationClient);
    executeAgentMock.mockReturnValue(
      of({
        type: ChatEventType.roundComplete,
        data: { round: createRound({}) },
      } as RoundCompleteEvent)
    );

    const request = httpServerMock.createKibanaRequest({ spaceId: asSpaceId('marketing') });
    const soClient = { id: 'so-marketing' };
    const uiSettingsClient = { id: 'ui-marketing' };
    const privacySettings = {
      enabled: true,
      includeUserPrompts: false,
      includeLlmResponses: false,
      includeToolDetails: false,
      includeSystemPrompt: false,
      includeRealNames: false,
      includeRealIds: false,
      includeUserData: false,
    };
    loadTracingPrivacySettingsMock.mockResolvedValue(privacySettings);

    const logger = loggingSystemMock.createLogger();
    const deps = createDeps({ conversationClient });
    (deps as { logger: ReturnType<typeof loggingSystemMock.createLogger> }).logger = logger;
    const getScopedClient = jest.fn().mockReturnValue(soClient);
    const asScopedToClient = jest.fn().mockReturnValue(uiSettingsClient);
    (deps as { savedObjects: { getScopedClient: jest.Mock } }).savedObjects.getScopedClient =
      getScopedClient;
    (deps as { uiSettings: { asScopedToClient: jest.Mock } }).uiSettings.asScopedToClient =
      asScopedToClient;
    const events$ = await handleAgentExecution({
      execution: {
        executionId: 'execution-1',
        executionMode: AgentExecutionMode.conversation,
        owner: { id: 'owner-1', username: 'owner' },
        agentParams: {
          agentId: 'test-agent',
          conversationId: 'conversation-1',
          roundId: 'round-1',
          conversationOperation: 'UPDATE',
          receivedAt: '2024-01-01T00:00:00.000Z',
          nextInput: { message: 'Hello' },
        },
      } as never,
      deps,
      request,
      abortSignal: new AbortController().signal,
    });
    await lastValueFrom(events$.pipe(toArray()));

    expect(getScopedClient).toHaveBeenCalledWith(request);
    expect(asScopedToClient).toHaveBeenCalledWith(soClient);
    expect(loadTracingPrivacySettingsMock).toHaveBeenCalledWith({
      uiSettingsClient,
      logger,
      spaceId: 'marketing',
    });
    expect(withConverseSpanMock).toHaveBeenCalledWith(
      expect.objectContaining({
        spaceId: 'marketing',
        privacySettings,
      }),
      expect.any(Function)
    );
  });

  it('reports metering with the resolved conversation id when continuing by origin', async () => {
    const origin = {
      external_conversation_id: 'team:T123/channel:C123/thread:callback-continuation',
    };
    const conversation = createEmptyConversation({
      id: 'conversation-from-origin',
      title: 'Existing conversation',
      agent_id: 'test-agent',
      origin,
    });
    const conversationClient = createConversationClientMock();
    conversationClient.get.mockResolvedValue(conversation);
    conversationClient.update.mockResolvedValue(conversation);

    const roundCompleteEvent: ChatEvent = {
      type: ChatEventType.roundComplete,
      data: {
        round: createRound({}),
      },
    };
    executeAgentMock.mockReturnValue(of(roundCompleteEvent));
    resolveServicesMock.mockResolvedValue({
      conversationClient,
      defaultModel: { connectorId: 'connector-1' },
      modelProvider: createModelProviderMock(),
    } as never);

    const reportExecution = jest.fn().mockResolvedValue(undefined);
    const agentRegistry = {
      get: jest.fn().mockResolvedValue({ name: 'Test agent' }),
    };

    const execution = {
      executionId: 'execution-1',
      executionMode: AgentExecutionMode.conversation,
      owner: { id: 'owner-1', username: 'owner' },
      agentParams: {
        agentId: 'test-agent',
        conversationId: 'conversation-from-origin',
        conversationOperation: 'UPDATE',
        receivedAt: '2024-01-01T00:00:00.000Z',
        roundId: 'round-1',
        origin,
        nextInput: {
          message: 'Continue this thread',
        },
      },
    } as never;

    const events$ = await handleAgentExecution({
      execution,
      deps: {
        logger: loggingSystemMock.createLogger(),
        runAgent: jest.fn(),
        agentService: {
          getRegistry: jest.fn().mockResolvedValue(agentRegistry),
        },
        meteringService: {
          reportExecution,
        },
        conversationService: {
          getScopedClientAsUser: jest.fn().mockResolvedValue(conversationClient),
        },
        uiSettings: {
          asScopedToClient: jest.fn().mockReturnValue({}),
        },
        savedObjects: {
          getScopedClient: jest.fn().mockReturnValue({}),
        },
      } as never,
      request: { headers: {} } as never,
      abortSignal: new AbortController().signal,
    });

    await lastValueFrom(events$.pipe(toArray()));

    expect(reportExecution).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conversation-from-origin',
      })
    );
  });

  it('rejects a record written before the conversation was resolved on the request node', async () => {
    const conversationClient = createConversationClientMock();
    stubResolveServices(conversationClient);

    await expect(
      runHandle({
        agentParams: {
          agentId: 'test-agent',
          conversationId: undefined,
          roundId: undefined,
          conversationOperation: undefined,
          nextInput: { message: 'Hello' },
        },
        conversationClient,
      })
    ).rejects.toThrow('Execution is missing required conversation parameters');

    // Nothing is written for a record it cannot run, so the request can simply be sent again.
    expect(conversationClient.get).not.toHaveBeenCalled();
    expect(conversationClient.create).not.toHaveBeenCalled();
    expect(conversationClient.appendEvents).not.toHaveBeenCalled();
  });

  it('rejects a record that does not say who it runs for', async () => {
    const conversationClient = createConversationClientMock();
    stubResolveServices(conversationClient);

    await expect(
      handleAgentExecution({
        execution: {
          executionId: 'execution-1',
          executionMode: AgentExecutionMode.conversation,
          agentParams: {
            agentId: 'test-agent',
            conversationId: 'conversation-1',
            roundId: 'round-1',
            conversationOperation: 'UPDATE',
            receivedAt: '2024-01-01T00:00:00.000Z',
            nextInput: { message: 'Hello' },
          },
        } as never,
        deps: createDeps({ conversationClient }),
        request: { headers: {} } as never,
        abortSignal: new AbortController().signal,
      })
    ).rejects.toThrow('Execution is missing required conversation parameters');
  });

  it('acts as the recorded owner, without their admin rights', async () => {
    const conversation = createEmptyConversation({
      id: 'conversation-1',
      agent_id: 'test-agent',
    });
    const conversationClient = createConversationClientMock();
    conversationClient.get.mockResolvedValue(conversation);
    conversationClient.replaceRoundEvents.mockResolvedValue(conversation);
    mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);
    stubResolveServices(conversationClient);

    const deps = createDeps({ conversationClient });
    const events$ = await handleAgentExecution({
      execution: {
        executionId: 'execution-1',
        executionMode: AgentExecutionMode.conversation,
        owner: { id: 'profile-alice', username: 'alice' },
        agentParams: {
          agentId: 'test-agent',
          conversationId: 'conversation-1',
          roundId: 'round-1',
          conversationOperation: 'UPDATE',
          receivedAt: '2024-01-01T00:00:00.000Z',
          nextInput: { message: 'Hello' },
        },
      } as never,
      deps,
      request: { headers: {} } as never,
      abortSignal: new AbortController().signal,
    });
    await lastValueFrom(events$.pipe(toArray()));

    expect(
      (deps as unknown as { conversationService: { getScopedClientAsUser: jest.Mock } })
        .conversationService.getScopedClientAsUser
    ).toHaveBeenCalledWith({
      request: { headers: {} },
      user: { id: 'profile-alice', username: 'alice', isAdmin: false },
    });
  });

  describe('conversation storage modes', () => {
    it('reads an existing conversation it does not store with get, and writes nothing to it', async () => {
      const conversation = createEmptyConversation({
        id: 'conversation-1',
        agent_id: 'test-agent',
        title: 'Existing conversation',
      });
      const conversationClient = createConversationClientMock();
      conversationClient.get.mockResolvedValue(conversation);
      mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);
      stubResolveServices(conversationClient);

      const events$ = await runHandle({
        agentParams: {
          agentId: 'test-agent',
          nextInput: { message: 'Summarize' },
          storeConversation: false,
        },
        conversationClient,
      });
      await lastValueFrom(events$.pipe(toArray()));

      expect(conversationClient.get).toHaveBeenCalledWith('conversation-1');
      expect(conversationClient.exists).not.toHaveBeenCalled();
      expect(conversationClient.create).not.toHaveBeenCalled();
      expect(conversationClient.update).not.toHaveBeenCalled();
      expect(conversationClient.appendEvents).not.toHaveBeenCalled();
      expect(conversationClient.replaceRoundEvents).not.toHaveBeenCalled();
      expect(executeAgentMock).toHaveBeenCalledWith(
        expect.objectContaining({
          conversation: expect.objectContaining({ id: 'conversation-1', operation: 'UPDATE' }),
          conversationAccess: 'readOnly',
        })
      );
    });

    it('fails instead of running on a placeholder when the conversation is gone', async () => {
      const conversationClient = createConversationClientMock();
      conversationClient.get.mockRejectedValue(new Error('Conversation not found'));
      stubResolveServices(conversationClient);

      await expect(
        runHandle({
          agentParams: {
            agentId: 'test-agent',
            nextInput: { message: 'Summarize' },
            storeConversation: false,
          },
          conversationClient,
        })
      ).rejects.toThrow('Conversation not found');
      expect(executeAgentMock).not.toHaveBeenCalled();
    });

    it('does not generate a title for a conversation it does not store', async () => {
      const conversation = createEmptyConversation({
        id: 'conversation-1',
        agent_id: 'test-agent',
        title: DEFAULT_CONVERSATION_TITLE,
      });
      const conversationClient = createConversationClientMock();
      conversationClient.get.mockResolvedValue(conversation);
      mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);
      stubResolveServices(conversationClient);

      const events$ = await runHandle({
        agentParams: {
          agentId: 'test-agent',
          nextInput: { message: 'Summarize' },
          storeConversation: false,
        },
        conversationClient,
      });
      await lastValueFrom(events$.pipe(toArray()));

      expect(generateTitleMock).not.toHaveBeenCalled();
    });

    it('generates a title for a stored thread without a title', async () => {
      const conversation = createEmptyConversation({
        id: 'conversation-1',
        agent_id: 'test-agent',
        title: '',
      });
      const conversationClient = createConversationClientMock();
      conversationClient.get.mockResolvedValue(conversation);
      conversationClient.appendEvents.mockImplementation(async (request) => ({
        ...conversation,
        schema_version: 1,
        events: request.events,
      }));
      conversationClient.replaceRoundEvents.mockImplementation(async (request) => ({
        ...conversation,
        schema_version: 1,
        events: request.events,
      }));
      mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);
      stubResolveServices(conversationClient);

      const events$ = await runHandle({
        agentParams: { agentId: 'test-agent', nextInput: { message: 'Summarize' } },
        conversationClient,
      });
      await lastValueFrom(events$.pipe(toArray()));

      expect(generateTitleMock).toHaveBeenCalled();
    });

    it('marks a one-shot run as storing nothing, but not as read-only', async () => {
      const conversationClient = createConversationClientMock();
      mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);
      stubResolveServices(conversationClient);

      const events$ = await runHandle({
        agentParams: {
          agentId: 'test-agent',
          nextInput: { message: 'Hello' },
          storeConversation: false,
          conversationOperation: 'CREATE',
        },
        conversationClient,
      });
      await lastValueFrom(events$.pipe(toArray()));

      expect(executeAgentMock).toHaveBeenCalledWith(
        expect.objectContaining({ conversationAccess: 'none' })
      );
    });

    it('marks a storing run as storing and not read-only', async () => {
      const conversation = createEmptyConversation({
        id: 'conversation-1',
        agent_id: 'test-agent',
      });
      const conversationClient = createConversationClientMock();
      conversationClient.get.mockResolvedValue(conversation);
      conversationClient.appendEvents.mockResolvedValue(conversation);
      conversationClient.replaceRoundEvents.mockResolvedValue(conversation);
      mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);
      stubResolveServices(conversationClient);

      const events$ = await runHandle({
        agentParams: { agentId: 'test-agent', nextInput: { message: 'Hello' } },
        conversationClient,
      });
      await lastValueFrom(events$.pipe(toArray()));

      expect(executeAgentMock).toHaveBeenCalledWith(
        expect.objectContaining({ conversationAccess: 'readWrite' })
      );
    });
  });

  describe('round origin attribution', () => {
    const originAuthor = { id: 'U123', full_name: 'Jane Doe', username: 'jane' };
    const origin = {
      type: ConversationOriginType.Slack,
      external_conversation_id: 'team:T123/channel:C123/thread:1712345678.000100',
      author: originAuthor,
    };

    const setup = ({ roundCompleteEvent }: { roundCompleteEvent: RoundCompleteEvent }) => {
      const conversation = createEmptyConversation({
        id: 'conversation-from-origin',
        agent_id: 'test-agent',
        origin: { external_conversation_id: origin.external_conversation_id },
      });
      const conversationClient = createConversationClientMock();
      conversationClient.get.mockResolvedValue(conversation);
      conversationClient.getByOrigin.mockResolvedValue(conversation);
      conversationClient.update.mockResolvedValue(conversation);

      executeAgentMock.mockReturnValue(of(roundCompleteEvent));
      resolveServicesMock.mockResolvedValue({
        conversationClient,
        defaultModel: { connectorId: 'connector-1' },
        modelProvider: createModelProviderMock(),
      } as never);

      const deps = createDeps({ conversationClient });

      return { conversationClient, deps };
    };

    const runExecution = async ({
      deps,
      executionOrigin,
    }: {
      deps: unknown;
      executionOrigin?: typeof origin;
    }) => {
      const events$ = await handleAgentExecution({
        execution: {
          executionId: 'execution-1',
          executionMode: AgentExecutionMode.conversation,
          owner: { id: 'owner-1', username: 'owner' },
          agentParams: {
            agentId: 'test-agent',
            origin: executionOrigin,
            conversationId: 'conversation-from-origin',
            conversationOperation: 'UPDATE',
            receivedAt: '2024-01-01T00:00:00.000Z',
            roundId: 'round-1',
            nextInput: { message: 'Continue this thread' },
          },
        } as never,
        deps: deps as never,
        request: { headers: {} } as never,
        abortSignal: new AbortController().signal,
      });

      return lastValueFrom(events$.pipe(toArray()));
    };

    it('reads the conversation the service resolved and forwards the full origin to the agent run', async () => {
      const { conversationClient, deps } = setup({
        roundCompleteEvent: {
          type: ChatEventType.roundComplete,
          data: { round: createRound({}) },
        },
      });

      await runExecution({ deps, executionOrigin: origin });

      expect(conversationClient.get).toHaveBeenCalledWith('conversation-from-origin');
      expect(conversationClient.getByOrigin).not.toHaveBeenCalled();
      expect(executeAgentMock).toHaveBeenCalledWith(expect.objectContaining({ origin }));
    });
  });

  describe('round author attribution', () => {
    const createConversationExecution = ({
      owner,
      agentParams,
    }: {
      owner: UserIdAndName;
      agentParams?: Partial<StoredConversationExecutionParams>;
    }): ConversationAgentExecution => ({
      executionId: 'execution-1',
      '@timestamp': '2024-01-01T00:00:00.000Z',
      status: ExecutionStatus.running,
      agentId: 'test-agent',
      spaceId: 'default',
      owner,
      executionMode: AgentExecutionMode.conversation,
      agentParams: {
        agentId: 'test-agent',
        conversationId: 'conversation-1',
        roundId: 'round-1',
        conversationOperation: 'UPDATE',
        receivedAt: '2024-01-01T00:00:00.000Z',
        nextInput: { message: 'Hello' },
        ...agentParams,
      },
    });

    /**
     * Runs one round to completion for `owner`, optionally with a stored author decoration and
     * with the author the conversation client should resolve to. Returns the mocks to assert on.
     */
    const runRound = async ({
      owner,
      requestAuthor,
      resolvedAuthor,
      exposeConversationClient = true,
    }: {
      owner: UserIdAndName;
      requestAuthor?: StoredConversationExecutionParams['author'];
      resolvedAuthor?: ReturnType<ReturnType<typeof createConversationClientMock>['getAuthor']>;
      exposeConversationClient?: boolean;
    }) => {
      const conversation = createEmptyConversation({
        id: 'conversation-1',
        agent_id: 'test-agent',
      });
      const conversationClient = createConversationClientMock();
      conversationClient.get.mockResolvedValue(conversation);
      conversationClient.update.mockResolvedValue(conversation);
      if (resolvedAuthor) {
        conversationClient.getAuthor.mockReturnValue(resolvedAuthor);
      }

      executeAgentMock.mockReturnValue(
        of({
          type: ChatEventType.roundComplete,
          data: { round: createRound({}) },
        } as RoundCompleteEvent)
      );
      resolveServicesMock.mockResolvedValue({
        ...(exposeConversationClient ? { conversationClient } : {}),
        defaultModel: { connectorId: 'connector-1' },
        modelProvider: createModelProviderMock(),
      } as never);

      const deps = createDeps({ conversationClient });

      const events$ = await handleAgentExecution({
        execution: createConversationExecution({
          owner,
          agentParams: requestAuthor ? { author: requestAuthor } : {},
        }),
        deps,
        request: httpServerMock.createKibanaRequest(),
        abortSignal: new AbortController().signal,
      });
      await lastValueFrom(events$.pipe(toArray()));

      return { conversationClient, deps };
    };

    it('attributes the round to the user the execution was created for', async () => {
      const author = { id: 'test-user-id', username: 'test_user' };

      await runRound({ owner: author, resolvedAuthor: author });

      expect(executeAgentMock).toHaveBeenCalledWith(expect.objectContaining({ author }));
    });

    it('passes the stored author decoration to the conversation client', async () => {
      const owner = {
        id: 'service_account:kibana/alertzero-workers',
        username: 'kibana/alertzero-workers',
        type: 'service_account' as const,
      };
      const decoration = { full_name: 'Attack Discovery Review' };

      const { conversationClient } = await runRound({
        owner,
        requestAuthor: decoration,
        resolvedAuthor: { ...owner, ...decoration },
      });

      expect(conversationClient.getAuthor).toHaveBeenCalledWith(undefined, decoration);
      expect(executeAgentMock).toHaveBeenCalledWith(
        expect.objectContaining({ author: { ...owner, ...decoration } })
      );
    });

    it('acts as the execution owner, keeping a service account typed', async () => {
      const owner = {
        id: 'service_account:kibana/automation',
        username: 'kibana/automation',
        type: 'service_account' as const,
      };

      const { deps } = await runRound({ owner, exposeConversationClient: false });

      const { conversationService } = deps as unknown as {
        conversationService: { getScopedClientAsUser: jest.Mock };
      };
      expect(conversationService.getScopedClientAsUser).toHaveBeenCalledWith(
        expect.objectContaining({ user: { ...owner, isAdmin: false } })
      );
    });
  });

  describe('converse span user identity', () => {
    it('sets the round author on the span for public UPDATE', async () => {
      const author = { id: 'author-id', username: 'author' };
      const conversation = createEmptyConversation({
        id: 'conversation-1',
        agent_id: 'test-agent',
        user: { id: 'owner-id', username: 'owner' },
      });
      const conversationClient = createConversationClientMock();
      conversationClient.get.mockResolvedValue(conversation);
      conversationClient.update.mockResolvedValue(conversation);
      conversationClient.getAuthor.mockReturnValue(author);

      executeAgentMock.mockReturnValue(
        of({
          type: ChatEventType.roundComplete,
          data: { round: createRound({}) },
        } as RoundCompleteEvent)
      );
      resolveServicesMock.mockResolvedValue({
        conversationClient,
        defaultModel: { connectorId: 'connector-1' },
        modelProvider: createModelProviderMock(),
      } as never);

      const events$ = await handleAgentExecution({
        execution: {
          executionId: 'execution-1',
          executionMode: AgentExecutionMode.conversation,
          owner: author,
          agentParams: {
            agentId: 'test-agent',
            conversationId: 'conversation-1',
            roundId: 'round-1',
            conversationOperation: 'UPDATE',
            receivedAt: '2024-01-01T00:00:00.000Z',
            nextInput: { message: 'Hello' },
          },
        } as never,
        deps: createDeps({ conversationClient }),
        request: { headers: {} } as never,
        abortSignal: new AbortController().signal,
      });

      await lastValueFrom(events$.pipe(toArray()));

      expect(withConverseSpanMock).toHaveBeenCalled();
      expect(mockSpanSetAttribute).toHaveBeenCalledWith(UserAttributes.UserId, 'author-id');
      expect(mockSpanSetAttribute).toHaveBeenCalledWith(UserAttributes.UserName, 'author');
      expect(mockSpanSetAttribute).not.toHaveBeenCalledWith(UserAttributes.UserId, 'owner-id');
    });

    it('reports the stored owner of a conversation this request created', async () => {
      const createdUser = { id: 'created-user-id', username: 'created_user' };
      const createdConversation = createEmptyConversation({
        id: 'new-conversation',
        agent_id: 'test-agent',
        user: createdUser,
      });
      const conversationClient = createConversationClientMock();
      conversationClient.get.mockResolvedValue(createdConversation);
      conversationClient.appendEvents.mockResolvedValue(createdConversation);
      conversationClient.replaceRoundEvents.mockResolvedValue(createdConversation);

      mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);
      stubResolveServices(conversationClient);

      const events$ = await handleAgentExecution({
        execution: {
          executionId: 'execution-1',
          executionMode: AgentExecutionMode.conversation,
          // an API key caller with no profile id: the round carries no author
          owner: { username: 'created_user' },
          agentParams: {
            agentId: 'test-agent',
            conversationId: 'new-conversation',
            roundId: 'round-1',
            conversationOperation: 'CREATE',
            receivedAt: '2024-01-01T00:00:00.000Z',
            nextInput: { message: 'Hello' },
          },
        } as never,
        deps: createDeps({ conversationClient }),
        request: { headers: {} } as never,
        abortSignal: new AbortController().signal,
      });

      await lastValueFrom(events$.pipe(toArray()));

      expect(mockSpanSetAttribute).not.toHaveBeenCalledWith(UserAttributes.UserId, 'unknown');
      expect(mockSpanSetAttribute).not.toHaveBeenCalledWith(UserAttributes.UserName, 'unknown');
      expect(mockSpanSetAttribute).toHaveBeenCalledWith(UserAttributes.UserId, 'created-user-id');
      expect(mockSpanSetAttribute).toHaveBeenCalledWith(UserAttributes.UserName, 'created_user');
    });

    it('reports no identity for a run whose conversation is never stored', async () => {
      const conversationClient = createConversationClientMock();
      mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);
      stubResolveServices(conversationClient);

      const events$ = await runHandle({
        agentParams: {
          agentId: 'test-agent',
          nextInput: { message: 'Hello' },
          storeConversation: false,
          conversationOperation: 'CREATE',
        },
        conversationClient,
      });

      await lastValueFrom(events$.pipe(toArray()));

      // The placeholder owner is nobody, and no write will ever resolve one.
      expect(mockSpanSetAttribute).not.toHaveBeenCalledWith(UserAttributes.UserId, 'unknown');
      expect(mockSpanSetAttribute).not.toHaveBeenCalledWith(UserAttributes.UserName, 'unknown');
    });

    describe('user profile', () => {
      const author = { id: 'author-id', username: '1234567890' };

      const runWithProfile = async ({
        roundAuthor = author,
        agentParams = {},
        includeUserData = true,
      }: {
        roundAuthor?: ConversationRoundAuthor;
        agentParams?: Record<string, unknown>;
        includeUserData?: boolean;
      } = {}) => {
        loadTracingPrivacySettingsMock.mockResolvedValueOnce({
          enabled: true,
          includeUserPrompts: true,
          includeLlmResponses: true,
          includeToolDetails: true,
          includeSystemPrompt: true,
          includeRealNames: true,
          includeRealIds: true,
          includeUserData,
        });

        const conversation = createEmptyConversation({
          id: 'conversation-1',
          agent_id: 'test-agent',
          user: { id: 'owner-id', username: 'owner' },
        });
        const conversationClient = createConversationClientMock();
        conversationClient.get.mockResolvedValue(conversation);
        conversationClient.update.mockResolvedValue(conversation);
        conversationClient.getAuthor.mockReturnValue(roundAuthor);

        const userProfile = createUserProfileMock();
        userProfile.bulkGet.mockResolvedValue([
          {
            uid: 'author-id',
            enabled: true,
            user: {
              username: '1234567890',
              email: 'jane.doe@example.com',
              full_name: 'Jane Doe',
            },
            data: {},
          },
        ]);

        executeAgentMock.mockReturnValue(
          of({
            type: ChatEventType.roundComplete,
            data: { round: createRound({}) },
          } as RoundCompleteEvent)
        );
        stubResolveServices(conversationClient);

        const events$ = await handleAgentExecution({
          execution: {
            executionId: 'execution-1',
            executionMode: AgentExecutionMode.conversation,
            owner: author,
            agentParams: {
              agentId: 'test-agent',
              conversationId: 'conversation-1',
              roundId: 'round-1',
              conversationOperation: 'UPDATE',
              receivedAt: '2024-01-01T00:00:00.000Z',
              nextInput: { message: 'Hello' },
              ...agentParams,
            },
          } as never,
          deps: createDeps({ conversationClient, userProfile }),
          request: { headers: {} } as never,
          abortSignal: new AbortController().signal,
        });
        await lastValueFrom(events$.pipe(toArray()));

        return { userProfile };
      };

      it('sets the email and full name of the traced user on the span', async () => {
        const { userProfile } = await runWithProfile();

        expect(userProfile.bulkGet).toHaveBeenCalledWith({ uids: new Set(['author-id']) });
        expect(mockSpanSetAttribute).toHaveBeenCalledWith(
          UserAttributes.UserEmail,
          'jane.doe@example.com'
        );
        expect(mockSpanSetAttribute).toHaveBeenCalledWith(UserAttributes.UserFullName, 'Jane Doe');
      });

      it('does not read the profile when user data is left out of traces', async () => {
        const { userProfile } = await runWithProfile({ includeUserData: false });

        expect(userProfile.bulkGet).not.toHaveBeenCalled();
        expect(mockSpanSetAttribute).not.toHaveBeenCalledWith(
          UserAttributes.UserEmail,
          expect.anything()
        );
        expect(mockSpanSetAttribute).not.toHaveBeenCalledWith(
          UserAttributes.UserFullName,
          expect.anything()
        );
      });

      it('does not read a profile for an external author', async () => {
        const externalAuthor = { id: 'U123', username: 'jane.slack' };

        const { userProfile } = await runWithProfile({
          roundAuthor: externalAuthor,
          agentParams: {
            origin: {
              type: ConversationOriginType.Slack,
              external_conversation_id: 'team:T123/channel:C123/thread:1712345678.000100',
              author: externalAuthor,
            },
          },
        });

        expect(userProfile.bulkGet).not.toHaveBeenCalled();
        expect(mockSpanSetAttribute).toHaveBeenCalledWith(UserAttributes.UserId, 'U123');
        expect(mockSpanSetAttribute).not.toHaveBeenCalledWith(
          UserAttributes.UserEmail,
          expect.anything()
        );
      });

      it('sets the full name an external author carries on the span', async () => {
        const externalAuthor = { id: 'U123', username: 'jane.slack', full_name: 'Jane Slack' };

        const { userProfile } = await runWithProfile({
          roundAuthor: externalAuthor,
          agentParams: {
            origin: {
              type: ConversationOriginType.Slack,
              external_conversation_id: 'team:T123/channel:C123/thread:1712345678.000100',
              author: externalAuthor,
            },
          },
        });

        expect(userProfile.bulkGet).not.toHaveBeenCalled();
        expect(mockSpanSetAttribute).toHaveBeenCalledWith(
          UserAttributes.UserFullName,
          'Jane Slack'
        );
      });

      it('sets the full name a service account author carries on the span', async () => {
        const { userProfile } = await runWithProfile({
          roundAuthor: {
            id: serviceAccountUserId('account-1'),
            username: 'account-1',
            type: 'service_account',
            full_name: 'Nightly triage',
          },
        });

        expect(userProfile.bulkGet).not.toHaveBeenCalled();
        expect(mockSpanSetAttribute).toHaveBeenCalledWith(
          UserAttributes.UserFullName,
          'Nightly triage'
        );
      });

      it('prefers the full name of the user profile over the one the author carries', async () => {
        await runWithProfile({ roundAuthor: { ...author, full_name: 'Author Name' } });

        expect(mockSpanSetAttribute).toHaveBeenCalledWith(UserAttributes.UserFullName, 'Jane Doe');
        expect(mockSpanSetAttribute).not.toHaveBeenCalledWith(
          UserAttributes.UserFullName,
          'Author Name'
        );
      });
    });
  });

  describe('SSE execution_started projection', () => {
    it('emits execution_started at round start (before execution_terminated) on the normal path', async () => {
      const conversation = createEmptyConversation({
        id: 'conversation-1',
        agent_id: 'test-agent',
      });
      const conversationClient = createConversationClientMock();
      conversationClient.get.mockResolvedValue(conversation);
      conversationClient.appendEvents.mockResolvedValue(conversation);
      conversationClient.replaceRoundEvents.mockResolvedValue(conversation);

      mockAgentStream(
        [
          makeRoundStartedEvent('round-1', { started_at: '2024-01-01T00:00:00.000Z' }),
          {
            type: ChatEventType.roundComplete,
            data: {
              round: createRound({
                id: 'round-1',
                status: ConversationRoundStatus.completed,
              }),
            },
          } as RoundCompleteEvent,
        ],
        'asyncShared'
      );
      stubResolveServices(conversationClient);

      const events$ = await runHandle({
        agentParams: {
          agentId: 'test-agent',
          conversationId: 'conversation-1',
          roundId: 'round-1',
          conversationOperation: 'UPDATE',
          receivedAt: '2024-01-01T00:00:00.000Z',
          nextInput: { message: 'Hello' },
        },
        conversationClient,
      });

      const emitted = (await lastValueFrom(events$.pipe(toArray()))) as ChatEvent[];
      const startedIndex = emitted.findIndex(
        (event) => event.type === TimelineEventType.executionStarted
      );
      const terminatedIndex = emitted.findIndex(
        (event) => event.type === TimelineEventType.executionTerminated
      );

      expect(startedIndex).toBeGreaterThanOrEqual(0);
      expect(terminatedIndex).toBeGreaterThan(startedIndex);
      expect(emitted[startedIndex]).toMatchObject({
        id: 'round-1::execution_started',
        created_at: '2024-01-01T00:00:00.000Z',
        execution_id: 'round-1::execution',
        trigger_event_id: 'round-1::user_message',
      });
    });

    it('resolves a placeholder when the run does not store its conversation', async () => {
      const conversationClient = createConversationClientMock();
      mockAgentStream(
        [makeRoundStartedEvent('round-1'), makeRoundCompleteEvent('round-1')],
        'asyncShared'
      );
      stubResolveServices(conversationClient);

      const events$ = await runHandle({
        agentParams: {
          agentId: 'test-agent',
          nextInput: { message: 'Hello' },
          storeConversation: false,
          conversationOperation: 'CREATE',
        },
        conversationClient,
      });

      await lastValueFrom(events$.pipe(toArray()));

      // Nothing was written for this run, so there is no stored document to read back.
      expect(conversationClient.get).not.toHaveBeenCalled();
      expect(conversationClient.create).not.toHaveBeenCalled();
      expect(executeAgentMock).toHaveBeenCalledWith(
        expect.objectContaining({ conversation: expect.objectContaining({ operation: 'CREATE' }) })
      );
    });

    it('skips the SSE projection when storeConversation is false (async path only)', async () => {
      const conversationClient = createConversationClientMock();
      mockAgentStream(
        [makeRoundStartedEvent('round-1'), makeRoundCompleteEvent('round-1')],
        'asyncShared'
      );
      stubResolveServices(conversationClient);

      const events$ = await runHandle({
        agentParams: {
          agentId: 'test-agent',
          nextInput: { message: 'Hello' },
          storeConversation: false,
          conversationOperation: 'CREATE',
        },
        conversationClient,
      });

      const emitted = (await lastValueFrom(events$.pipe(toArray()))) as ChatEvent[];
      expect(emitted.some((event) => event.type === TimelineEventType.executionStarted)).toBe(
        false
      );
    });
  });

  describe('HITL pause and resume telemetry', () => {
    const usage = (input: number, output: number, llmCalls: number) => ({
      connector_id: 'c1',
      llm_calls: llmCalls,
      input_tokens: input,
      output_tokens: output,
    });

    /**
     * A pause then a resume, driven as two converse calls with shared telemetry mocks. The resume's
     * `round_complete` carries the folded round (10 tokens); only `resume_execution` carries this
     * execution's own 4. Reporting the folded number is the double count this guards against.
     */
    it('bills the turn once while reporting each execution to analytics', async () => {
      const telemetry = createTelemetryMocks();
      const pausedRound = createRound({
        id: 'r1',
        status: ConversationRoundStatus.awaitingPrompt,
        response: { message: '' },
        model_usage: usage(6, 1, 1),
      });

      // --- the pause
      const beforePause = createEmptyConversation({ id: 'conversation-1', agent_id: 'test-agent' });
      const pauseClient = createConversationClientMock();
      pauseClient.get.mockResolvedValue(beforePause);
      pauseClient.appendEvents.mockResolvedValue(beforePause);
      pauseClient.replaceRoundEvents.mockResolvedValue(beforePause);
      mockAgentStream([
        makeRoundStartedEvent('r1'),
        {
          type: ChatEventType.roundComplete,
          data: { round: pausedRound },
        } as RoundCompleteEvent,
      ]);
      stubResolveServices(pauseClient);

      await lastValueFrom(
        (
          await runHandle({
            agentParams: {
              agentId: 'test-agent',
              conversationId: 'conversation-1',
              nextInput: { message: 'do it' },
            },
            conversationClient: pauseClient,
            telemetry,
          })
        ).pipe(toArray())
      );

      // --- the resume, against the stored pause
      const afterPause = createEmptyConversation({
        id: 'conversation-1',
        agent_id: 'test-agent',
        schema_version: CONVERSATION_SCHEMA_VERSION,
        events: pausedAndResumedRoundTimeline().slice(0, 4),
        rounds: [pausedRound],
      });
      const resumeClient = createConversationClientMock();
      resumeClient.get.mockResolvedValue(afterPause);
      resumeClient.appendEvents.mockResolvedValue(afterPause);
      mockAgentStream([
        {
          type: ChatEventType.roundComplete,
          data: {
            round: createRound({
              id: 'r1',
              status: ConversationRoundStatus.completed,
              model_usage: usage(10, 3, 2),
            }),
            resumed: true,
            resume_execution: {
              follow_up_round: createRound({
                id: 'throwaway',
                status: ConversationRoundStatus.completed,
                model_usage: usage(4, 2, 1),
              }),
            },
          },
        } as RoundCompleteEvent,
      ]);
      stubResolveServices(resumeClient);

      await lastValueFrom(
        (
          await runHandle({
            agentParams: {
              agentId: 'test-agent',
              conversationId: 'conversation-1',
              nextInput: { prompts: { p1: { type: 'confirmation', allow: true } } },
            },
            conversationClient: resumeClient,
            telemetry,
            executionId: 'execution-2',
          })
        ).pipe(toArray())
      );

      // billing is per turn: one record, when the turn answers, carrying the turn's totals.
      // The pause must not bill, or a turn paused once is charged twice.
      expect(telemetry.meteringService.reportExecution).toHaveBeenCalledTimes(1);
      expect(telemetry.meteringService.reportExecution).toHaveBeenCalledWith(
        expect.objectContaining({
          roundId: 'r1',
          executionCount: 2,
          usage: expect.objectContaining({ input_tokens: 10 }),
        })
      );

      // the round bucket counts rounds started, so once
      expect(telemetry.trackingService.trackConversationRound).toHaveBeenCalledTimes(1);

      // the round event fires once, on the terminal execution, with the folded totals
      expect(telemetry.analyticsService.reportRoundComplete).toHaveBeenCalledTimes(1);
      expect(telemetry.analyticsService.reportRoundComplete).toHaveBeenCalledWith(
        expect.objectContaining({
          round: expect.objectContaining({
            id: 'r1',
            status: ConversationRoundStatus.completed,
            model_usage: expect.objectContaining({ input_tokens: 10 }),
          }),
        })
      );

      // the execution event fires per execution, in order
      expect(telemetry.analyticsService.reportExecutionComplete).toHaveBeenCalledTimes(2);
      expect(
        telemetry.analyticsService.reportExecutionComplete.mock.calls.map(([call]) => [
          call.telemetry.executionIndex,
          call.telemetry.isRoundTerminal,
          call.telemetry.roundId,
        ])
      ).toEqual([
        [0, false, 'r1'],
        [1, true, 'r1'],
      ]);
    });

    it('keeps resume_execution off the client stream while telemetry still sees it', async () => {
      const telemetry = createTelemetryMocks();
      const conversation = createEmptyConversation({
        id: 'conversation-1',
        agent_id: 'test-agent',
        schema_version: CONVERSATION_SCHEMA_VERSION,
        events: pausedAndResumedRoundTimeline().slice(0, 4),
        rounds: [createRound({ id: 'r1', status: ConversationRoundStatus.awaitingPrompt })],
      });
      const conversationClient = createConversationClientMock();
      conversationClient.get.mockResolvedValue(conversation);
      conversationClient.appendEvents.mockResolvedValue(conversation);
      mockAgentStream([
        {
          type: ChatEventType.roundComplete,
          data: {
            round: createRound({
              id: 'r1',
              status: ConversationRoundStatus.completed,
              model_usage: usage(10, 3, 2),
            }),
            resumed: true,
            resume_execution: {
              follow_up_round: createRound({
                id: 'throwaway',
                status: ConversationRoundStatus.completed,
                model_usage: usage(4, 2, 1),
              }),
            },
          },
        } as RoundCompleteEvent,
      ]);
      stubResolveServices(conversationClient);

      const events = await lastValueFrom(
        (
          await runHandle({
            agentParams: {
              agentId: 'test-agent',
              conversationId: 'conversation-1',
              nextInput: { prompts: { p1: { type: 'confirmation', allow: true } } },
            },
            conversationClient,
            telemetry,
          })
        ).pipe(toArray())
      );

      // telemetry saw the unmerged execution: 4 is only reachable via resume_execution,
      // since the folded round on this event reads 10
      expect(
        telemetry.analyticsService.reportExecutionComplete.mock.calls[0][0].telemetry.executionRound
          .model_usage.input_tokens
      ).toBe(4);
      // the client did not
      const emitted = events.find((event) => event.type === ChatEventType.roundComplete);
      expect(emitted).toBeDefined();
      expect((emitted as RoundCompleteEvent).data.resume_execution).toBeUndefined();
    });
  });

  describe('two-phase failure handling', () => {
    it('keeps the receipt-time user_message on UPDATE when the run fails after round start and records the failed execution', async () => {
      const conversation = createEmptyConversation({
        id: 'conversation-1',
        agent_id: 'test-agent',
      });
      const conversationClient = createConversationClientMock();
      conversationClient.get.mockResolvedValue(conversation);
      conversationClient.appendEvents.mockResolvedValue(conversation);
      conversationClient.replaceRoundEvents.mockResolvedValue(conversation);

      mockAgentStream([makeRoundStartedEvent()], 'asyncShared', new Error('agent exploded'));
      stubResolveServices(conversationClient);

      const events$ = await runHandle({
        agentParams: {
          agentId: 'test-agent',
          conversationId: 'conversation-1',
          roundId: 'round-1',
          conversationOperation: 'UPDATE',
          receivedAt: '2024-01-01T00:00:00.000Z',
          nextInput: { message: 'Hello' },
        },
        conversationClient,
      });

      await expect(lastValueFrom(events$.pipe(toArray()))).rejects.toThrow();
      await flushMicrotasks();

      // The message was written before the run started, so the failure only rewrites the round.
      expect(conversationClient.appendEvents).not.toHaveBeenCalled();
      expect(conversationClient.replaceRoundEvents).toHaveBeenCalledTimes(1);
      expect(conversationClient.replaceRoundEvents.mock.calls[0][0].roundId).toBe('round-1');
      expect(conversationClient.delete).not.toHaveBeenCalled();
    });

    it('keeps the conversation on CREATE when the first round fails before completing', async () => {
      const conversationClient = createConversationClientMock();
      conversationClient.get.mockResolvedValue(createEmptyConversation({ id: 'new-conversation' }));
      conversationClient.appendEvents.mockResolvedValue(
        createEmptyConversation({ id: 'new-conversation' })
      );

      mockAgentStream([makeRoundStartedEvent()], 'asyncShared', new Error('agent exploded'));
      stubResolveServices(conversationClient);

      const events$ = await runHandle({
        agentParams: {
          agentId: 'test-agent',
          conversationId: 'new-conversation',
          conversationOperation: 'CREATE',
          receivedAt: '2024-01-01T00:00:00.000Z',
          nextInput: { message: 'Hello' },
        },
        conversationClient,
      });

      await expect(lastValueFrom(events$.pipe(toArray()))).rejects.toThrow();
      await flushMicrotasks();

      // The conversation and its receipt-time user_message survive the failed round; the failure
      // is recorded on it.
      expect(conversationClient.delete).not.toHaveBeenCalled();
      expect(conversationClient.replaceRoundEvents).toHaveBeenCalledTimes(1);
    });
  });
});

describe('handleAgentExecution — interrupted executions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    generateTitleMock.mockReturnValue(of('Generated title'));
  });

  const makeRoundInterruptedEvent = (roundId: string = 'round-1'): RoundInterruptedEvent => ({
    type: ChatEventType.roundInterrupted,
    data: {
      round_id: roundId,
      started_at: '2024-01-01T00:00:00.000Z',
      input: { message: 'Hello' },
      steps: [],
      summary: { time_to_last_token: 1 },
      attachments: [],
    },
  });

  /** A client whose events writes echo the written events (a landed write). */
  const echoingClient = () => {
    const conversation = createEmptyConversation({ id: 'conversation-1', agent_id: 'test-agent' });
    const conversationClient = createConversationClientMock();
    conversationClient.get.mockResolvedValue(conversation);
    conversationClient.appendEvents.mockImplementation(async (request) => ({
      ...conversation,
      schema_version: 1,
      events: request.events,
    }));
    conversationClient.replaceRoundEvents.mockImplementation(async (request) => ({
      ...conversation,
      schema_version: 1,
      events: request.events,
    }));
    return conversationClient;
  };

  const collect = async (events$: Observable<ChatEvent>) => {
    const seen: ChatEvent[] = [];
    let thrown: unknown;
    try {
      await lastValueFrom(
        events$.pipe(
          tap((event) => seen.push(event)),
          toArray()
        )
      );
    } catch (err) {
      thrown = err;
    }
    await flushMicrotasks();
    return { seen, thrown };
  };

  it('failure mid-round: persists execution_failed, emits it on the stream, then errors with the same error', async () => {
    const conversationClient = echoingClient();
    mockAgentStream(
      [makeRoundStartedEvent(), makeRoundInterruptedEvent()],
      'asyncShared',
      new Error('llm exploded')
    );
    stubResolveServices(conversationClient);

    const events$ = await runHandle({
      agentParams: {
        agentId: 'test-agent',
        conversationId: 'conversation-1',
        roundId: 'round-1',
        conversationOperation: 'UPDATE',
        receivedAt: '2024-01-01T00:00:00.000Z',
        nextInput: { message: 'Hello' },
      },
      conversationClient,
    });
    const { seen, thrown } = await collect(events$);

    expect(thrown).toMatchObject({
      code: AgentBuilderErrorCode.internalError,
      message: 'Error executing agent: llm exploded',
    });
    expect(seen.map((event) => event.type)).toEqual([
      TimelineEventType.executionStarted,
      TimelineEventType.executionFailed,
    ]);
    expect(conversationClient.replaceRoundEvents).toHaveBeenCalledTimes(1);
    const [write] = conversationClient.replaceRoundEvents.mock.calls[0];
    expect(write.skipIfTerminalExistsFor).toBe('round-1::execution');
    const stored = write.events.at(-1)!;
    expect(stored.type).toBe(TimelineEventType.executionFailed);
    // the stored error is the one the client receives
    expect((stored.data as { error: { message: string } }).error.message).toBe(
      'Error executing agent: llm exploded'
    );
    expect(seen.map((event) => event.type)).not.toContain(ChatEventType.roundInterrupted);
  });

  it('abort mid-round: emits execution_aborted and errors with RequestAbortedError', async () => {
    const conversationClient = echoingClient();
    const abortController = new AbortController();
    // the agent stream emits round_started, then aborts and winds down with round_interrupted
    const source$ = new Subject<ChatAgentEvent>();
    executeAgentMock.mockReturnValue(source$.pipe(shareReplay()));
    stubResolveServices(conversationClient);

    const events$ = await handleAgentExecution({
      execution: {
        executionId: 'execution-1',
        executionMode: AgentExecutionMode.conversation,
        owner: { id: 'owner-1', username: 'owner' },
        agentParams: {
          agentId: 'test-agent',
          conversationId: 'conversation-1',
          roundId: 'round-1',
          conversationOperation: 'UPDATE',
          receivedAt: '2024-01-01T00:00:00.000Z',
          nextInput: { message: 'Hello' },
        },
      } as never,
      deps: createDeps({ conversationClient }),
      request: { headers: {} } as never,
      abortSignal: abortController.signal,
    });
    const collected = collect(events$);
    await flushMicrotasks();
    source$.next(makeRoundStartedEvent());
    abortController.abort();
    source$.next(makeRoundInterruptedEvent());
    source$.error(new Error('AbortError'));
    const { seen, thrown } = await collected;

    expect(isRequestAbortedError(thrown)).toBe(true);
    expect(seen.map((event) => event.type)).toEqual([
      TimelineEventType.executionStarted,
      TimelineEventType.executionAborted,
    ]);
    const [write] = conversationClient.replaceRoundEvents.mock.calls[0];
    expect(write.events.at(-1)!.type).toBe(TimelineEventType.executionAborted);
  });

  it('late abort after round_complete: only the success write happens', async () => {
    const conversationClient = echoingClient();
    const abortController = new AbortController();
    const source$ = new Subject<ChatAgentEvent>();
    executeAgentMock.mockReturnValue(source$.pipe(shareReplay()));
    stubResolveServices(conversationClient);

    const events$ = await handleAgentExecution({
      execution: {
        executionId: 'execution-1',
        executionMode: AgentExecutionMode.conversation,
        owner: { id: 'owner-1', username: 'owner' },
        agentParams: {
          agentId: 'test-agent',
          conversationId: 'conversation-1',
          roundId: 'round-1',
          conversationOperation: 'UPDATE',
          receivedAt: '2024-01-01T00:00:00.000Z',
          nextInput: { message: 'Hello' },
        },
      } as never,
      deps: createDeps({ conversationClient }),
      request: { headers: {} } as never,
      abortSignal: abortController.signal,
    });
    const collected = collect(events$);
    await flushMicrotasks();
    source$.next(makeRoundStartedEvent());
    source$.next({
      type: ChatEventType.roundComplete,
      data: { round: createRound({ id: 'round-1', status: ConversationRoundStatus.completed }) },
    } as RoundCompleteEvent);
    abortController.abort();
    source$.complete();
    const { seen, thrown } = await collected;

    expect(isRequestAbortedError(thrown)).toBe(true);
    // one write: the success path's replaceRoundEvents; no interruption write on top of it
    expect(conversationClient.replaceRoundEvents).toHaveBeenCalledTimes(1);
    expect(conversationClient.replaceRoundEvents.mock.calls[0][0]).not.toHaveProperty(
      'skipIfTerminalExistsFor'
    );
    // the terminal write releases this execution as the active execution
    expect(conversationClient.replaceRoundEvents.mock.calls[0][0].activeExecution).toEqual({
      action: 'release',
      executionId: 'execution-1',
    });
    expect(seen.map((event) => event.type)).toContain(TimelineEventType.executionTerminated);
    expect(seen.map((event) => event.type)).not.toContain(TimelineEventType.executionAborted);
  });

  it('success write fails: execution_failed is written from the round_complete payload', async () => {
    const conversationClient = echoingClient();
    const conversation = createEmptyConversation({ id: 'conversation-1', agent_id: 'test-agent' });
    conversationClient.replaceRoundEvents
      .mockRejectedValueOnce(new Error('store down'))
      .mockImplementationOnce(async (request) => ({
        ...conversation,
        schema_version: 1,
        events: request.events,
      }));
    mockAgentStream(
      [
        makeRoundStartedEvent(),
        {
          type: ChatEventType.roundComplete,
          data: {
            round: {
              ...createRound({ id: 'round-1', status: ConversationRoundStatus.completed }),
              steps: [{ type: 'reasoning', reasoning: 'r' } as never],
            },
          },
        } as RoundCompleteEvent,
      ],
      'asyncShared'
    );
    stubResolveServices(conversationClient);

    const events$ = await runHandle({
      agentParams: {
        agentId: 'test-agent',
        conversationId: 'conversation-1',
        roundId: 'round-1',
        conversationOperation: 'UPDATE',
        receivedAt: '2024-01-01T00:00:00.000Z',
        nextInput: { message: 'Hello' },
      },
      conversationClient,
    });
    const { seen, thrown } = await collect(events$);

    expect(thrown).toMatchObject({ message: 'Error executing agent: store down' });
    expect(conversationClient.replaceRoundEvents).toHaveBeenCalledTimes(2);
    const [interruptionWrite] = conversationClient.replaceRoundEvents.mock.calls[1];
    expect(interruptionWrite.skipIfTerminalExistsFor).toBe('round-1::execution');
    expect(interruptionWrite.events.map((event) => event.id)).toEqual([
      'round-1::user_message',
      'round-1::execution_started',
      'round-1::step::0',
      'round-1::execution_failed',
    ]);
    expect(seen.map((event) => event.type)).toContain(TimelineEventType.executionFailed);
  });

  it('a service/connector resolution failure is caught by the same guard as a later setup failure', async () => {
    // resolveServices runs first in the runner, before the agent registry lookup covered above:
    // it must be inside the same guard, or a rejection here leaves the receipt-time message with
    // no failure terminal next to it.
    const conversationClient = echoingClient();
    mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()], 'asyncShared');
    resolveServicesMock.mockRejectedValue(new Error('no connector available'));
    const deps = createDeps({ conversationClient });

    const events$ = await handleAgentExecution({
      execution: {
        executionId: 'execution-1',
        executionMode: AgentExecutionMode.conversation,
        owner: { id: 'owner-1', username: 'owner' },
        agentParams: {
          agentId: 'test-agent',
          conversationId: 'conversation-1',
          roundId: 'round-1',
          conversationOperation: 'UPDATE',
          receivedAt: '2024-01-01T00:00:00.000Z',
          nextInput: { message: 'Hello' },
        },
      } as never,
      deps: deps as never,
      request: { headers: {} } as never,
      abortSignal: new AbortController().signal,
    });
    const { seen, thrown } = await collect(events$);

    expect(seen.map((event) => event.type)).toEqual([TimelineEventType.executionFailed]);
    expect(thrown).toMatchObject({
      code: AgentBuilderErrorCode.internalError,
      message: 'Error executing agent: no connector available',
    });

    expect(conversationClient.replaceRoundEvents).toHaveBeenCalledTimes(1);
    const [write] = conversationClient.replaceRoundEvents.mock.calls[0];
    expect(write.events.map((event) => event.id)).toEqual([
      'round-1::user_message',
      'round-1::execution_started',
      'round-1::execution_failed',
    ]);
  });

  it('setup failure after the receipt write: minimal execution_failed persisted, streamed, then the normalised error', async () => {
    const conversationClient = echoingClient();
    mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()], 'asyncShared');
    stubResolveServices(conversationClient);
    const deps = createDeps({ conversationClient }) as { agentService: { getRegistry: jest.Mock } };
    deps.agentService.getRegistry.mockRejectedValue(new Error('registry down'));

    const events$ = await handleAgentExecution({
      execution: {
        executionId: 'execution-1',
        executionMode: AgentExecutionMode.conversation,
        owner: { id: 'owner-1', username: 'owner' },
        agentParams: {
          agentId: 'test-agent',
          conversationId: 'conversation-1',
          // The execution service opens the round and writes its message before dispatching.
          roundId: 'round-1',
          conversationOperation: 'UPDATE',
          receivedAt: '2024-01-01T00:00:00.000Z',
          nextInput: { message: 'Hello' },
        },
      } as never,
      deps: deps as never,
      request: { headers: {} } as never,
      abortSignal: new AbortController().signal,
    });
    const { seen, thrown } = await collect(events$);

    // the persisted terminal reaches the stream before the error, like a mid-run failure
    expect(seen.map((event) => event.type)).toEqual([TimelineEventType.executionFailed]);
    expect(thrown).toMatchObject({
      code: AgentBuilderErrorCode.internalError,
      message: 'Error executing agent: registry down',
    });

    // only the minimal interruption projection: the message was written before the run
    expect(conversationClient.appendEvents).not.toHaveBeenCalled();
    expect(conversationClient.replaceRoundEvents).toHaveBeenCalledTimes(1);
    const [write] = conversationClient.replaceRoundEvents.mock.calls[0];
    expect(write.events.map((event) => event.id)).toEqual([
      'round-1::user_message',
      'round-1::execution_started',
      'round-1::execution_failed',
    ]);
    // the rebuilt message keeps the receipt time, not the time this run picked the record up
    expect(write.events[0].created_at).toBe('2024-01-01T00:00:00.000Z');
  });

  it('setup-time abort carries the recorded abort reason into execution_aborted', async () => {
    const conversationClient = echoingClient();
    mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()], 'asyncShared');
    stubResolveServices(conversationClient);
    const deps = createDeps({ conversationClient }) as { agentService: { getRegistry: jest.Mock } };
    const abortController = new AbortController();
    deps.agentService.getRegistry.mockImplementation(async () => {
      abortController.abort({
        source: 'api',
        actor: { type: EventActorType.user, id: 'u1', username: 'alice' },
      });
      throw new Error('AbortError');
    });

    const events$ = await handleAgentExecution({
      execution: {
        executionId: 'execution-1',
        executionMode: AgentExecutionMode.conversation,
        owner: { id: 'owner-1', username: 'owner' },
        agentParams: {
          agentId: 'test-agent',
          conversationId: 'conversation-1',
          roundId: 'round-1',
          conversationOperation: 'UPDATE',
          receivedAt: '2024-01-01T00:00:00.000Z',
          nextInput: { message: 'Hello' },
        },
      } as never,
      deps: deps as never,
      request: { headers: {} } as never,
      abortSignal: abortController.signal,
    });
    const { seen, thrown } = await collect(events$);

    expect(isRequestAbortedError(thrown)).toBe(true);
    expect(seen.map((event) => event.type)).toEqual([TimelineEventType.executionAborted]);
    const [write] = conversationClient.replaceRoundEvents.mock.calls[0];
    expect(write.events.at(-1)!.data).toMatchObject({
      aborted_by: {
        source: 'api',
        actor: { type: EventActorType.user, id: 'u1', username: 'alice' },
      },
    });
  });

  it('setup failure on a HITL resume: prompt_response + minimal exec_k projection appended', async () => {
    const conversationClient = echoingClient();
    const paused = {
      ...createEmptyConversation({ id: 'conversation-1', agent_id: 'test-agent' }),
      rounds: [createRound({ id: 'round-1', status: ConversationRoundStatus.awaitingPrompt })],
      events: [
        {
          id: 'round-1::execution_terminated',
          type: TimelineEventType.executionTerminated,
          created_at: '2024-01-01T00:00:00.000Z',
          actor: { type: 'agent', id: 'test-agent' },
          execution_id: 'round-1::execution',
          trigger_event_id: 'round-1::user_message',
          data: {
            model_usage: { connector_id: 'c', llm_calls: 1, input_tokens: 1, output_tokens: 1 },
            time_to_first_token: 1,
            time_to_last_token: 1,
            outcome: { type: 'prompt_requested', prompts: [] },
          },
        },
      ] as never,
    };
    conversationClient.get.mockResolvedValue(paused);
    stubResolveServices(conversationClient);
    const deps = createDeps({ conversationClient }) as { agentService: { getRegistry: jest.Mock } };
    deps.agentService.getRegistry.mockRejectedValue(new Error('registry down'));

    const events$ = await handleAgentExecution({
      execution: {
        executionId: 'execution-1',
        executionMode: AgentExecutionMode.conversation,
        owner: { id: 'owner-1', username: 'owner' },
        agentParams: {
          agentId: 'test-agent',
          conversationId: 'conversation-1',
          roundId: 'round-1',
          conversationOperation: 'UPDATE',
          receivedAt: '2024-01-01T00:00:00.000Z',
          nextInput: { prompts: {} },
        },
      } as never,
      deps: deps as never,
      request: { headers: {} } as never,
      abortSignal: new AbortController().signal,
    });
    const { seen, thrown } = await collect(events$);
    expect(thrown).toBeDefined();
    expect(seen.map((event) => event.type)).toEqual([TimelineEventType.executionFailed]);

    // no receipt write on a resume; one append with the prompt_response and the exec_1 projection
    expect(conversationClient.appendEvents).toHaveBeenCalledTimes(1);
    const [write] = conversationClient.appendEvents.mock.calls[0];
    expect(write.events.map((event) => event.id)).toEqual([
      'round-1::prompt_response::1',
      'round-1::execution::1::execution_started',
      'round-1::execution::1::execution_failed',
    ]);
    // the interrupted resume consumed the prompt: the round no longer awaits it
    expect(write.status).toBe(ConversationRoundStatus.completed);
  });

  it('failure on a HITL resume: the round error keeps the paused round origin the request omits', async () => {
    const conversationClient = echoingClient();
    const paused = {
      ...createEmptyConversation({ id: 'conversation-1', agent_id: 'test-agent' }),
      rounds: [
        createRound({
          id: 'round-1',
          status: ConversationRoundStatus.awaitingPrompt,
          origin: { type: ConversationOriginType.Slack },
        }),
      ],
    };
    conversationClient.get.mockResolvedValue(paused);
    stubResolveServices(conversationClient);
    mockAgentStream([makeRoundInterruptedEvent()], 'asyncShared', new Error('llm exploded'));

    const reportRoundError = jest.fn();
    const deps = createDeps({ conversationClient, analyticsService: { reportRoundError } });

    const events$ = await handleAgentExecution({
      execution: {
        executionId: 'execution-1',
        executionMode: AgentExecutionMode.conversation,
        owner: { id: 'owner-1', username: 'owner' },
        agentParams: {
          agentId: 'test-agent',
          conversationId: 'conversation-1',
          roundId: 'round-1',
          conversationOperation: 'UPDATE',
          receivedAt: '2024-01-01T00:00:00.000Z',
          nextInput: { prompts: {} },
        },
      } as never,
      deps: deps as never,
      request: { headers: {} } as never,
      abortSignal: new AbortController().signal,
    });
    const { thrown } = await collect(events$);

    expect(thrown).toMatchObject({ code: AgentBuilderErrorCode.internalError });
    expect(reportRoundError).toHaveBeenCalledWith(
      expect.objectContaining({ roundOrigin: ConversationOriginType.Slack })
    );
  });

  it('failure on a fresh round: a completed round origin is not carried over to the new round', async () => {
    const conversationClient = echoingClient();
    const slackConversation = {
      ...createEmptyConversation({ id: 'conversation-1', agent_id: 'test-agent' }),
      rounds: [
        createRound({
          id: 'round-1',
          status: ConversationRoundStatus.completed,
          origin: { type: ConversationOriginType.Slack },
        }),
      ],
    };
    conversationClient.get.mockResolvedValue(slackConversation);
    stubResolveServices(conversationClient);
    mockAgentStream(
      [makeRoundStartedEvent(), makeRoundInterruptedEvent()],
      'asyncShared',
      new Error('llm exploded')
    );

    const reportRoundError = jest.fn();
    const deps = createDeps({ conversationClient, analyticsService: { reportRoundError } });

    const events$ = await handleAgentExecution({
      execution: {
        executionId: 'execution-1',
        executionMode: AgentExecutionMode.conversation,
        owner: { id: 'owner-1', username: 'owner' },
        agentParams: {
          agentId: 'test-agent',
          conversationId: 'conversation-1',
          roundId: 'round-1',
          conversationOperation: 'UPDATE',
          receivedAt: '2024-01-01T00:00:00.000Z',
          nextInput: { message: 'Hello' },
        },
      } as never,
      deps: deps as never,
      request: { headers: {} } as never,
      abortSignal: new AbortController().signal,
    });
    await collect(events$);

    expect(reportRoundError).toHaveBeenCalledWith(
      expect.objectContaining({ roundOrigin: undefined })
    );
  });

  it.each([
    {
      ending: 'completes',
      events: [makeRoundStartedEvent(), makeRoundCompleteEvent()],
      outcome: 'responded',
    },
    {
      ending: 'fails',
      events: [makeRoundStartedEvent(), makeRoundInterruptedEvent()],
      error: new Error('llm exploded'),
      outcome: 'failed',
    },
  ])(
    'reports a snapshot of the stored conversation once when the run $ending',
    async ({ events, error, outcome }) => {
      const conversationClient = echoingClient();
      stubResolveServices(conversationClient);
      mockAgentStream(events, 'asyncShared', error);
      const telemetry = createTelemetryMocks();

      const events$ = await handleAgentExecution({
        execution: {
          executionId: 'execution-1',
          executionMode: AgentExecutionMode.conversation,
          owner: { id: 'owner-1', username: 'owner' },
          agentParams: {
            agentId: 'test-agent',
            conversationId: 'conversation-1',
            roundId: 'round-1',
            conversationOperation: 'UPDATE',
            receivedAt: '2024-01-01T00:00:00.000Z',
            nextInput: { message: 'Hello' },
          },
        } as never,
        deps: createDeps({ conversationClient, telemetry }),
        request: { headers: {} } as never,
        abortSignal: new AbortController().signal,
      });
      await collect(events$);

      const { reportConversationSnapshot } = telemetry.analyticsService;
      expect(reportConversationSnapshot).toHaveBeenCalledTimes(1);
      expect(reportConversationSnapshot).toHaveBeenCalledWith(
        expect.objectContaining({
          agentId: 'test-agent',
          conversationId: 'conversation-1',
          executionId: 'execution-1',
          outcome,
        })
      );
    }
  );

  it('reports one snapshot when a cancelled run still has a save in progress', async () => {
    const conversationClient = echoingClient();
    const save = conversationClient.replaceRoundEvents.getMockImplementation()!;
    let finishFirstSave = () => {};
    conversationClient.replaceRoundEvents.mockImplementationOnce(
      (...args) =>
        new Promise((resolve) => {
          finishFirstSave = () => resolve(save(...args));
        })
    );
    stubResolveServices(conversationClient);
    mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()], 'asyncShared');
    const telemetry = createTelemetryMocks();
    const abortController = new AbortController();

    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
    try {
      const events$ = await handleAgentExecution({
        execution: {
          executionId: 'execution-1',
          executionMode: AgentExecutionMode.conversation,
          owner: { id: 'owner-1', username: 'owner' },
          agentParams: {
            agentId: 'test-agent',
            conversationId: 'conversation-1',
            roundId: 'round-1',
            conversationOperation: 'UPDATE',
            receivedAt: '2024-01-01T00:00:00.000Z',
            nextInput: { message: 'Hello' },
          },
        } as never,
        deps: createDeps({ conversationClient, telemetry }),
        request: { headers: {} } as never,
        abortSignal: abortController.signal,
      });
      const collected = collect(events$);
      await jest.advanceTimersByTimeAsync(10);
      abortController.abort();
      await jest.advanceTimersByTimeAsync(CANCELLATION_DEADLINE_MS);
      await collected;
      finishFirstSave();
      await flushMicrotasks();
    } finally {
      jest.useRealTimers();
    }

    expect(conversationClient.replaceRoundEvents).toHaveBeenCalledTimes(2);
    expect(telemetry.analyticsService.reportConversationSnapshot).toHaveBeenCalledTimes(1);
  });

  it('storeConversation=false: nothing is written and the error surfaces unchanged in kind', async () => {
    const conversationClient = createConversationClientMock();
    mockAgentStream(
      [makeRoundStartedEvent(), makeRoundInterruptedEvent()],
      'asyncShared',
      new Error('llm exploded')
    );
    stubResolveServices(conversationClient);

    const events$ = await runHandle({
      agentParams: {
        agentId: 'test-agent',
        nextInput: { message: 'Hello' },
        storeConversation: false,
        conversationOperation: 'CREATE',
      },
      conversationClient,
    });
    const { seen, thrown } = await collect(events$);

    expect(thrown).toMatchObject({ code: AgentBuilderErrorCode.internalError });
    expect(seen).toEqual([]);
    expect(conversationClient.appendEvents).not.toHaveBeenCalled();
    expect(conversationClient.replaceRoundEvents).not.toHaveBeenCalled();
  });
});

describe('handleAgentExecution — round attribution', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    generateTitleMock.mockReturnValue(of('Generated title'));
  });

  const makeFailedRoundInterruptedEvent = (): RoundInterruptedEvent => ({
    type: ChatEventType.roundInterrupted,
    data: {
      round_id: 'round-1',
      started_at: '2024-01-01T00:00:00.000Z',
      input: { message: 'Hello' },
      steps: [],
      summary: { time_to_last_token: 1 },
      attachments: [],
    },
  });

  const createClient = () => {
    const conversation = createEmptyConversation({ agent_id: 'test-agent', id: 'conversation-1' });
    const conversationClient = createConversationClientMock();
    conversationClient.get.mockResolvedValue(conversation);
    conversationClient.appendEvents.mockImplementation(async (request) => ({
      ...conversation,
      events: request.events,
      schema_version: 1,
    }));
    conversationClient.replaceRoundEvents.mockImplementation(async (request) => ({
      ...conversation,
      events: request.events,
      schema_version: 1,
    }));
    return conversationClient;
  };

  const run = async ({
    agentParams = {},
    parentExecutionId,
    rootExecutionId,
    reportRoundComplete = jest.fn(),
    reportRoundError = jest.fn(),
  }: {
    agentParams?: Record<string, unknown>;
    parentExecutionId?: string;
    rootExecutionId?: string;
    reportRoundComplete?: jest.Mock;
    reportRoundError?: jest.Mock;
  }) => {
    const conversationClient = createClient();
    stubResolveServices(conversationClient);

    const events$ = await handleAgentExecution({
      abortSignal: new AbortController().signal,
      deps: createDeps({
        analyticsService: { reportRoundComplete, reportRoundError },
        conversationClient,
      }),
      execution: {
        agentParams: {
          agentId: 'test-agent',
          conversationId: 'conversation-1',
          conversationOperation: 'UPDATE',
          nextInput: { message: 'Hello' },
          receivedAt: '2024-01-01T00:00:00.000Z',
          roundId: 'round-1',
          ...agentParams,
        },
        executionId: 'execution-1',
        executionMode: AgentExecutionMode.conversation,
        owner: { id: 'owner-1', username: 'owner' },
        ...(parentExecutionId ? { parentExecutionId } : {}),
        ...(rootExecutionId ? { rootExecutionId } : {}),
      } as never,
      request: { headers: {} } as never,
    });

    // failure scenarios surface the error on the stream; the assertions are on telemetry
    await lastValueFrom(events$.pipe(toArray())).catch(() => undefined);
    await flushMicrotasks();
  };

  const workflowParams = { workflowExecutionId: 'workflow-run-1' };

  it('reports the workflow execution id on round complete', async () => {
    const reportRoundComplete = jest.fn();
    mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);

    await run({ agentParams: workflowParams, reportRoundComplete });

    expect(reportRoundComplete).toHaveBeenCalledWith(
      expect.objectContaining({ workflowExecutionId: 'workflow-run-1' })
    );
  });

  it('reports no workflow execution id for a round no workflow step started', async () => {
    const reportRoundComplete = jest.fn();
    mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);

    await run({ reportRoundComplete });

    expect(reportRoundComplete).toHaveBeenCalledWith(
      expect.objectContaining({ workflowExecutionId: undefined })
    );
  });

  it('does not report the plugin-id the step sends to inference', async () => {
    const reportRoundComplete = jest.fn();
    mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);

    await run({
      agentParams: {
        ...workflowParams,
        telemetryMetadata: { pluginId: 'my_feature', interactionId: 'workflow-run-1' },
      },
      reportRoundComplete,
    });

    expect(JSON.stringify(reportRoundComplete.mock.calls)).not.toContain('my_feature');
  });

  it('reports the workflow execution id on round error', async () => {
    const reportRoundError = jest.fn();
    mockAgentStream(
      [makeRoundStartedEvent(), makeFailedRoundInterruptedEvent()],
      'asyncShared',
      new Error('llm exploded')
    );

    await run({ agentParams: workflowParams, reportRoundError });

    expect(reportRoundError).toHaveBeenCalledWith(
      expect.objectContaining({ workflowExecutionId: 'workflow-run-1' })
    );
  });

  it('sends the workflow execution id to EIS as the interaction id of every LLM call', async () => {
    mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);

    await run({
      agentParams: { ...workflowParams, telemetryMetadata: { pluginId: 'my_feature' } },
    });

    const expected = expect.objectContaining({
      interactionId: 'workflow-run-1',
      pluginId: 'my_feature',
    });
    expect(resolveServicesMock).toHaveBeenCalledWith(
      expect.objectContaining({ telemetryMetadata: expected })
    );
    expect(executeAgentMock).toHaveBeenCalledWith(
      expect.objectContaining({ telemetryMetadata: expected })
    );
  });

  it('sends the workflow execution id to EIS when the step set no plugin-id', async () => {
    mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);

    await run({ agentParams: workflowParams });

    expect(executeAgentMock).toHaveBeenCalledWith(
      expect.objectContaining({
        telemetryMetadata: expect.objectContaining({ interactionId: 'workflow-run-1' }),
      })
    );
  });

  it("reports a persistent sub-agent's round with the workflow run, but sends no interaction id to EIS", async () => {
    const reportRoundComplete = jest.fn();
    mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);

    await run({
      agentParams: workflowParams,
      parentExecutionId: 'parent-execution-1',
      reportRoundComplete,
    });

    expect(reportRoundComplete).toHaveBeenCalledWith(
      expect.objectContaining({ workflowExecutionId: 'workflow-run-1' })
    );
    const [{ telemetryMetadata }] = executeAgentMock.mock.calls[0];
    expect(telemetryMetadata?.interactionId).toBeUndefined();
    expect(executeAgentMock).toHaveBeenCalledWith(
      expect.objectContaining({ workflowExecutionId: 'workflow-run-1' })
    );
  });

  it('sends no interaction id for a round no workflow step started', async () => {
    mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);

    await run({});

    const [{ telemetryMetadata }] = executeAgentMock.mock.calls[0];
    expect(telemetryMetadata?.interactionId).toBeUndefined();
  });

  it('runs the round with the root execution stamped on the execution document', async () => {
    mockAgentStream([makeRoundStartedEvent(), makeRoundCompleteEvent()]);

    await run({ rootExecutionId: 'root-1' });

    expect(executeAgentMock).toHaveBeenCalledWith(
      expect.objectContaining({ rootExecutionId: 'root-1' })
    );
  });
});

describe('handleAgentExecution — standalone workflow attribution', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const runStandalone = async ({
    parentExecutionId,
    rootExecutionId,
  }: {
    parentExecutionId?: string;
    rootExecutionId?: string;
  }) => {
    const conversationClient = createConversationClientMock();
    stubResolveServices(conversationClient);
    executeAgentMock.mockReturnValue(
      of({
        type: ChatEventType.messageComplete,
        data: { message_id: 'm-1', message_content: '' },
      } as ChatAgentEvent)
    );

    const events$ = await handleAgentExecution({
      execution: {
        executionId: 'execution-1',
        executionMode: AgentExecutionMode.standalone,
        agentId: 'test-agent',
        agentParams: {
          nextInput: { message: 'summarize' },
          workflowExecutionId: 'workflow-run-1',
        },
        ...(parentExecutionId ? { parentExecutionId } : {}),
        ...(rootExecutionId ? { rootExecutionId } : {}),
      } as never,
      deps: createDeps({ conversationClient }),
      request: { headers: {} } as never,
      abortSignal: new AbortController().signal,
    });
    await lastValueFrom(events$.pipe(toArray()));
  };

  it('sends the workflow execution id to EIS and passes it on to its own sub-agents', async () => {
    await runStandalone({});

    expect(executeAgentMock).toHaveBeenCalledWith(
      expect.objectContaining({
        executionMode: AgentExecutionMode.standalone,
        telemetryMetadata: expect.objectContaining({ interactionId: 'workflow-run-1' }),
        workflowExecutionId: 'workflow-run-1',
      })
    );
  });

  it("does not send a standalone sub-agent's workflow run to EIS, but passes it on", async () => {
    await runStandalone({ parentExecutionId: 'parent-execution-1' });

    const [{ telemetryMetadata }] = executeAgentMock.mock.calls[0];
    expect(telemetryMetadata?.interactionId).toBeUndefined();
    expect(executeAgentMock).toHaveBeenCalledWith(
      expect.objectContaining({ workflowExecutionId: 'workflow-run-1' })
    );
  });

  it('runs with the root execution stamped on the execution document', async () => {
    await runStandalone({ parentExecutionId: 'parent-execution-1', rootExecutionId: 'root-1' });

    expect(executeAgentMock).toHaveBeenCalledWith(
      expect.objectContaining({ rootExecutionId: 'root-1' })
    );
  });
});

describe('collectAndWriteEvents — error flush', () => {
  it('flushes the pending batch before rejecting', async () => {
    const executionClient = {
      createEventBatch: jest.fn().mockResolvedValue(undefined),
      publishBatchCount: jest.fn().mockResolvedValue(undefined),
    };
    const source$ = new Subject<ChatEvent>();
    const failure = new Error('stream failed');

    const promise = collectAndWriteEvents({
      events$: source$,
      execution: { executionId: 'execution-1' } as never,
      executionClient: executionClient as never,
      logger: loggingSystemMock.createLogger(),
    });
    const terminal = {
      id: 'round-1::execution_failed',
      type: TimelineEventType.executionFailed,
    } as unknown as ChatEvent;
    source$.next(terminal);
    source$.error(failure);

    await expect(promise).rejects.toBe(failure);
    expect(executionClient.createEventBatch).toHaveBeenCalledWith('execution-1', {
      sequence: 0,
      timestamp: expect.any(String),
      events: [terminal],
    });
    expect(executionClient.publishBatchCount).toHaveBeenCalledWith('execution-1', 1);
  });
});

describe('setUserAttributes', () => {
  it('sets user.id and user.name when both are present', () => {
    const span = { setAttribute: jest.fn() } as unknown as Span;

    setUserAttributes(span, { id: 'profile-1', username: 'jane' });

    expect(span.setAttribute).toHaveBeenCalledWith(UserAttributes.UserId, 'profile-1');
    expect(span.setAttribute).toHaveBeenCalledWith(UserAttributes.UserName, 'jane');
  });

  it('sets only the fields that are present', () => {
    const span = { setAttribute: jest.fn() } as unknown as Span;

    setUserAttributes(span, { username: 'jane' });

    expect(span.setAttribute).toHaveBeenCalledTimes(1);
    expect(span.setAttribute).toHaveBeenCalledWith(UserAttributes.UserName, 'jane');
  });

  it('sets user.email and user.full_name when they are present', () => {
    const span = { setAttribute: jest.fn() } as unknown as Span;

    setUserAttributes(span, {
      id: 'profile-1',
      username: '1234567890',
      email: 'jane.doe@example.com',
      fullName: 'Jane Doe',
    });

    expect(span.setAttribute).toHaveBeenCalledTimes(4);
    expect(span.setAttribute).toHaveBeenCalledWith(
      UserAttributes.UserEmail,
      'jane.doe@example.com'
    );
    expect(span.setAttribute).toHaveBeenCalledWith(UserAttributes.UserFullName, 'Jane Doe');
  });

  it('is a no-op when span is undefined', () => {
    expect(() => setUserAttributes(undefined, { id: 'profile-1', username: 'jane' })).not.toThrow();
  });
});

describe('collectAndWriteEvents', () => {
  const event: ChatEvent = {
    type: ChatEventType.conversationUpdated,
    data: {
      conversation_id: 'conversation-1',
      title: 'Conversation',
      access_control: { access_mode: ConversationAccessControlMode.Public, entries: [] },
    },
  };

  const createExecutionClient = () => ({
    createEventBatch: jest.fn().mockResolvedValue(undefined),
    publishBatchCount: jest.fn().mockResolvedValue(undefined),
  });

  /** The batch a write is expected to carry: its timestamp is the time it was built. */
  const batch = (sequence: number, events: ChatEvent[]) => ({
    sequence,
    timestamp: expect.any(String),
    events,
  });

  const execution = {
    executionId: 'execution-1',
  };

  it('stores the events as a batch, publishes the batch count and resolves once flushed', async () => {
    const executionClient = createExecutionClient();

    await expect(
      collectAndWriteEvents({
        events$: of(event),
        execution: execution as never,
        executionClient: executionClient as never,
        logger: loggingSystemMock.createLogger(),
      })
    ).resolves.toEqual({ batchCount: 1 });

    expect(executionClient.createEventBatch.mock.calls).toEqual([
      ['execution-1', batch(0, [event])],
    ]);
    expect(executionClient.publishBatchCount.mock.calls).toEqual([['execution-1', 1]]);
  });

  it('resolves without writing anything for a stream without events', async () => {
    const executionClient = createExecutionClient();

    await expect(
      collectAndWriteEvents({
        events$: of(),
        execution: execution as never,
        executionClient: executionClient as never,
        logger: loggingSystemMock.createLogger(),
      })
    ).resolves.toEqual({ batchCount: 0 });

    expect(executionClient.createEventBatch).not.toHaveBeenCalled();
    expect(executionClient.publishBatchCount).not.toHaveBeenCalled();
  });

  it('resolves with the batch count and the response of the round', async () => {
    const executionClient = createExecutionClient();
    const roundComplete = {
      type: ChatEventType.roundComplete,
      data: { round: { id: 'round-1', response: { message: 'done' } } },
    } as unknown as ChatEvent;

    await expect(
      collectAndWriteEvents({
        events$: of(event, roundComplete),
        execution: execution as never,
        executionClient: executionClient as never,
        logger: loggingSystemMock.createLogger(),
      })
    ).resolves.toEqual({ batchCount: 1, response: { message: 'done' } });
  });

  it('resolves when only the last publication failed: the status write carries the count', async () => {
    const executionClient = createExecutionClient();
    executionClient.publishBatchCount.mockRejectedValue(new Error('boom'));
    const logger = loggingSystemMock.createLogger();

    await expect(
      collectAndWriteEvents({
        events$: of(event),
        execution: execution as never,
        executionClient: executionClient as never,
        logger,
      })
    ).resolves.toEqual({ batchCount: 1 });

    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('boom'));
  });

  describe('the last flush, which no later flush can retry', () => {
    /** Runs a stream to its end, then lets the attempts of its last flush happen. */
    const runToTheEnd = async (
      executionClient: ReturnType<typeof createExecutionClient>,
      { failure, onBatchCreated }: { failure?: Error; onBatchCreated?: jest.Mock } = {}
    ) => {
      const source$ = new Subject<ChatEvent>();
      const written = collectAndWriteEvents({
        events$: source$,
        execution: execution as never,
        executionClient: executionClient as never,
        logger: loggingSystemMock.createLogger(),
        onBatchCreated,
      });
      // a rejection is asserted by the caller, after the timers have run
      written.catch(() => undefined);

      source$.next(event);
      if (failure) {
        source$.error(failure);
      } else {
        source$.complete();
      }
      await jest.advanceTimersByTimeAsync(FINAL_FLUSH_MAX_ATTEMPTS * FINAL_FLUSH_RETRY_DELAY_MS);

      return written;
    };

    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('retries a last batch whose write failed, with the very same document', async () => {
      const executionClient = createExecutionClient();
      // the write may have reached Elasticsearch: only its acknowledgement is known to be lost
      executionClient.createEventBatch.mockRejectedValueOnce(new Error('boom'));

      await expect(runToTheEnd(executionClient)).resolves.toEqual({ batchCount: 1 });

      const [firstAttempt, retry] = executionClient.createEventBatch.mock.calls;
      expect(executionClient.createEventBatch).toHaveBeenCalledTimes(2);
      expect(retry[1]).toBe(firstAttempt[1]);
      expect(firstAttempt[1]).toMatchObject({ sequence: 0, events: [event] });
      expect(executionClient.publishBatchCount.mock.calls).toEqual([['execution-1', 1]]);
    });

    it('retries the last batch of a stream that ended in error, before rejecting with that error', async () => {
      const executionClient = createExecutionClient();
      executionClient.createEventBatch.mockRejectedValueOnce(new Error('boom'));
      const onBatchCreated = jest.fn();
      const failure = new Error('stream failed');

      await expect(runToTheEnd(executionClient, { failure, onBatchCreated })).rejects.toBe(failure);

      expect(executionClient.createEventBatch).toHaveBeenCalledTimes(2);
      expect(onBatchCreated.mock.calls).toEqual([[1]]);
      expect(executionClient.publishBatchCount.mock.calls).toEqual([['execution-1', 1]]);
    });

    it('rejects when the last batch still cannot be created after its last attempt', async () => {
      const executionClient = createExecutionClient();
      executionClient.createEventBatch.mockRejectedValue(new Error('boom'));

      await expect(runToTheEnd(executionClient)).rejects.toThrow('boom');

      expect(executionClient.createEventBatch).toHaveBeenCalledTimes(FINAL_FLUSH_MAX_ATTEMPTS);
      expect(executionClient.publishBatchCount).not.toHaveBeenCalled();
    });
  });

  it('reports each created batch, also when the stream ends in error', async () => {
    const executionClient = createExecutionClient();
    const onBatchCreated = jest.fn();
    const source$ = new Subject<ChatEvent>();
    const failure = new Error('stream failed');

    const written = collectAndWriteEvents({
      events$: source$,
      execution: execution as never,
      executionClient: executionClient as never,
      logger: loggingSystemMock.createLogger(),
      onBatchCreated,
    });
    source$.next(event);
    source$.error(failure);

    await expect(written).rejects.toBe(failure);
    expect(onBatchCreated.mock.calls).toEqual([[1]]);
  });

  it('writes the adjacent text chunks of a batch as a single chunk', async () => {
    const executionClient = createExecutionClient();
    const chunk = (text: string): ChatEvent => ({
      type: ChatEventType.messageChunk,
      data: { message_id: 'message-1', text_chunk: text },
    });

    await collectAndWriteEvents({
      events$: of(chunk('Hel'), chunk('lo '), chunk('world'), event),
      execution: execution as never,
      executionClient: executionClient as never,
      logger: loggingSystemMock.createLogger(),
    });

    expect(executionClient.createEventBatch.mock.calls).toEqual([
      ['execution-1', batch(0, [chunk('Hello world'), event])],
    ]);
  });

  describe('batch limits and retries', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    const start = (executionClient: ReturnType<typeof createExecutionClient>) => {
      const events$ = new Subject<ChatEvent>();
      const written = collectAndWriteEvents({
        events$,
        execution: execution as never,
        executionClient: executionClient as never,
        logger: loggingSystemMock.createLogger(),
      });
      return { events$, written };
    };

    it.each(['createEventBatch', 'publishBatchCount'] as const)(
      'retries a failed %s while the stream is idle',
      async (method) => {
        const executionClient = createExecutionClient();
        executionClient[method].mockRejectedValueOnce(new Error('transient'));
        const { events$, written } = start(executionClient);
        events$.next(event);
        await jest.advanceTimersByTimeAsync(EVENT_BATCH_RETRY_INITIAL_MS);

        expect(executionClient[method]).toHaveBeenCalledTimes(2);
        expect(executionClient.publishBatchCount).toHaveBeenLastCalledWith('execution-1', 1);
        expect(executionClient.createEventBatch).toHaveBeenCalledTimes(
          method === 'createEventBatch' ? 2 : 1
        );
        events$.complete();
        await expect(written).resolves.toEqual({ batchCount: 1 });
      }
    );

    it('backs off repeated publication failures and cancels retries when the stream ends', async () => {
      const executionClient = createExecutionClient();
      executionClient.publishBatchCount.mockRejectedValue(new Error('offline'));
      const { events$, written } = start(executionClient);
      events$.next(event);
      await jest.advanceTimersByTimeAsync(2 * EVENT_BATCH_RETRY_INITIAL_MS);
      expect(executionClient.publishBatchCount).toHaveBeenCalledTimes(2);
      events$.complete();
      await written;
      const attempts = executionClient.publishBatchCount.mock.calls.length;
      await jest.advanceTimersByTimeAsync(EVENT_BATCH_RETRY_MAX_MS);
      expect(executionClient.publishBatchCount).toHaveBeenCalledTimes(attempts);
    });

    it('preserves the failed batch and remaining events when splitting a large flush', async () => {
      const executionClient = createExecutionClient();
      executionClient.createEventBatch
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('transient'));
      const { events$, written } = start(executionClient);
      const events = Array.from(
        { length: 2 * EVENT_BATCH_MAX_EVENTS + 1 },
        (_, index): ChatEvent => ({
          type: ChatEventType.messageChunk,
          data: { message_id: String(index), text_chunk: 'a' },
        })
      );
      for (const item of events) {
        events$.next(item);
      }
      events$.complete();
      await jest.advanceTimersByTimeAsync(FINAL_FLUSH_RETRY_DELAY_MS);

      await expect(written).resolves.toEqual({ batchCount: 3 });
      const batches = executionClient.createEventBatch.mock.calls.map(
        ([, value]): EventBatch => value
      );
      expect(batches.map(({ sequence }) => sequence)).toEqual([0, 1, 1, 2]);
      expect(batches[1]).toBe(batches[2]);
      expect(batches.every((value) => value.events.length <= EVENT_BATCH_MAX_EVENTS)).toBe(true);
      expect([batches[0], batches[2], batches[3]].flatMap((value) => value.events)).toEqual(events);
      expect(executionClient.publishBatchCount).toHaveBeenLastCalledWith('execution-1', 3);
    });
  });

  describe('when a write is slower than the batch interval', () => {
    const conversationUpdated = (title: string): ChatEvent => ({
      type: ChatEventType.conversationUpdated,
      data: {
        conversation_id: 'conversation-1',
        title,
        access_control: { access_mode: ConversationAccessControlMode.Public, entries: [] },
      },
    });
    const first = conversationUpdated('first');
    const second = conversationUpdated('second');
    const third = conversationUpdated('third');

    /** Stands in for the batch index: a batch lands once its write, of the given duration, ends. */
    const createSlowExecutionClient = (durations: number[]) => {
      const landed: ChatEvent[][] = [];
      let inFlight = 0;
      let maxInFlight = 0;
      let writes = 0;
      const createEventBatch = async (_executionId: string, { events }: EventBatch) => {
        const duration = durations[writes++] ?? 0;
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, duration));
        inFlight--;
        landed.push(events);
      };
      const publishBatchCount = jest.fn().mockResolvedValue(undefined);
      return { createEventBatch, publishBatchCount, landed, getMaxInFlight: () => maxInFlight };
    };

    /** The first write takes 1s; `second` and `third` are emitted, and the stream ends, while it runs. */
    const runWithSlowFirstWrite = async () => {
      const executionClient = createSlowExecutionClient([1000, 10, 10]);
      const source$ = new Subject<ChatEvent>();
      const landedWhenResolved = collectAndWriteEvents({
        events$: source$,
        execution: execution as never,
        executionClient: executionClient as never,
        logger: loggingSystemMock.createLogger(),
      }).then(() => executionClient.landed.flat());

      source$.next(first);
      await jest.advanceTimersByTimeAsync(300);
      source$.next(second);
      await jest.advanceTimersByTimeAsync(300);
      source$.next(third);
      source$.complete();
      await jest.advanceTimersByTimeAsync(2000);

      return { executionClient, landedWhenResolved };
    };

    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('keeps a single write in flight', async () => {
      const { executionClient } = await runWithSlowFirstWrite();

      expect(executionClient.getMaxInFlight()).toBe(1);
    });

    it('writes the events emitted meanwhile as the next batch, in emission order', async () => {
      const { executionClient } = await runWithSlowFirstWrite();

      expect(executionClient.landed).toEqual([[first], [second, third]]);
    });

    it('resolves only once every batch has landed', async () => {
      const { landedWhenResolved } = await runWithSlowFirstWrite();

      expect(await landedWhenResolved).toEqual([first, second, third]);
    });

    /** `first` is written on its own; `second` is emitted one batch interval later. */
    const runTwoBatches = async (
      executionClient: ReturnType<typeof createExecutionClient>,
      logger = loggingSystemMock.createLogger()
    ) => {
      const source$ = new Subject<ChatEvent>();
      const written = collectAndWriteEvents({
        events$: source$,
        execution: execution as never,
        executionClient: executionClient as never,
        logger,
      });
      // a rejection is asserted by the caller, after the timers have run
      written.catch(() => undefined);

      source$.next(first);
      await jest.advanceTimersByTimeAsync(300);
      source$.next(second);
      source$.complete();

      return written;
    };

    it('creates each batch under the next sequence, then publishes the count', async () => {
      const executionClient = createExecutionClient();
      const source$ = new Subject<ChatEvent>();
      const written = collectAndWriteEvents({
        events$: source$,
        execution: execution as never,
        executionClient: executionClient as never,
        logger: loggingSystemMock.createLogger(),
      });
      written.catch(() => undefined);

      source$.next(first);
      await jest.advanceTimersByTimeAsync(300);
      source$.next(second);
      source$.next(third);
      source$.complete();

      await expect(written).resolves.toEqual({ batchCount: 2 });
      expect(executionClient.createEventBatch.mock.calls).toEqual([
        ['execution-1', batch(0, [first])],
        ['execution-1', batch(1, [second, third])],
      ]);
      expect(executionClient.publishBatchCount.mock.calls).toEqual([
        ['execution-1', 1],
        ['execution-1', 2],
      ]);
      // a count is published only once its batch exists
      expect(executionClient.publishBatchCount.mock.invocationCallOrder[0]).toBeGreaterThan(
        executionClient.createEventBatch.mock.invocationCallOrder[0]
      );
    });

    it('retries a batch that could not be created with the very same document, before later events', async () => {
      const executionClient = createExecutionClient();
      executionClient.createEventBatch.mockRejectedValueOnce(new Error('boom'));
      const logger = loggingSystemMock.createLogger();

      await expect(runTwoBatches(executionClient, logger)).resolves.toEqual({ batchCount: 2 });

      const [firstAttempt, retry, next] = executionClient.createEventBatch.mock.calls;
      // same sequence, same timestamp, same events
      expect(retry[1]).toBe(firstAttempt[1]);
      expect(firstAttempt[1]).toMatchObject({ sequence: 0, events: [first] });
      expect(next[1]).toMatchObject({ sequence: 1, events: [second] });
      expect(executionClient.createEventBatch).toHaveBeenCalledTimes(3);
      // nothing to publish until the first batch exists
      expect(executionClient.publishBatchCount.mock.calls).toEqual([['execution-1', 2]]);
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('boom'));
    });

    it('does not recreate a batch whose count could not be published; the next publication covers it', async () => {
      const executionClient = createExecutionClient();
      executionClient.publishBatchCount.mockRejectedValueOnce(new Error('boom'));

      await expect(runTwoBatches(executionClient)).resolves.toEqual({ batchCount: 2 });

      expect(executionClient.createEventBatch).toHaveBeenCalledTimes(2);
      expect(executionClient.publishBatchCount.mock.calls).toEqual([
        ['execution-1', 1],
        ['execution-1', 2],
      ]);
    });

    it('publishes the count of a write while later events keep arriving', async () => {
      // every write outlasts the gap between two events, so there are always events pending
      const executionClient = createSlowExecutionClient([400, 400, 400, 400, 400, 400]);
      const source$ = new Subject<ChatEvent>();
      const written = collectAndWriteEvents({
        events$: source$,
        execution: execution as never,
        executionClient: executionClient as never,
        logger: loggingSystemMock.createLogger(),
      });
      written.catch(() => undefined);

      for (let emitted = 0; emitted < 10; emitted++) {
        source$.next(conversationUpdated(`event ${emitted}`));
        await jest.advanceTimersByTimeAsync(100);
      }

      // the stream is still open: readers were told about the batches written so far
      expect(executionClient.publishBatchCount).toHaveBeenCalledWith('execution-1', 1);

      source$.complete();
      await jest.advanceTimersByTimeAsync(2000);
      const { batchCount } = await written;
      expect(executionClient.landed.flat()).toHaveLength(10);
      expect(executionClient.publishBatchCount).toHaveBeenLastCalledWith('execution-1', batchCount);
    });

    describe('when the writes also fail', () => {
      const failAfter = (duration: number) =>
        jest.fn(async () => {
          await new Promise((resume) => setTimeout(resume, duration));
          throw new Error('timeout');
        });

      /** Ten events, 300ms apart, all emitted while the first write, of 5s, is still running. */
      const runWhileWritesFail = async (
        executionClient: ReturnType<typeof createExecutionClient>
      ) => {
        const source$ = new Subject<ChatEvent>();
        const written = collectAndWriteEvents({
          events$: source$,
          execution: execution as never,
          executionClient: executionClient as never,
          logger: loggingSystemMock.createLogger(),
        });
        // a rejection is asserted by the caller, after the timers have run
        written.catch(() => undefined);

        for (let emitted = 0; emitted < 10; emitted++) {
          source$.next(conversationUpdated(`event ${emitted}`));
          await jest.advanceTimersByTimeAsync(300);
        }
        source$.complete();
        await jest.advanceTimersByTimeAsync(120_000);

        return written;
      };

      it('does not queue one retry of a failing batch per flush interval', async () => {
        const executionClient = createExecutionClient();
        executionClient.createEventBatch.mockImplementation(failAfter(5000));

        await expect(runWhileWritesFail(executionClient)).rejects.toThrow('timeout');

        // the write running when the stream ended, then the attempts of the last flush
        expect(executionClient.createEventBatch).toHaveBeenCalledTimes(
          1 + FINAL_FLUSH_MAX_ATTEMPTS
        );
        const [[, firstAttempt], ...retries] = executionClient.createEventBatch.mock.calls;
        for (const [, retry] of retries) {
          expect(retry).toBe(firstAttempt);
        }
      });

      it('does not queue one publication of a failing count per flush interval', async () => {
        const executionClient = createExecutionClient();
        executionClient.publishBatchCount.mockImplementation(failAfter(5000));

        await expect(runWhileWritesFail(executionClient)).resolves.toEqual({ batchCount: 2 });

        // one publication per batch: the count is left to the terminal status write
        expect(executionClient.createEventBatch).toHaveBeenCalledTimes(2);
        expect(executionClient.publishBatchCount.mock.calls).toEqual([
          ['execution-1', 1],
          ['execution-1', 2],
        ]);
      });
    });
  });
});
