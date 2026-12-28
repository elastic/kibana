/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-internal/mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import type { ConversationAccessControl, ConversationRound } from '@kbn/agent-builder-common';
import {
  ConversationAccessControlMode,
  ConversationAccessControlRole,
  ConversationRoundStatus,
} from '@kbn/agent-builder-common';
import { HookExecutionMode, HookLifecycle } from '@kbn/agent-builder-server';
import type { AfterExecutionHookContext } from '@kbn/agent-builder-server';
import { AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID } from '@kbn/management-settings-ids';
import type { InternalSetupServices, InternalStartServices } from '../../services';
import type { RegisterSessionEventsHookDeps } from './register_session_events_hook';
import { registerSessionEventsHook } from './register_session_events_hook';
import { roundToSessionEvents } from './round_to_session_events';

const CONVERSATION_ID = 'conversation-1';

const round: ConversationRound = {
  id: 'round-1',
  status: ConversationRoundStatus.completed,
  input: { message: 'What is in my index?' },
  steps: [],
  response: { message: 'It holds logs.' },
  started_at: '2026-11-27T10:00:00.000Z',
  time_to_first_token: 10,
  time_to_last_token: 20,
  model_usage: { connector_id: 'connector-1', llm_calls: 1, input_tokens: 5, output_tokens: 5 },
};

const createContext = (
  overrides: Partial<AfterExecutionHookContext> = {}
): AfterExecutionHookContext => ({
  request: httpServerMock.createKibanaRequest(),
  round,
  conversationId: CONVERSATION_ID,
  conversationAccess: 'readWrite',
  agentConfiguration: { tools: [], ai_indices: ['elastic', 'team-notes', 'runbooks'] },
  memoryWritableAiIndexIds: ['team-notes', 'runbooks'],
  ...overrides,
});

const setup = ({ withContextEngine = true }: { withContextEngine?: boolean } = {}) => {
  const logger = loggingSystemMock.createLogger();
  const hookLogger = loggingSystemMock.createLogger();
  logger.get.mockReturnValue(hookLogger);

  const getSetting = jest.fn().mockResolvedValue(true);
  const saveEvents = jest.fn().mockResolvedValue({ results: [] });
  const getSessionMemoryClient = jest.fn().mockReturnValue({ saveEvents });

  const internalServices = {
    uiSettings: { asScopedToClient: () => ({ get: getSetting }) },
    savedObjects: { getScopedClient: jest.fn() },
  } as unknown as InternalStartServices;

  const startDeps = withContextEngine ? { contextEngine: { getSessionMemoryClient } } : {};
  const getStartServices = jest
    .fn()
    .mockResolvedValue([
      {},
      startDeps,
    ]) as unknown as RegisterSessionEventsHookDeps['getStartServices'];

  const register = jest.fn();
  registerSessionEventsHook({ hooks: { register } } as unknown as InternalSetupServices, {
    logger,
    getInternalServices: () => internalServices,
    getStartServices,
  });
  const { handler } = register.mock.calls[0][0].hooks[HookLifecycle.afterExecution];

  return {
    register,
    handler: handler as (context: AfterExecutionHookContext) => Promise<void>,
    hookLogger,
    getSetting,
    getSessionMemoryClient,
    saveEvents,
  };
};

