/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolOrigin } from '@kbn/agent-builder-common';
import type { ToolManager, ToolScope } from '@kbn/agent-builder-server/runner';

/**
 * Creates the {@link ToolScope} of an agent run: the tools of its tool manager, minus internal
 * tools.
 */
export const createToolScope = ({ toolManager }: { toolManager: ToolManager }): ToolScope => ({
  resolveToolId: (toolName) => toolManager.resolveToolId(toolName),
  getSchema: async (toolId) => {
    const tool = toolManager.getExecutable(toolId);
    if (!tool) {
      throw new Error(`tool '${toolId}' is not available`);
    }
    return tool.getSchema();
  },
  execute: async ({ toolId, toolParams }) => {
    const tool = toolManager.getExecutable(toolId);
    if (!tool) {
      throw new Error(`tool '${toolId}' is not available`);
    }
    const { origin } = toolManager.getToolMeta(toolId);
    if (origin === ToolOrigin.internal) {
      throw new Error(`tool '${toolId}' can't be called via bash`);
    }
    // the results go to the calling tool, which the run context does not show for these tools
    return tool.execute({ toolParams, source: 'agent', ignoreStorageLimit: true });
  },
});
