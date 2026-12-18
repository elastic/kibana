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
import { MAX_MEMORY_ID_LENGTH, MAX_SESSION_MEMORY_FORGET_IDS } from '@kbn/context-engine-common';

const schema = lazySchema(() =>
  z.object({
    // The same bounds as Context Engine's forget route.
    ids: z
      .array(z.string().min(1).max(MAX_MEMORY_ID_LENGTH))
      .min(1)
      .max(MAX_SESSION_MEMORY_FORGET_IDS)
      .describe(
        `The ids of the memories to forget, as returned by the ${internalTools.remember} tool or in session_memory results of the ${internalTools.recall} tool.`
      ),
  })
);

const description = `Forget session memories of the current user in this space, so the ${internalTools.recall} tool stops returning them and dreaming does not promote them. Knowledge already promoted into an AI Index is not removed, and the ${internalTools.recall} tool still returns it.

Provide the ids returned by the ${internalTools.remember} tool, or the ids of session_memory results from the ${internalTools.recall} tool. Each id gets an outcome: forgotten, already_forgotten, not_found, or failed. A memory written moments ago may report not_found.`;

export const createForgetTool = ({
  contextEngine,
}: {
  contextEngine: Pick<ContextEngineService, 'forget'>;
}): InternalBuiltinToolDefinition<typeof schema> => ({
  id: internalTools.forget,
  description,
  type: ToolType.builtin,
  schema,
  tags: ['memory'],
  handler: async ({ ids }) => {
    try {
      const results = await contextEngine.forget({ ids });
      return { results: [createOtherResult({ results })] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { results: [createErrorResult(`Forget failed: ${message}`)] };
    }
  },
});
