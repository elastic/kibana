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
import { MAX_RECALL_QUERY_LENGTH } from '@kbn/context-engine-common';
import { validateNonBlank } from '@kbn/context-engine-plugin/common/validation';

const schema = lazySchema(() =>
  z.object({
    // The same bounds as Context Engine's recall route: the tool calls the client, which has none.
    query: z
      .string()
      .min(1)
      .max(MAX_RECALL_QUERY_LENGTH)
      .superRefine((value, ctx) => {
        const validationError = validateNonBlank(value);
        if (validationError) {
          ctx.addIssue({ code: 'custom', message: validationError });
        }
      })
      .describe('What you are looking for, in plain language.'),
  })
);

const description = `Search the AI Indices assigned to this agent, and the current user's saved memories, for knowledge that helps with the user's request.

Call it when the request relates to what one of the AI Indices listed in the AI INDICES section of your instructions describes, or when the user refers to something saved or learned in an earlier conversation. Do not call it for other requests.

Returns the matching Knowledge Indicators first, then the matching memories, each most relevant first. A memory has the source session_memory.`;

export const createRecallTool = ({
  contextEngine,
  aiIndexIds,
}: {
  contextEngine: Pick<ContextEngineService, 'recall'>;
  aiIndexIds: string[];
}): InternalBuiltinToolDefinition<typeof schema> => ({
  id: internalTools.recall,
  description,
  type: ToolType.builtin,
  schema,
  tags: ['memory'],
  handler: async ({ query }) => {
    try {
      const results = await contextEngine.recall({ query, aiIndexIds });
      return { results: [createOtherResult({ results })] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { results: [createErrorResult(`Recall failed: ${message}`)] };
    }
  },
});
