/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { agentBuilderMocks } from '@kbn/agent-builder-plugin/server/mocks';
import { contextEngineMemoryTools } from '@kbn/agent-builder-common/tools';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { ToolHandlerContext } from '@kbn/agent-builder-server';
import { MemoryForbiddenError, type SessionMemoryClient } from '@kbn/context-engine-plugin/server';
import { NO_PROFILE_MESSAGE } from '@kbn/context-engine-plugin/server/session_memory_client/errors';
import { coreMock } from '@kbn/core/server/mocks';
import { NO_PROFILE_TOOL_MESSAGE, UNEXPECTED_ERROR_TOOL_MESSAGE } from '../memory_tool_error';
import { createRememberTool } from './tool';

describe('remember tool', () => {
  const remember = jest.fn();
  const getSessionMemoryClient = jest.fn();

  const createTool = () =>
    createRememberTool({
      getSessionMemoryClient,
      getCoreStart: async () => coreMock.createStart(),
      generateSessionId: () => 'generated-session-id',
    });

  const createContext = (conversationId: string | null, callSource?: 'mcp') => {
    const context = agentBuilderMocks.tools.createHandlerContext();
    return {
      ...context,
      ...(callSource !== undefined && {
        callContext: { ...context.callContext, callSource },
      }),
      runContext: {
        runId: 'run-1',
        stack: [
          {
            type: 'agent' as const,
            agentId: 'agent-1',
            ...(conversationId !== null && { conversationId }),
          },
          { type: 'tool' as const, toolId: contextEngineMemoryTools.remember },
        ],
      },
    } as unknown as ToolHandlerContext;
  };

  const params = { content: 'Use TO_DOUBLE(duration_ms) before numeric comparisons.' };

  const run = async (
    input: Record<string, unknown> = params,
    conversationId: string | null = 'conversation-1',
    callSource?: 'mcp'
  ) => {
    const tool = createTool();
    const { handler } = tool;
    if (!handler) {
      throw new Error('Expected remember tool handler');
    }
    const context = createContext(conversationId, callSource);
    const result = await handler(tool.schema.parse(input), context);
    return { result, context };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    remember.mockResolvedValue({ id: 'memory-1' });
    getSessionMemoryClient.mockResolvedValue({ remember } as unknown as SessionMemoryClient);
  });

  it('accepts only the store fields and bounds them', () => {
    const { schema } = createTool();

    expect(schema.safeParse(params).success).toBe(true);
    expect(
      schema.safeParse({
        ...params,
        id: 'memory-1',
        sessionId: 's',
        aiIndexIds: ['support'],
        attributes: { topic: 'mapping' },
      }).success
    ).toBe(true);
    expect(schema.safeParse({ content: '' }).success).toBe(false);
    expect(schema.safeParse({ content: ' \n\t' }).success).toBe(false);
    expect(schema.safeParse({ ...params, id: '  ' }).success).toBe(false);
    expect(schema.safeParse({ ...params, sessionId: '  ' }).success).toBe(false);
    expect(schema.safeParse({ ...params, attributes: { '  ': 'x' } }).success).toBe(false);
    expect(schema.safeParse({ ...params, attributes: { a: 1 } }).success).toBe(false);
    expect(
      schema.safeParse({
        ...params,
        aiIndexIds: Array.from({ length: 101 }, (_, i) => `ai-${i}`),
      }).success
    ).toBe(false);
    expect(
      schema.safeParse({
        ...params,
        attributes: Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, 'v'])),
      }).success
    ).toBe(false);
  });

  it('rejects keys it does not take instead of dropping them', () => {
    const { schema } = createTool();

    for (const key of ['ai_index_ids', 'session_id', 'aiIndexId', 'user_id', 'type', 'title']) {
      expect(schema.safeParse({ ...params, [key]: 'x' }).success).toBe(false);
    }
  });

  it('remembers through the client for the request and returns the id and conversation session', async () => {
    const { result, context } = await run({
      ...params,
      id: 'memory-1',
      aiIndexIds: ['support'],
      attributes: { topic: 'mapping' },
    });

    expect(getSessionMemoryClient).toHaveBeenCalledWith(context.request);
    expect(remember).toHaveBeenCalledWith({
      id: 'memory-1',
      sessionId: 'conversation-1',
      content: params.content,
      aiIndexIds: ['support'],
      attributes: { topic: 'mapping' },
    });
    expect(result).toEqual({
      results: [
        {
          type: ToolResultType.other,
          data: { id: 'memory-1', sessionId: 'conversation-1' },
        },
      ],
    });
  });

  it('ignores sessionId in an Agent Builder conversation', async () => {
    await run({ ...params, sessionId: 'other-session' });

    expect(remember).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'conversation-1' }));
  });

  it('uses the supplied session id for an MCP call, or generates one', async () => {
    await run({ ...params, sessionId: 'mcp-session' }, null, 'mcp');
    expect(remember).toHaveBeenLastCalledWith(
      expect.objectContaining({ sessionId: 'mcp-session' })
    );

    const { result } = await run(params, null, 'mcp');
    expect(remember).toHaveBeenLastCalledWith(
      expect.objectContaining({ sessionId: 'generated-session-id' })
    );
    expect(result).toEqual({
      results: [
        {
          type: ToolResultType.other,
          data: { id: 'memory-1', sessionId: 'generated-session-id' },
        },
      ],
    });
  });

  it('rejects non-MCP calls without a conversation', async () => {
    const { result } = await run(params, null);

    expect(getSessionMemoryClient).not.toHaveBeenCalled();
    expect(result).toEqual({
      results: [
        {
          type: ToolResultType.error,
          data: { message: 'Cannot store memory outside an Agent Builder conversation.' },
        },
      ],
    });
  });

  it('returns the client error to the agent and logs it', async () => {
    remember.mockRejectedValue(new MemoryForbiddenError('Writing session memory is forbidden.'));

    const { result, context } = await run();

    expect(result).toEqual({
      results: [
        {
          type: ToolResultType.error,
          data: { message: 'Failed to store memory: Writing session memory is forbidden.' },
        },
      ],
    });
    expect(context.logger.error).toHaveBeenCalledWith(
      `Error running ${contextEngineMemoryTools.remember}: Writing session memory is forbidden.`,
      expect.objectContaining({ error: expect.any(MemoryForbiddenError) })
    );
  });

  it('tells a caller without a user profile how to get one, without suggesting user_id', async () => {
    remember.mockRejectedValue(new MemoryForbiddenError(NO_PROFILE_MESSAGE));

    const { result } = await run();

    expect(result).toEqual({
      results: [
        {
          type: ToolResultType.error,
          data: { message: `Failed to store memory: ${NO_PROFILE_TOOL_MESSAGE}` },
        },
      ],
    });
  });

  it('hides an unexpected store error from the agent and logs it in full', async () => {
    const storeError = new Error(
      'security_exception: action [indices:data/read/search] is unauthorized for user [kibana_system] on [.ds-.context-engine-session-memory-2026.11.30-000001]'
    );
    remember.mockRejectedValue(storeError);

    const { result, context } = await run();

    expect(result).toEqual({
      results: [
        {
          type: ToolResultType.error,
          data: { message: `Failed to store memory: ${UNEXPECTED_ERROR_TOOL_MESSAGE}` },
        },
      ],
    });
    expect(context.logger.error).toHaveBeenCalledWith(
      `Error running ${contextEngineMemoryTools.remember}: ${storeError.message}`,
      { error: storeError }
    );
  });
});
