/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { internalTools, ToolType } from '@kbn/agent-builder-common';
import {
  createErrorResult,
  createOtherResult,
  type InternalBuiltinToolDefinition,
} from '@kbn/agent-builder-server';
import type { ContextEngineService, RecallSource } from '@kbn/agent-builder-server/runner';
import {
  MAX_MEMORY_ID_LENGTH,
  MAX_RECALL_QUERY_LENGTH,
  MAX_RECALL_SESSION_IDS,
} from '@kbn/context-engine-common';
import { validateNonBlank } from '@kbn/context-engine-plugin/common/validation';

const RECALL_SOURCES = [
  'ai_indices',
  'session_events',
  'session_memory',
] as const satisfies readonly RecallSource[];

const nonBlankString = (maxLength: number) =>
  z
    .string()
    .min(1)
    .max(maxLength)
    .superRefine((value, ctx) => {
      const validationError = validateNonBlank(value);
      if (validationError) {
        ctx.addIssue({ code: 'custom', message: validationError });
      }
    });

const schema = lazySchema(() =>
  z.object({
    // The same bounds as Context Engine's recall route: the tool calls the client, which has none.
    query: nonBlankString(MAX_RECALL_QUERY_LENGTH).describe(
      'What you are looking for, in plain language.'
    ),
    include: z
      .array(z.enum(RECALL_SOURCES))
      .min(1)
      .max(RECALL_SOURCES.length)
      .optional()
      .describe('Where to search. Defaults to ["ai_indices"].'),
    session_ids: z
      .array(nonBlankString(MAX_MEMORY_ID_LENGTH))
      .min(1)
      .max(MAX_RECALL_SESSION_IDS)
      .optional()
      .describe(
        'Narrows session_events and session_memory to these conversations, by the session_id of earlier results.'
      ),
  })
);

const SESSION_IDS_WITHOUT_SESSION_STORE =
  'session_ids only narrows session_events and session_memory. Add one of them to include.';

const description = `Search for knowledge that helps with the user's request: by default in the AI Indices assigned to this agent, and on request in the current user's earlier conversations and saved memories in this space.

Call it when the request relates to what one of the AI Indices listed in the AI INDICES section of your instructions describes, or when the user refers to something said, saved or learned in an earlier conversation. Do not call it for other requests.

include chooses where to search:
- ai_indices: the Knowledge Indicators in this agent's AI Indices. The default.
- session_events: the messages of the user's earlier conversations. Each has a role (user for what the user wrote, assistant for an agent's reply) and the session_id of its conversation.
- session_memory: the memories saved with the ${internalTools.remember} tool, each with the session_id of the conversation that saved it.
Add session_events or session_memory only when the request needs earlier conversations or saved memories. They match what was said, not when, so put the topic in the query, not a date.

Results from all included sources are ranked together, most relevant first. Each result's source names where it came from.`;

const getCurrentConversationNote = (sessionId: string): string =>
  `This conversation's session_id is ${sessionId}. session_events results with that session_id are earlier messages of this conversation, which you may already have.`;

export const createRecallTool = ({
  contextEngine,
  aiIndexIds,
  sessionId,
}: {
  contextEngine: Pick<ContextEngineService, 'recall'>;
  aiIndexIds: string[];
  sessionId?: string;
}): InternalBuiltinToolDefinition<typeof schema> => ({
  id: internalTools.recall,
  description: sessionId
    ? `${description}\n\n${getCurrentConversationNote(sessionId)}`
    : description,
  type: ToolType.builtin,
  schema,
  tags: ['memory'],
  handler: async ({ query, include, session_ids: sessionIds }) => {
    const includesSessionStore = include?.some((source) => source !== 'ai_indices') ?? false;
    if (sessionIds !== undefined && !includesSessionStore) {
      return { results: [createErrorResult(SESSION_IDS_WITHOUT_SESSION_STORE)] };
    }
    try {
      const results = await contextEngine.recall({ query, aiIndexIds, include, sessionIds });
      return { results: [createOtherResult({ results })] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { results: [createErrorResult(`Recall failed: ${message}`)] };
    }
  },
});
