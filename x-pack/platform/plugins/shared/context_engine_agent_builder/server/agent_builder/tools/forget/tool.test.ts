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
import {
  ContextEngineDisabledError,
  MemoryForbiddenError,
  type SessionMemoryClient,
} from '@kbn/context-engine-plugin/server';
import { NO_PROFILE_MESSAGE } from '@kbn/context-engine-plugin/server/session_memory_client/errors';
import { aiIndexToolsAvailability } from '../ai_index_tools_availability';
import { NO_PROFILE_TOOL_MESSAGE, UNEXPECTED_ERROR_TOOL_MESSAGE } from '../memory_tool_error';
import { createForgetTool } from './tool';

describe('forget tool', () => {
  const forget = jest.fn();
  const getSessionMemoryClient = jest.fn();

  const createTool = () => createForgetTool({ getSessionMemoryClient });

  const run = async (input: Record<string, unknown>) => {
    const tool = createTool();
    const { handler } = tool;
    if (!handler) {
      throw new Error('Expected forget tool handler');
    }
    const context = agentBuilderMocks.tools.createHandlerContext() as unknown as ToolHandlerContext;
    const result = await handler(tool.schema.parse(input), context);
    return { result, context };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    getSessionMemoryClient.mockResolvedValue({ forget } as unknown as SessionMemoryClient);
  });

  it('stays available while memory is off, so existing memories can still be forgotten', () => {
    expect(createTool().availability).toBe(aiIndexToolsAvailability);
  });

  it('registers a destructive, idempotent tool that takes bounded, non-blank ids', () => {
    const { annotations, schema } = createTool();

    expect(annotations).toEqual(
      expect.objectContaining({ destructiveHint: true, idempotentHint: true })
    );
    expect(schema.safeParse({ ids: ['memory-1'] }).success).toBe(true);
    expect(schema.safeParse({ ids: [] }).success).toBe(false);
    expect(schema.safeParse({ ids: ['  '] }).success).toBe(false);
    expect(schema.safeParse({ ids: ['memory-1'], user_id: 'other-user' }).success).toBe(false);
    expect(
      schema.safeParse({ ids: Array.from({ length: 101 }, (_, i) => `memory-${i}`) }).success
    ).toBe(false);
  });

  it('forgets through the client for the request and returns one result per id without the scoped source', async () => {
    forget.mockResolvedValue([
      { source: 'session_memory', id: 'memory-1', outcome: 'forgotten' },
      { source: 'session_memory', id: 'memory-2', outcome: 'not_found' },
      { source: 'session_memory', id: 'memory-3', outcome: 'failed', error: 'write rejected' },
    ]);

    const { result, context } = await run({ ids: ['memory-1', 'memory-2', 'memory-3'] });

    expect(getSessionMemoryClient).toHaveBeenCalledWith(context.request);
    expect(forget).toHaveBeenCalledWith({
      items: [
        { source: 'session_memory', id: 'memory-1' },
        { source: 'session_memory', id: 'memory-2' },
        { source: 'session_memory', id: 'memory-3' },
      ],
    });
    expect(result).toEqual({
      results: [
        {
          type: ToolResultType.other,
          data: {
            results: [
              { id: 'memory-1', outcome: 'forgotten' },
              { id: 'memory-2', outcome: 'not_found' },
              { id: 'memory-3', outcome: 'failed', error: 'write rejected' },
            ],
          },
        },
      ],
    });
  });

  it('returns the client error to the agent and logs it', async () => {
    forget.mockRejectedValue(new ContextEngineDisabledError());

    const { result, context } = await run({ ids: ['memory-1'] });
    const { message } = new ContextEngineDisabledError();

    expect(result).toEqual({
      results: [
        {
          type: ToolResultType.error,
          data: { message: `Failed to forget memory: ${message}` },
        },
      ],
    });
    expect(context.logger.error).toHaveBeenCalledWith(
      `Error running ${contextEngineMemoryTools.forget}: ${message}`,
      expect.objectContaining({ error: expect.any(ContextEngineDisabledError) })
    );
  });

  it('tells a caller without a user profile how to get one, without suggesting user_id', async () => {
    forget.mockRejectedValue(new MemoryForbiddenError(NO_PROFILE_MESSAGE));

    const { result } = await run({ ids: ['memory-1'] });

    expect(result).toEqual({
      results: [
        {
          type: ToolResultType.error,
          data: { message: `Failed to forget memory: ${NO_PROFILE_TOOL_MESSAGE}` },
        },
      ],
    });
  });

  it('hides an unexpected store error from the agent and logs it in full', async () => {
    const storeError = new Error(
      'security_exception: action [indices:data/read/search] is unauthorized for user [kibana_system] on [.ds-.context-engine-session-memory-2026.11.30-000001]'
    );
    forget.mockRejectedValue(storeError);

    const { result, context } = await run({ ids: ['memory-1'] });

    expect(result).toEqual({
      results: [
        {
          type: ToolResultType.error,
          data: { message: `Failed to forget memory: ${UNEXPECTED_ERROR_TOOL_MESSAGE}` },
        },
      ],
    });
    expect(context.logger.error).toHaveBeenCalledWith(
      `Error running ${contextEngineMemoryTools.forget}: ${storeError.message}`,
      { error: storeError }
    );
  });
});
