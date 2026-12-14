/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AGENT_BUILDER_THREADS_SETTING_ID } from '@kbn/management-settings-ids';
import {
  AgentBuilderErrorCode,
  createBadRequestError,
  createConversationNotFoundError,
  isAgentBuilderError,
} from '@kbn/agent-builder-common';
import { createThreadStepDefinition } from './create_thread';
import {
  createStepHandlerContext,
  createWorkflowStepAgentRegistryMock,
  createWorkflowStepConversationClientMock,
  createWorkflowStepUiSettingsClientMock,
} from '../../test_utils/workflow_steps';

describe('createThreadStepDefinition', () => {
  const parentConversationId = 'parent-1';
  const threadId = '0b6a2c0e-6f0f-4c5e-9d0a-3f2f1a8f7c11';

  const baseInput = { parent_conversation_id: parentConversationId };

  const buildDefinition = ({
    createThread = jest.fn().mockResolvedValue({ id: threadId }),
    isThreadsEnabled = true,
  }: { createThread?: jest.Mock; isThreadsEnabled?: boolean } = {}) => {
    const conv = createWorkflowStepConversationClientMock({ createThread });
    const agents = createWorkflowStepAgentRegistryMock();
    const uiSettings = createWorkflowStepUiSettingsClientMock(isThreadsEnabled);

    const definition = createThreadStepDefinition({
      getConversationClient: conv.getConversationClient,
      getAgentRegistry: agents.getAgentRegistry,
      getExecutionService: jest.fn(),
      getUiSettingsClient: uiSettings.getUiSettingsClient,
    });

    return { conv, uiSettings, definition };
  };

  it('creates expected step definition structure', () => {
    const { definition } = buildDefinition();

    expect(definition.id).toBe('ai.conversation.create_thread');
    expect(typeof definition.handler).toBe('function');
    expect(definition.inputSchema.safeParse(baseInput).success).toBe(true);
  });

  it('rejects a missing parent, a thread id that is not a UUID and an oversized title', () => {
    const { inputSchema } = buildDefinition().definition;

    expect(inputSchema.safeParse({}).success).toBe(false);
    expect(inputSchema.safeParse({ ...baseInput, thread_id: 'not-a-uuid' }).success).toBe(false);
    expect(inputSchema.safeParse({ ...baseInput, title: 'a'.repeat(10_000) }).success).toBe(false);
  });

  it('creates the thread and returns its id', async () => {
    const { conv, uiSettings, definition } = buildDefinition();

    const result = await definition.handler(
      createStepHandlerContext({
        input: {
          ...baseInput,
          thread_id: threadId,
          cut_event_id: 'round-1::execution',
          title: 'Side question',
        },
      })
    );

    expect(uiSettings.get).toHaveBeenCalledWith(AGENT_BUILDER_THREADS_SETTING_ID);
    expect(conv.createThread).toHaveBeenCalledWith(
      {
        parentConversationId,
        threadId,
        cutEventId: 'round-1::execution',
        title: 'Side question',
      },
      { source: 'workflow' }
    );
    expect(result).toEqual({
      output: { thread_id: threadId, parent_conversation_id: parentConversationId },
    });
  });

  it('leaves the optional inputs out when they are not given', async () => {
    const { conv, definition } = buildDefinition();

    await definition.handler(createStepHandlerContext({ input: baseInput }));

    expect(conv.createThread).toHaveBeenCalledWith(
      { parentConversationId, threadId: undefined, cutEventId: undefined, title: undefined },
      { source: 'workflow' }
    );
  });

  it('fails without creating a thread when the threads setting is off', async () => {
    const { conv, definition } = buildDefinition({ isThreadsEnabled: false });

    const result = await definition.handler(createStepHandlerContext({ input: baseInput }));

    expect(conv.createThread).not.toHaveBeenCalled();
    expect(result.output).toBeUndefined();
    expect(isAgentBuilderError(result.error)).toBe(true);
    expect(result.error).toMatchObject({ code: AgentBuilderErrorCode.badRequest });
    expect(result.error?.message).toContain(AGENT_BUILDER_THREADS_SETTING_ID);
  });

  it('returns the error when the parent is itself a thread', async () => {
    const error = createBadRequestError('parent is a thread');
    const { definition } = buildDefinition({ createThread: jest.fn().mockRejectedValue(error) });

    const result = await definition.handler(createStepHandlerContext({ input: baseInput }));

    expect(result).toEqual({ error });
  });

  it('returns the error when the parent is not found', async () => {
    const error = createConversationNotFoundError({ conversationId: parentConversationId });
    const { definition } = buildDefinition({ createThread: jest.fn().mockRejectedValue(error) });

    const result = await definition.handler(createStepHandlerContext({ input: baseInput }));

    expect(result).toEqual({ error });
  });
});
