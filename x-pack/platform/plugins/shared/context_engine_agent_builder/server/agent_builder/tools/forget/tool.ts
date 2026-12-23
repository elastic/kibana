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
import { MAX_MEMORY_ID_LENGTH, MAX_SESSION_MEMORY_FORGET_IDS } from '@kbn/context-engine-common';
import type { SessionMemoryClient } from '@kbn/context-engine-plugin/server';
import type { KibanaRequest } from '@kbn/core/server';
import { z, lazySchema } from '@kbn/zod/v4';
import dedent from 'dedent';
import { aiIndexToolsAvailability } from '../ai_index_tools_availability';
import { getMemoryToolErrorMessage } from '../memory_tool_error';
import { nonBlankStringSchema } from '../non_blank_string_schema';

const forgetSchema = lazySchema(() =>
  z
    .object({
      ids: z
        .array(nonBlankStringSchema(MAX_MEMORY_ID_LENGTH))
        .min(1)
        .max(MAX_SESSION_MEMORY_FORGET_IDS)
        .describe('The ids of the memories to forget, as returned by the remember tool.'),
    })
    .strict()
);

export const createForgetTool = ({
  getSessionMemoryClient,
}: {
  getSessionMemoryClient: (request: KibanaRequest) => Promise<SessionMemoryClient>;
}): BuiltinToolDefinition<typeof forgetSchema> => ({
  id: contextEngineMemoryTools.forget,
  type: ToolType.builtin,
  // Forgetting works while memory is off, like the _forget route, so only Context Engine gates it.
  availability: aiIndexToolsAvailability,
  tags: ['context_engine', 'memory'],
  annotations: {
    title: 'Forget',
    readOnlyHint: false,
    destructiveHint: true,
    idempotentHint: true,
    openWorldHint: false,
  },
  description: dedent`
    Forget session memories of the current user in this space so they are no longer recalled.
    Provide the ids returned by the remember tool. Each id gets an outcome: forgotten,
    already_forgotten, not_found, or failed. The change may not show in recall right after this
    call, and a memory written moments ago may report not_found.
  `,
  schema: forgetSchema,
  handler: async ({ ids }, { request, logger }) => {
    try {
      const client = await getSessionMemoryClient(request);
      const items = await client.forget({
        items: ids.map((id) => ({ source: 'session_memory' as const, id })),
      });
      const results = items.map(({ source, ...result }) => result);
      return { results: [{ type: ToolResultType.other, data: { results } }] };
    } catch (error) {
      const message = getMemoryToolErrorMessage(error);
      const logMessage = error instanceof Error ? error.message : String(error);
      logger.error(`Error running ${contextEngineMemoryTools.forget}: ${logMessage}`, { error });
      return {
        results: [
          {
            type: ToolResultType.error,
            data: { message: `Failed to forget memory: ${message}` },
          },
        ],
      };
    }
  },
});
