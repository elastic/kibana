/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolType } from '@kbn/agent-builder-common';
import { contextEngineMemoryTools } from '@kbn/agent-builder-common/tools';
import { ToolResultType } from '@kbn/agent-builder-common/tools/tool_result';
import type { BuiltinToolDefinition } from '@kbn/agent-builder-server';
import { getAgentFromRunContext } from '@kbn/agent-builder-server';
import { randomUUID } from 'crypto';
import { aiIndexIdFieldSchema } from '@kbn/context-engine-plugin/common/ai_index_schemas';
import {
  MAX_KI_CONTENT_LENGTH,
  MAX_MEMORY_ID_LENGTH,
  MAX_SESSION_MEMORY_ATTRIBUTES,
  MAX_SESSION_MEMORY_ATTRIBUTE_KEY_LENGTH,
  MAX_SESSION_MEMORY_ATTRIBUTE_VALUE_LENGTH,
} from '@kbn/context-engine-common';
import { MAX_MEMORY_AI_INDEX_IDS } from '@kbn/context-engine-plugin/common/constants';
import type { SessionMemoryClient } from '@kbn/context-engine-plugin/server';
import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import { z, lazySchema } from '@kbn/zod/v4';
import dedent from 'dedent';
import { createMemoryToolsAvailability } from '../ai_index_tools_availability';
import { getMemoryToolErrorMessage } from '../memory_tool_error';
import { nonBlankStringSchema } from '../non_blank_string_schema';

const rememberSchema = lazySchema(() =>
  z
    .object({
      id: nonBlankStringSchema(MAX_MEMORY_ID_LENGTH)
        .optional()
        .describe(
          'The id of an existing memory to revise. The revision replaces that memory in full. Omit when creating a new memory.'
        ),
      sessionId: nonBlankStringSchema(MAX_MEMORY_ID_LENGTH)
        .optional()
        .describe(
          'For MCP calls only: omit unless continuing a memory session using the sessionId returned by an earlier remember call. Do not invent a value. Agent Builder calls ignore this input and use the current conversation ID.'
        ),
      content: nonBlankStringSchema(MAX_KI_CONTENT_LENGTH).describe(
        'Enough context to use the memory without re-deriving it'
      ),
      aiIndexIds: z
        .array(aiIndexIdFieldSchema)
        .max(MAX_MEMORY_AI_INDEX_IDS)
        .optional()
        .describe(
          'Context Engine AI-index registry IDs from the agent AI INDICES configuration, not backing Elasticsearch index or data stream names. Dreaming promotes the memory into these AI indices later.'
        ),
      attributes: z
        .record(
          nonBlankStringSchema(MAX_SESSION_MEMORY_ATTRIBUTE_KEY_LENGTH),
          z.string().max(MAX_SESSION_MEMORY_ATTRIBUTE_VALUE_LENGTH)
        )
        .refine((attributes) => Object.keys(attributes).length <= MAX_SESSION_MEMORY_ATTRIBUTES, {
          message: `Must have at most ${MAX_SESSION_MEMORY_ATTRIBUTES} attributes`,
        })
        .optional()
        .describe('String hints about the memory for dreaming, as key-value pairs.'),
    })
    .strict()
);

export const createRememberTool = ({
  getSessionMemoryClient,
  getCoreStart,
  generateSessionId = randomUUID,
}: {
  getSessionMemoryClient: (request: KibanaRequest) => Promise<SessionMemoryClient>;
  getCoreStart: () => Promise<CoreStart>;
  generateSessionId?: () => string;
}): BuiltinToolDefinition<typeof rememberSchema> => ({
  id: contextEngineMemoryTools.remember,
  type: ToolType.builtin,
  availability: createMemoryToolsAvailability(getCoreStart),
  tags: ['context_engine', 'memory'],
  annotations: {
    title: 'Remember',
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  description: dedent`
    Save a session memory for the current user in this space. Record what is worth keeping
    from this session, such as a discovered fact, an approach that worked, or what to do
    differently next time. The memory is not written to an AI index directly. Dreaming may later
    promote it into the AI indices listed in aiIndexIds, where anyone who can read them can see
    what it learned. So do not record personal details or individual user preferences in a memory
    with aiIndexIds.
    The write runs in the background, so recalling the memory right after this call may miss it.
    Pass id to revise a memory, which replaces it in full. For MCP calls, omit sessionId unless
    continuing with the sessionId returned by an earlier remember call.
  `,
  schema: rememberSchema,
  handler: async (
    { id, sessionId: requestedSessionId, content, aiIndexIds, attributes },
    context
  ) => {
    const { request, runContext, logger, callContext } = context;
    const conversationId = getAgentFromRunContext(runContext)?.conversationId || undefined;

    if (!conversationId && callContext?.callSource !== 'mcp') {
      return {
        results: [
          {
            type: ToolResultType.error,
            data: { message: 'Cannot store memory outside an Agent Builder conversation.' },
          },
        ],
      };
    }

    const sessionId = conversationId ?? requestedSessionId ?? generateSessionId();

    try {
      const client = await getSessionMemoryClient(request);
      const { id: memoryId } = await client.remember({
        id,
        sessionId,
        content,
        aiIndexIds,
        attributes,
      });
      return {
        results: [{ type: ToolResultType.other, data: { id: memoryId, sessionId } }],
      };
    } catch (error) {
      const message = getMemoryToolErrorMessage(error);
      const logMessage = error instanceof Error ? error.message : String(error);
      logger.error(`Error running ${contextEngineMemoryTools.remember}: ${logMessage}`, { error });
      return {
        results: [
          {
            type: ToolResultType.error,
            data: { message: `Failed to store memory: ${message}` },
          },
        ],
      };
    }
  },
});