describe('registerSessionEventsHook', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('registers one non-blocking after-execution hook that asks for a service account request', () => {
    const { register } = setup();

    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0][0].id).toBe('session-events');
    expect(register.mock.calls[0][0].hooks[HookLifecycle.afterExecution]).toEqual(
      expect.objectContaining({
        mode: HookExecutionMode.nonBlocking,
        requiresServiceAccountRequest: true,
      })
    );
  });

  it('saves a round of a run bound to a service account with the request it is given', async () => {
    const { handler, saveEvents, getSessionMemoryClient } = setup();
    const context = createContext({ runAs: 'kibana/ops-agent' });

    await handler(context);

    expect(getSessionMemoryClient).toHaveBeenCalledWith(context.request);
    expect(saveEvents).toHaveBeenCalledTimes(1);
  });

  it('saves the round as the request, tagged with the AI indices the run can write memories to', async () => {
    const { handler, saveEvents, getSetting, getSessionMemoryClient } = setup();
    const context = createContext();

    await handler(context);

    expect(getSetting).toHaveBeenCalledWith(AGENT_BUILDER_EXPERIMENTAL_FEATURES_SETTING_ID);
    expect(getSessionMemoryClient).toHaveBeenCalledWith(context.request);
    expect(saveEvents).toHaveBeenCalledTimes(1);
    expect(saveEvents).toHaveBeenCalledWith({
      sessionId: CONVERSATION_ID,
      aiIndexIds: ['team-notes', 'runbooks'],
      events: roundToSessionEvents(round),
    });
  });

  it.each([[[]], [undefined]])(
    'saves the round untagged when the AI indices the run can write memories to are %p',
    async (memoryWritableAiIndexIds) => {
      const { handler, saveEvents } = setup();

      await handler(createContext({ memoryWritableAiIndexIds }));

      expect(saveEvents).toHaveBeenCalledWith({
        sessionId: CONVERSATION_ID,
        aiIndexIds: [],
        events: roundToSessionEvents(round),
      });
    }
  );

  it('saves a round of a conversation that is explicitly private', async () => {
    const { handler, saveEvents } = setup();

    await handler(
      createContext({
        conversationAccessControl: {
          access_mode: ConversationAccessControlMode.Private,
          entries: [],
        },
      })
    );

    expect(saveEvents).toHaveBeenCalledTimes(1);
  });

  describe('does not save', () => {
    it('without a conversation id', async () => {
      const { handler, saveEvents, getSetting } = setup();

      await handler(createContext({ conversationId: undefined }));

      expect(getSetting).not.toHaveBeenCalled();
      expect(saveEvents).not.toHaveBeenCalled();
    });

    it.each(['readOnly', 'none'] as const)(
      'when the conversation access is %s',
      async (conversationAccess) => {
        const { handler, saveEvents } = setup();

        await handler(createContext({ conversationAccess }));

        expect(saveEvents).not.toHaveBeenCalled();
      }
    );

    it.each([ConversationRoundStatus.awaitingPrompt, ConversationRoundStatus.inProgress])(
      'when the round status is %s',
      async (status) => {
        const { handler, saveEvents } = setup();

        await handler(createContext({ round: { ...round, status } }));

        expect(saveEvents).not.toHaveBeenCalled();
      }
    );

    it.each([[[]], [undefined]])('when the agent AI indices are %p', async (aiIndices) => {
      const { handler, saveEvents, getSetting } = setup();

      await handler(createContext({ agentConfiguration: { tools: [], ai_indices: aiIndices } }));

      expect(getSetting).not.toHaveBeenCalled();
      expect(saveEvents).not.toHaveBeenCalled();
    });

    it('when experimental features are off', async () => {
      const { handler, saveEvents, getSetting } = setup();
      getSetting.mockResolvedValue(false);

      await handler(createContext());

      expect(saveEvents).not.toHaveBeenCalled();
    });

    it('when Context Engine is not available', async () => {
      const { handler, saveEvents, hookLogger } = setup({ withContextEngine: false });

      await expect(handler(createContext())).resolves.toBeUndefined();

      expect(saveEvents).not.toHaveBeenCalled();
      expect(hookLogger.warn).not.toHaveBeenCalled();
    });

    it('when the conversation is shared with everyone', async () => {
      const { handler, saveEvents, getSetting, hookLogger } = setup();

      await handler(
        createContext({
          conversationAccessControl: {
            access_mode: ConversationAccessControlMode.Public,
            entries: [],
          },
        })
      );

      expect(getSetting).not.toHaveBeenCalled();
      expect(saveEvents).not.toHaveBeenCalled();
      expect(hookLogger.warn).not.toHaveBeenCalled();
    });

    it('when the conversation is shared with named users', async () => {
      const { handler, saveEvents, getSetting, hookLogger } = setup();
      const conversationAccessControl: ConversationAccessControl = {
        access_mode: ConversationAccessControlMode.Private,
        entries: [
          {
            type: 'user',
            id: 'u_profile_2',
            role: ConversationAccessControlRole.Member,
            added_at: round.started_at,
          },
        ],
      };

      await handler(createContext({ conversationAccessControl }));

      expect(getSetting).not.toHaveBeenCalled();
      expect(saveEvents).not.toHaveBeenCalled();
      expect(hookLogger.warn).not.toHaveBeenCalled();
    });
  });

  describe('never fails the round', () => {
    it('logs a warning when some events fail to save', async () => {
      const { handler, saveEvents, hookLogger } = setup();
      saveEvents.mockResolvedValue({
        results: [
          { id: 'round-1:user', status: 'created' },
          { id: 'round-1:answer', status: 'failed', error: 'rejected' },
        ],
      });

      await expect(handler(createContext())).resolves.toBeUndefined();

      expect(hookLogger.warn).toHaveBeenCalledWith(
        'Failed to save 1 of 2 session events for conversation [conversation-1]'
      );
    });

    it('logs a warning when the save throws', async () => {
      const { handler, saveEvents, hookLogger } = setup();
      saveEvents.mockRejectedValue(new Error('data stream missing'));

      await expect(handler(createContext())).resolves.toBeUndefined();

      expect(hookLogger.warn).toHaveBeenCalledWith(
        'Failed to save session events for conversation [conversation-1]: data stream missing'
      );
    });

    it('logs nothing when every event is saved', async () => {
      const { handler, saveEvents, hookLogger } = setup();
      saveEvents.mockResolvedValue({ results: [{ id: 'round-1:user', status: 'created' }] });

      await handler(createContext());

      expect(hookLogger.warn).not.toHaveBeenCalled();
    });
  });
});
