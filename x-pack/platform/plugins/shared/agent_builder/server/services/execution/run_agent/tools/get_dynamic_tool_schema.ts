/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { internalTools, ToolOrigin, ToolType } from '@kbn/agent-builder-common';
import { createErrorResult, createOtherResult } from '@kbn/agent-builder-server';
import { renderDynamicToolDefinition } from '@kbn/agent-builder-genai-utils/langchain';
import type { ToolManager } from '@kbn/agent-builder-server/runner';
import type { ExecutableToolWithOrigin } from '@kbn/agent-builder-server/runner/tool_manager';
import { dynamicToolUnavailableMessage } from './execute_dynamic_tool';

const schema = lazySchema(() =>
  z.object({
    tool_id: z.string().describe('Identifier of the dynamic tool, as listed in its definition'),
  })
);

/**
 * Returns the definition of one dynamic tool (see `DynamicToolRegistry`): the same `tool_id`,
 * description and `parameters` JSON schema a `<dynamic_tools>` block renders for it. Resolves the
 * exact id: natively bound tools are not looked up, their schemas are in the tool list.
 */
export const createGetDynamicToolSchema = ({
  toolManager,
}: {
  toolManager: ToolManager;
}): ExecutableToolWithOrigin => ({
  id: internalTools.getDynamicToolSchema,
  type: ToolType.builtin,
  origin: ToolOrigin.internal,
  description: `Get the definition of a dynamic tool: its tool_id, description and parameters schema.

Use it before calling a dynamic tool through ${internalTools.executeDynamicTool} when you do not have its parameters schema.`,
  tags: [],
  configuration: {},
  readonly: true,
  experimental: false,
  getSchema: () => schema,
  execute: async ({ toolParams }) => {
    // The provider already validated the shape; this only narrows the type.
    const { tool_id: toolId } = schema.parse(toolParams);

    const tool = toolManager.getDynamicTool(toolId);
    if (!tool) {
      const message = toolManager.getExecutable(toolId)
        ? `Tool '${toolId}' is in your tool list: its schema is in your tool definitions, call it directly.`
        : dynamicToolUnavailableMessage({ toolId, toolManager });
      return { results: [createErrorResult(message)] };
    }

    try {
      return { results: [createOtherResult(await renderDynamicToolDefinition(tool))] };
    } catch (error) {
      return {
        results: [
          createErrorResult(
            `Could not read the schema of dynamic tool '${toolId}': ${error instanceof Error ? error.message : String(error)}`
          ),
        ],
      };
    }
  },
});
