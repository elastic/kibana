/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import { internalTools, ToolOrigin, ToolType } from '@kbn/agent-builder-common';
import { createOtherResult } from '@kbn/agent-builder-server';
import { getToolLlmDescription } from '@kbn/agent-builder-genai-utils/langchain';
import type { ToolManager } from '@kbn/agent-builder-server/runner';
import type { ExecutableToolWithOrigin } from '@kbn/agent-builder-server/runner/tool_manager';

const schema = lazySchema(() => z.object({}));

const noDynamicToolsMessage =
  'No dynamic tools are available. Dynamic tools become available when a skill is loaded or an attachment that provides tools is added.';

/**
 * Lists the dynamic tools the run has now (see `DynamicToolRegistry`): the id and the description
 * the model sees for each, without their schemas. Read on every call, so it reflects the tools
 * skills and attachments added or removed since the definitions were last shown.
 */
export const createListDynamicTools = ({
  toolManager,
}: {
  toolManager: ToolManager;
}): ExecutableToolWithOrigin => ({
  id: internalTools.listDynamicTools,
  type: ToolType.builtin,
  origin: ToolOrigin.internal,
  description: `List the dynamic tools available now, with the tool_id and description of each.

Use it to check which dynamic tools you can call through ${internalTools.executeDynamicTool}. Get a tool's parameters schema with ${internalTools.getDynamicToolSchema}.`,
  tags: [],
  configuration: {},
  readonly: true,
  experimental: false,
  getSchema: () => schema,
  execute: async () => {
    const tools = await Promise.all(
      toolManager.listDynamicTools().map(async (tool) => ({
        tool_id: tool.id,
        description: await getToolLlmDescription(tool),
      }))
    );
    return {
      results: [
        createOtherResult(tools.length > 0 ? { tools } : { tools, message: noDynamicToolsMessage }),
      ],
    };
  },
});
