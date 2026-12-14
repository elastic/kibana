/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { MockUrlService } from '@kbn/share-plugin/common/mocks';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { ExecutionStatus, StepCategory } from '@kbn/workflows';
import {
  NIGHTSHIFT_INVESTIGATION_WORKFLOW_ID,
  NIGHTSHIFT_BOUND_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID,
  NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import {
  createPollServerStepDefinition,
  createServerStepDefinition,
  type ServerStepDefinition,
} from '@kbn/workflows-extensions/server';
import { z } from '@kbn/zod/v4';
import {
  ConversationRoundStatus,
  EventActorType,
  createConversationNotFoundError,
} from '@kbn/agent-builder-common';
import type { ConversationWithPermissions, MetadataFieldValue } from '@kbn/agent-builder-common';
import type {
  ConversationAddEventsRequest,
  ConversationCreatePublicRequest,
} from '@kbn/agent-builder-server';
import {
  INVESTIGATION_RUN_FAILED_EVENT_TYPE,
  investigationRunFailedEventSchema,
  type Investigation,
} from '@kbn/agentic-investigations-plugin/common';
import { InvestigationLocatorDefinition } from '../common/locators';
import { NightshiftInvestigationsClient } from '../server/client/investigations_client';
import type { WorkflowSubjectInput } from '../server/client/investigation_subjects';
import {
  createRoutingTestContext,
  getTestIsomerRuntime,
} from '../server/lib/notifications/notification_routing.mock';
import type { NotificationExecution } from '../server/lib/notifications/notification_delivery';
import { handleInvestigationFailureStepDefinition } from '../server/step_definitions/handle_investigation_failure';
import { sweepInvestigationFailuresStepDefinition } from '../server/step_definitions/sweep_investigation_failures';
import { sendNotificationsStepDefinition } from '../server/step_definitions/send_notifications';
import {
  createNightshiftWorkflowFixture,
  managedYaml,
  resolveNightshiftModelForRequest,
} from './nightshift_workflow_fixture';

type Failure =
  | 'model'
  | 'setup'
  | 'persistence'
  | 'pre_execution'
  | 'permission'
  | 'agent'
  | 'handler'
  | 'step_timeout'
  | 'workflow_timeout';

/** The account the space's investigation entry point is bound to. */
const AGENT_SERVICE_ACCOUNT_ID = 'nightshift-agent-account';

const setup = (failure?: Failure, persistenceFailures = 0, eventWriteFailure = false) => {
  jest
    .mocked(resolveNightshiftModelForRequest)
    .mockReset()
    .mockResolvedValue('default-nightshift-connector');
  const fixture = createNightshiftWorkflowFixture();
  const { engine } = fixture;
  const routing = createRoutingTestContext('default');
  const destinations = [{ type: 'slack', connector_id: 'slack', params: { channel: '#alerts' } }];
  const delivered: NotificationExecution[] = [];
  const execute = jest.fn(async (execution: NotificationExecution) => {
    delivered.push(execution);
    return { status: 'ok', data: { ts: '1.2', channel: 'C123' } };
  });
  const storedConversations = new Map<string, ConversationWithPermissions>();
  const storedSubjects = new Map<string, WorkflowSubjectInput[]>();
  const conversations = {
    get: async (id: string) => {
      const conversation = storedConversations.get(id);
      if (!conversation) throw new Error('Conversation not found');
      return conversation;
    },
    bulkGet: async (ids: string[]) =>
      new Map([...storedConversations].filter(([id]) => ids.includes(id))),
    create: async ({ id, metadata, templateId }: ConversationCreatePublicRequest) => {
      if (!id) throw new Error('Expected an investigation id');
      const conversation: ConversationWithPermissions = {
        id,
        agent_id: 'nightshift.investigation',
        template_id: templateId,
        title: 'New conversation',
        metadata,
        rounds: [],
        events: [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        user: { id: 'workflow-user', username: 'workflow-user' },
        permissions: { rename: true, delete: true, update_access_control: true, feedback: true },
      };
      storedConversations.set(id, conversation);
      return conversation;
    },
    patchMetadata: async (id: string, updates: Record<string, MetadataFieldValue>) => {
      const conversation = storedConversations.get(id);
      if (!conversation) throw new Error('Conversation not found');
      conversation.metadata = { ...conversation.metadata, ...updates };
      return { conversation, changedFields: Object.keys(updates) };
    },
    addEvents: async ({ conversationId, events }: ConversationAddEventsRequest) => {
      if (eventWriteFailure) throw new Error('Timeline write denied');
      const conversation = storedConversations.get(conversationId);
      if (!conversation) throw new Error('Conversation not found');
      const recorded = events.map(({ type, data }, index) => ({
        id: `failure-${conversation.events?.length ?? 0}-${index}`,
        created_at: new Date().toISOString(),
        actor: { type: EventActorType.user, id: 'workflow-user' },
        type,
        data: investigationRunFailedEventSchema.parse(data),
      }));
      conversation.events = [...(conversation.events ?? []), ...recorded];
      return recorded;
    },
  };
  const latestRuns = jest.fn(async () => ({ results: [{ id: 'fake_workflow_execution_id' }] }));
  const client = new NightshiftInvestigationsClient({
    request: engine.fakeKibanaRequest,
    spaceIdOverride: 'default',
    logger: engine.loggerMock,
    workflowsManagement: {
      management: {
        getWorkflowExecutions: latestRuns,
        getWorkflowExecution: async (id: string, spaceId: string) => {
          const execution = engine.workflowExecutionRepositoryMock.workflowExecutions.get(id);
          // The engine fixture uses a synthetic workflow id; retain its real execution and inputs.
          // In a set-up space the run executes as the agent account its entry point is bound to.
          return execution?.spaceId === spaceId
            ? {
                ...execution,
                originManagedWorkflowId: NIGHTSHIFT_INVESTIGATION_WORKFLOW_ID,
                concurrencyGroupKey: 'investigation:inv-1',
                effectiveIdentity: { type: 'service_account', id: AGENT_SERVICE_ACCOUNT_ID },
              }
            : null;
        },
        // The space's investigation entry point, bound to the agent account.
        getWorkflow: async () => ({
          enabled: true,
          definition: { settings: { run_as: AGENT_SERVICE_ACCOUNT_ID } },
        }),
      },
    } as never,
    agentBuilder: {
      agents: { ensure: async () => {} },
      conversations: { getScopedClient: async () => conversations },
    } as never,
    agenticInvestigations: {
      getInvestigationsClient: () => ({
        get: async (id: string): Promise<Investigation> => {
          const conversation = storedConversations.get(id);
          if (!conversation) throw createConversationNotFoundError({ conversationId: id });
          return {
            id,
            title: conversation.title,
            title_pending: false,
            created_at: conversation.created_at,
            updated_at: conversation.updated_at,
            agent_id: conversation.agent_id,
            metadata: { status: conversation.metadata?.status === 'closed' ? 'closed' : 'open' },
            in_progress: false,
            subjects: [],
            proposals: [],
          };
        },
      }),
      getSubjectsClient: () => ({
        listByConversationIds: async () => [],
        upsertSubjects: async (id: string, subjects: WorkflowSubjectInput[]) => {
          storedSubjects.set(id, subjects);
          return [];
        },
      }),
    } as never,
    agentAvailability: { cacheMode: 'space', handler: () => ({ status: 'available' }) },
    isAvailable: async () => true,
    isInfrastructureAvailable: async () => true,
  });
  const ensureForFailure = jest.spyOn(client, 'ensureForFailure');
  if (failure === 'handler') {
    ensureForFailure.mockRejectedValue(new Error('Failure handler unavailable'));
  }
  const markers = new Map<string, unknown>();
  const automationsSoClient = {
    get: async (type: string, id: string) => {
      if (!markers.has(id)) throw SavedObjectsErrorHelpers.createGenericNotFoundError(type, id);
      return { id, type, attributes: markers.get(id), references: [], version: '1' };
    },
    create: async (type: string, attributes: unknown, { id }: { id: string }) => {
      if (markers.has(id)) throw SavedObjectsErrorHelpers.createConflictError(type, id);
      markers.set(id, attributes);
      return { id, type, attributes, references: [] };
    },
    update: async () => {
      throw new Error('Not expected');
    },
  };
  const lifecycleEmissions: number[] = [];
  const emitter = jest.fn(() => {
    lifecycleEmissions.push(1);
  });
  const deps = {
    investigationLocator: new MockUrlService().locators.create(
      new InvestigationLocatorDefinition()
    ),
    getInvestigationsClient: jest.fn(() => ({
      ensureForFailure: client.ensureForFailure.bind(client),
      getUnsuccessfulRun: client.getUnsuccessfulRun.bind(client),
      isLatestInvestigationRun: client.isLatestInvestigationRun.bind(client),
      getInvestigationExecutionContext: client.getInvestigationExecutionContext.bind(client),
      getNotCreatedNoticeContext: client.getNotCreatedNoticeContext.bind(client),
      getLifecycleCorrelation: client.getLifecycleCorrelation.bind(client),
      reportRunEnded: client.reportRunEnded.bind(client),
      getLifecycleSubject: async () => ({
        subject: { type: 'manual', id: 'question' },
        triggerType: 'manual',
        startedAt: new Date().toISOString(),
      }),
    })) as never,
    getActions: () => ({ getActionsClientWithRequestInSpace: async () => ({ execute }) }) as never,
    getIsomerRuntime: getTestIsomerRuntime,
    getRoutingClient: async () => routing.client,
    getAutomationsSoClient: () => automationsSoClient as never,
    getTriggerEmitter: () => emitter,
  };
  let persistenceAttempts = 0;
  const selfFetch = jest.fn(async (path: string) => {
    if (path.endsWith('/_ensure')) {
      persistenceAttempts++;
      if (failure === 'persistence' || persistenceAttempts <= persistenceFailures) {
        throw new Error('Persistence unavailable');
      }
      await client.ensureOrCreate('inv-1', 'fake_workflow_execution_id');
    }
    return {
      request: { url: `http://localhost:5601${path}` },
      response: new Response(JSON.stringify({ conversation_id: 'inv-1' }), { status: 200 }),
    };
  });
  jest
    .mocked(engine.dependencies.coreStart.http.selfClient.asScoped)
    .mockReturnValue({ fetch: selfFetch } as never);

  // The model and setup steps are real; only their service boundaries and the agent are faked.
  if (failure === 'model') {
    jest.mocked(resolveNightshiftModelForRequest).mockRejectedValue(new Error('Model unavailable'));
  }
  if (failure === 'setup')
    fixture.agentBuilder.ensure.mockRejectedValue(new Error('Agent setup unavailable'));
  const agent = jest.fn(async () => {
    if (failure === 'pre_execution') throw new Error('Agent pre-execution failed');
    if (failure === 'permission') throw new Error('Permission denied: agent execution');
    if (failure === 'agent' || failure === 'handler') throw new Error('Agent execution failed');
    return { output: {} };
  });
  const definitions: ServerStepDefinition[] = [
    sendNotificationsStepDefinition(deps),
    handleInvestigationFailureStepDefinition(deps),
    failure === 'step_timeout' || failure === 'workflow_timeout'
      ? createPollServerStepDefinition({
          id: 'ai.agent',
          label: 'Waiting agent',
          category: StepCategory.Ai,
          description: 'Agent boundary stand-in',
          inputSchema: z.object({ message: z.string(), conversation_id: z.string() }),
          configSchema: z.object({}).passthrough(),
          outputSchema: z.object({}),
          poll: async () => undefined,
          policy: { strategy: 'fixed', intervalMs: 1_800_001 },
          ceilings: { maxAttempts: 100, maxWaitMs: 6_000_000 },
        })
      : createServerStepDefinition({
          id: 'ai.agent',
          label: 'Agent',
          category: StepCategory.Ai,
          description: 'Agent boundary stand-in',
          inputSchema: z.object({ message: z.string(), conversation_id: z.string() }),
          configSchema: z.object({}).passthrough(),
          outputSchema: z.object({}),
          handler: agent,
        }),
  ];
  const byId = new Map(definitions.map((definition) => [definition.id, definition]));
  const originalGet =
    engine.dependencies.workflowsExtensions.getStepDefinition.getMockImplementation();
  engine.dependencies.workflowsExtensions.hasStepDefinition.mockReturnValue(true);
  engine.dependencies.workflowsExtensions.getStepDefinition.mockImplementation(
    (id) => byId.get(id) ?? originalGet?.(id)
  );
  return {
    fixture,
    routing,
    execute,
    delivered,
    lifecycleEmissions,
    latestRuns,
    agent,
    ensureForFailure,
    emitter,
    storedConversations,
    storedSubjects,
    createConversation: conversations.create,
    setEventWriteFailure: (fails: boolean) => {
      eventWriteFailure = fails;
    },
    persistenceAttempts: () => persistenceAttempts,
    run: async (
      runContext?: Record<string, unknown>,
      notificationDestinations: Array<Record<string, unknown>> = destinations
    ) => {
      await engine.runWorkflow({
        workflowYaml:
          failure === 'workflow_timeout'
            ? managedYaml(NIGHTSHIFT_INVESTIGATION_WORKFLOW_ID).replace(
                "timeout: '60m'",
                "timeout: '1m'"
              )
            : managedYaml(NIGHTSHIFT_INVESTIGATION_WORKFLOW_ID),
        inputs: {
          investigation_id: 'inv-1',
          message: 'Why is latency high?',
          subjects: [{ type: 'manual', id: 'question', summary: 'Why is latency high?' }],
          notificationDestinations,
          ...(runContext ? { context: runContext } : {}),
        },
      });
      await fixture.driveToTerminal();
    },
    sweep: async (errors = 0) => {
      const sweepFixture = createNightshiftWorkflowFixture();
      const definition = sweepInvestigationFailuresStepDefinition({
        ...deps,
        getWorkflowsManagement: () =>
          ({
            management: {
              getWorkflow: async () => ({
                originManagedWorkflowId: NIGHTSHIFT_BOUND_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID,
                createdAt: '2026-01-01T00:00:00.000Z',
              }),
              getWorkflowExecutions: async () => ({ results: [] }),
              searchExecutionsView: async () => ({
                results: [...engine.workflowExecutionRepositoryMock.workflowExecutions.values()]
                  .filter((run) =>
                    [ExecutionStatus.FAILED, ExecutionStatus.TIMED_OUT].includes(run.status)
                  )
                  .map((run) => ({
                    ...run,
                    originManagedWorkflowId: NIGHTSHIFT_INVESTIGATION_WORKFLOW_ID,
                  })),
              }),
            },
          }) as never,
      });
      sweepFixture.engine.dependencies.workflowsExtensions.hasStepDefinition.mockReturnValue(true);
      const original =
        sweepFixture.engine.dependencies.workflowsExtensions.getStepDefinition.getMockImplementation();
      sweepFixture.engine.dependencies.workflowsExtensions.getStepDefinition.mockImplementation(
        (id) => (id === definition.id ? definition : original?.(id))
      );
      await sweepFixture.engine.runWorkflow({
        workflowYaml: managedYaml(NIGHTSHIFT_INVESTIGATION_FAILURE_SWEEP_WORKFLOW_ID),
      });
      const sweepRun = sweepFixture.engine.workflowExecutionRepositoryMock.workflowExecutions.get(
        'fake_workflow_execution_id'
      );
      expect(sweepRun?.error).toBeUndefined();
      expect(sweepRun?.status).toBe(ExecutionStatus.COMPLETED);
      expect(sweepRun?.context?.output).toEqual({
        checked: 1,
        errors,
        checkpoint: errors
          ? {
              through: expect.any(String),
              retry: { execution_id: 'fake_workflow_execution_id', attempts: 1 },
            }
          : { completed_through: expect.any(String) },
      });
    },
    execution: () =>
      engine.workflowExecutionRepositoryMock.workflowExecutions.get('fake_workflow_execution_id'),
  };
};

describe('managed investigation workflow failure handling', () => {
  it.each([
    ['model', 'Model unavailable', 1],
    ['setup', 'Agent setup unavailable', 1],
    ['persistence', 'Persistence unavailable', 1],
    ['pre_execution', 'Agent pre-execution failed', 2],
    ['permission', 'Permission denied: agent execution', 2],
    ['agent', 'Agent execution failed', 2],
  ] as const)(
    'reports %s failure while preserving the original error',
    async (failure, reason, sends) => {
      const context = setup(failure);
      await context.run();
      expect(context.execution()?.status).toBe(ExecutionStatus.FAILED);
      expect(context.execution()?.error?.message).toContain(reason);
      expect(context.execute).toHaveBeenCalledTimes(sends);
      expect(context.execute.mock.calls.at(-1)?.[0].params.subActionParams).toMatchObject({
        text: expect.stringContaining(reason),
      });
      expect(context.ensureForFailure).toHaveBeenCalledWith(
        'inv-1',
        'fake_workflow_execution_id',
        expect.stringContaining(reason)
      );
      const conversation = context.storedConversations.get('inv-1');
      expect(conversation?.rounds).toEqual([]);
      expect(conversation?.events).toEqual([
        expect.objectContaining({
          type: INVESTIGATION_RUN_FAILED_EVENT_TYPE,
          data: {
            execution_id: 'fake_workflow_execution_id',
            request: 'Why is latency high?',
            reason: expect.stringContaining(reason),
          },
        }),
      ]);
      expect(context.storedSubjects.get('inv-1')).toEqual([
        { type: 'manual', id: 'question', summary: 'Why is latency high?' },
      ]);
      expect(context.emitter).toHaveBeenCalledTimes(1);
      if (failure === 'persistence') {
        expect(context.persistenceAttempts()).toBe(4);
      }
      expect(
        (await context.routing.client.get())?.attempts.filter(({ phase }) => phase === 'failed')
      ).toHaveLength(1);
    }
  );

  it('reports a failed fallback without a conversation, then the recovered investigation once', async () => {
    const context = setup('model');
    context.ensureForFailure.mockRejectedValue(new Error('Fallback unavailable'));
    await context.run();
    expect(context.execution()?.error?.message).toBe('Model unavailable');
    expect(context.delivered).toHaveLength(1);
    expect(context.delivered[0].params).toMatchObject({
      subAction: 'sendMessage',
      subActionParams: {
        text: expect.stringContaining('could not start an investigation: Model unavailable'),
      },
    });
    context.ensureForFailure.mockRestore();
    await context.sweep();
    await context.sweep();
    expect(context.delivered).toHaveLength(2);
    expect(context.delivered[1].params).toMatchObject({
      subActionParams: { text: expect.stringContaining('Model unavailable') },
    });
    expect(context.storedConversations.get('inv-1')?.events).toEqual([
      expect.objectContaining({
        data: {
          execution_id: 'fake_workflow_execution_id',
          request: 'Why is latency high?',
          reason: 'Model unavailable',
        },
      }),
    ]);
    expect(context.storedConversations.get('inv-1')?.rounds).toEqual([]);
    expect(context.lifecycleEmissions).toHaveLength(1);
  });

  it('reports a real workflow timeout through the managed sweep and deduplicates replay', async () => {
    const context = setup('workflow_timeout');
    await context.run();
    expect(context.execution()?.status).toBe(ExecutionStatus.TIMED_OUT);
    expect(context.ensureForFailure).not.toHaveBeenCalled();
    expect(context.delivered).toHaveLength(1);
    const originalError = context.execution()?.error;
    await context.sweep();
    await context.sweep();
    expect(context.execution()?.status).toBe(ExecutionStatus.TIMED_OUT);
    expect(context.execution()?.error).toEqual(originalError);
    expect(context.delivered).toHaveLength(2);
    expect(context.delivered.at(-1)?.params).toMatchObject({
      subAction: 'updateMessage',
      subActionParams: {
        messageTs: '1.2',
        text: expect.stringContaining('Investigation timed out'),
      },
    });
    expect(context.storedConversations.get('inv-1')?.events).toEqual([
      expect.objectContaining({
        type: 'investigation_run_timed_out',
        data: {
          execution_id: 'fake_workflow_execution_id',
          request: 'Why is latency high?',
          reason: expect.stringContaining('timeout'),
        },
      }),
    ]);
    expect(context.storedSubjects.get('inv-1')).toHaveLength(1);
    expect(context.lifecycleEmissions).toHaveLength(1);
  });

  it('retries a missing timeline entry after delivering Slack without sending it again', async () => {
    const context = setup('workflow_timeout', 0, true);
    await context.run();
    const originalError = context.execution()?.error;
    await context.sweep(1);
    expect(context.delivered).toHaveLength(2);
    expect(context.storedConversations.get('inv-1')?.events).toEqual([]);
    expect(context.storedSubjects.get('inv-1')).toHaveLength(1);

    context.setEventWriteFailure(false);
    await context.sweep();
    expect(context.storedConversations.get('inv-1')?.events).toEqual([
      expect.objectContaining({ type: 'investigation_run_timed_out' }),
    ]);
    expect(context.delivered).toHaveLength(2);
    expect(context.execution()?.status).toBe(ExecutionStatus.TIMED_OUT);
    expect(context.execution()?.error).toEqual(originalError);
  });

  it('notifies once while conversation creation fails, and links the investigation after recovery', async () => {
    const context = setup('model');
    context.ensureForFailure.mockRejectedValueOnce(new Error('Conversation creation unavailable'));
    await context.run();
    const originalError = context.execution()?.error;
    expect(originalError?.message).toContain('Model unavailable');
    expect(context.delivered).toHaveLength(1);
    expect(context.delivered[0].params.subActionParams).toEqual({
      channel: '#alerts',
      text: expect.stringMatching(
        /could not start an investigation: Model unavailable.*\?executionId=fake_workflow_execution_id&amp;tab=executions\|View the failed workflow execution>/
      ),
    });
    expect(context.lifecycleEmissions).toHaveLength(0);
    context.ensureForFailure.mockRejectedValueOnce(new Error('Conversation creation unavailable'));

    await context.sweep(1);
    expect(context.delivered).toHaveLength(1);
    expect(context.storedConversations.has('inv-1')).toBe(false);

    await context.sweep();
    expect(context.storedConversations.get('inv-1')?.events).toHaveLength(1);
    // The recovered investigation is announced once, with the link the notice could not carry.
    expect(context.delivered).toHaveLength(2);
    expect(context.lifecycleEmissions).toHaveLength(1);
    expect(context.execution()?.error).toEqual(originalError);
  });

  it('notifies once for a started run whose conversation was never created', async () => {
    // `start()` records `is_follow_up: false` before it tries to create the conversation; here
    // neither that attempt nor the run's `_ensure` step created it.
    const context = setup('persistence');
    await context.run({ is_follow_up: false });
    expect(context.execution()?.error?.message).toContain('Persistence unavailable');
    expect(context.storedConversations.has('inv-1')).toBe(false);
    expect(context.delivered).toHaveLength(1);
    expect(context.delivered[0].params.subActionParams).toEqual({
      channel: '#alerts',
      text: expect.stringContaining('could not start an investigation: Persistence unavailable'),
    });
    expect(context.lifecycleEmissions).toHaveLength(0);

    await context.sweep();
    expect(context.delivered).toHaveLength(1);
  });

  it('replies in the thread of a Slack-message automation whose conversation was never created', async () => {
    const context = setup('persistence');
    await context.run({ is_follow_up: false }, [
      {
        type: 'slack',
        connector_id: 'slack',
        params: { channel: '#alerts', thread_ts: '1700000000.000100' },
      },
    ]);
    expect(context.execution()?.error?.message).toContain('Persistence unavailable');
    expect(context.delivered).toHaveLength(1);
    expect(context.delivered[0].params.subActionParams).toEqual({
      channel: '#alerts',
      threadTs: '1700000000.000100',
      text: expect.stringContaining('could not start an investigation: Persistence unavailable'),
    });

    await context.sweep();
    expect(context.delivered).toHaveLength(1);
  });

  it('stays silent for a follow-up whose investigation conversation is gone', async () => {
    const context = setup('persistence');
    await context.run({ is_follow_up: true }, [
      {
        type: 'slack',
        connector_id: 'slack',
        params: { channel: '#alerts', thread_ts: '1700000000.000100' },
      },
    ]);
    expect(context.execution()?.error?.message).toContain('Persistence unavailable');
    expect(context.storedConversations.has('inv-1')).toBe(false);
    expect(context.delivered).toHaveLength(0);
    expect(context.lifecycleEmissions).toHaveLength(0);

    await context.sweep();
    expect(context.delivered).toHaveLength(0);
  });

  it('recovers a failed fallback through the sweep without replacing the original error', async () => {
    const context = setup('handler');
    await context.run();
    expect(context.execution()?.error?.message).toBe('Agent execution failed');
    expect(context.delivered).toHaveLength(1);
    context.ensureForFailure.mockRestore();
    await context.sweep();
    await context.sweep();
    expect(context.execution()?.error?.message).toBe('Agent execution failed');
    expect(context.delivered).toHaveLength(2);
    expect(context.lifecycleEmissions).toHaveLength(1);
    expect(context.storedConversations.get('inv-1')?.events).toHaveLength(1);
  });

  it('keeps older run context and Slack reporting without replacing a newer queued outcome', async () => {
    const context = setup('model');
    context.ensureForFailure.mockRejectedValue(new Error('Fallback unavailable'));
    await context.run();
    context.ensureForFailure.mockRestore();
    context.latestRuns.mockResolvedValue({ results: [{ id: 'newer-queued-follow-up' }] });
    await context.sweep();
    // The not-created notice, then the recovered investigation.
    expect(context.delivered).toHaveLength(2);
    expect(context.storedConversations.get('inv-1')?.events).toHaveLength(1);
    expect(context.lifecycleEmissions).toHaveLength(0);
    expect(context.execution()?.error?.message).toBe('Model unavailable');
  });

  it('does not repeat fallback delivery when the sweep sees the same failed run', async () => {
    const context = setup('permission');
    await context.run();
    await context.sweep();
    expect(context.delivered).toHaveLength(2);
    expect(context.lifecycleEmissions).toHaveLength(1);
    expect(context.storedConversations.get('inv-1')?.events).toHaveLength(1);
  });

  it('does not notify failure when a persistence retry succeeds', async () => {
    const context = setup(undefined, 1);
    await context.run();
    expect(context.execution()?.status).toBe(ExecutionStatus.COMPLETED);
    expect(context.persistenceAttempts()).toBe(2);
    expect(context.ensureForFailure).not.toHaveBeenCalled();
    expect((await context.routing.client.get())?.attempts.map(({ phase }) => phase)).toEqual([
      'started',
      'completed',
    ]);
  });

  it('preserves the agent error if failure context recovery fails', async () => {
    const context = setup('handler');
    await context.run();
    expect(context.execution()?.status).toBe(ExecutionStatus.FAILED);
    expect(context.execution()?.error?.message).toBe('Agent execution failed');
    expect(context.ensureForFailure).toHaveBeenCalledTimes(1);
  });

  it('preserves the permission error and Slack delivery when timeline persistence fails', async () => {
    const context = setup('permission', 0, true);
    await context.run();

    expect(context.execution()?.status).toBe(ExecutionStatus.FAILED);
    expect(context.execution()?.error?.message).toBe('Permission denied: agent execution');
    expect(context.execute.mock.calls.at(-1)?.[0].params.subActionParams).toMatchObject({
      text: expect.stringContaining('Permission denied: agent execution'),
    });
    expect(context.storedConversations.get('inv-1')?.events).toEqual([]);
    expect((await context.routing.client.get())?.executions[0].terminal_phase).toBe('failed');
  });

  it('appends failure context to an existing conversation without changing earlier rounds or closed state', async () => {
    const context = setup('model');
    const conversation = await context.createConversation({
      id: 'inv-1',
      templateId: 'investigation',
      metadata: { status: 'closed', workflow_execution_ids: ['earlier-execution'] },
    });
    const earlierRound = {
      id: 'earlier-round',
      status: ConversationRoundStatus.completed,
      input: { message: 'Earlier question' },
      response: { message: 'Earlier findings' },
      steps: [],
      started_at: '2026-01-01T00:00:00.000Z',
      time_to_first_token: 0,
      time_to_last_token: 0,
      model_usage: {
        connector_id: 'model',
        input_tokens: 0,
        output_tokens: 0,
        llm_calls: 0,
      },
    };
    conversation.rounds = [earlierRound];

    await context.run();

    expect(conversation.rounds).toEqual([earlierRound]);
    expect(conversation.metadata).toMatchObject({
      status: 'closed',
      workflow_execution_ids: ['earlier-execution', 'fake_workflow_execution_id'],
    });
    expect(conversation.events).toEqual([
      expect.objectContaining({ type: INVESTIGATION_RUN_FAILED_EVENT_TYPE }),
    ]);
  });

  it('reports an agent step timeout through the fallback', async () => {
    const context = setup('step_timeout');
    await context.run();
    expect(context.execution()?.status).toBe(ExecutionStatus.FAILED);
    expect(context.execution()?.error?.type).toBe('TimeoutError');
    expect(context.execute).toHaveBeenCalledTimes(2);
    expect(context.execute.mock.calls.at(-1)?.[0].params.subActionParams).toMatchObject({
      text: expect.stringContaining('timeout'),
    });
    expect((await context.routing.client.get())?.executions[0].terminal_phase).toBe('failed');
  });
});
