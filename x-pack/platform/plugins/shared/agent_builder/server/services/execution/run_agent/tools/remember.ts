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
import type { ContextEngineService } from '@kbn/agent-builder-server/runner';
import { MAX_KI_CONTENT_LENGTH, MAX_MEMORY_ID_LENGTH } from '@kbn/context-engine-common';

const schema = lazySchema(() =>
  z.object({
    // The same bounds as Context Engine's remember route.
    content: z
      .string()
      .max(MAX_KI_CONTENT_LENGTH)
      .refine((value) => value.trim().length > 0, { message: 'must not be blank' })
      .describe('Enough context to use the memory without re-deriving it'),
    id: z
      .string()
      .min(1)
      .max(MAX_MEMORY_ID_LENGTH)
      .optional()
      .describe(
        'The id of an existing memory to revise. The revision replaces that memory in full. Omit when creating a new memory.'
      ),
  })
);

const description = `Save a session memory for the current user in this space. Record what is worth keeping from this session, such as a discovered fact, an approach that worked, or what to do differently next time.

The memory is not written to an AI Index directly. Dreaming may later promote it into AI Indices of this agent, where anyone who can read them can see what it learned. So do not record personal details or individual user preferences.

\`${internalTools.recall}\` returns the memory to the current user from any conversation in this space, when asked to include \`session_memory\`.

Pass id to revise a memory, which replaces it in full.`;

export const createRememberTool = ({
  contextEngine,
  sessionId,
  aiIndexIds,
}: {
  contextEngine: Pick<ContextEngineService, 'remember'>;
  sessionId: string;
  aiIndexIds: string[];
}): InternalBuiltinToolDefinition<typeof schema> => ({
  id: internalTools.remember,
  description,
  type: ToolType.builtin,
  schema,
  tags: ['memory'],
  handler: async ({ content, id }) => {
    try {
      const { id: memoryId } = await contextEngine.remember({ sessionId, content, aiIndexIds, id });
      return { results: [createOtherResult({ id: memoryId })] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { results: [createErrorResult(`Remember failed: ${message}`)] };
    }
  },
});
