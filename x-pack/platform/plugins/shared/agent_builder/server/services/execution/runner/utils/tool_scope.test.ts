/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { ToolOrigin, ToolType } from '@kbn/agent-builder-common';
import { createMockedExecutableTool } from '../../../../test_utils';
import { createToolManagerMock } from '../../../../test_utils/runner';
import { createToolScope } from './tool_scope';

describe('createToolScope', () => {
  const setup = () => {
    const toolManager = createToolManagerMock();
    const schema = z.object({ query: z.string() });
    const tool = createMockedExecutableTool({
      id: 'platform.search',
      getSchema: () => schema,
      execute: async () => ({ results: [] }),
    });
    toolManager.getExecutable.mockImplementation((toolId) =>
      toolId === tool.id ? tool : undefined
    );
    toolManager.getToolMeta.mockReturnValue({
      origin: ToolOrigin.registry,
      type: ToolType.builtin,
    });
    toolManager.resolveToolId.mockImplementation((toolName) =>
      toolName === 'platform_search' ? tool.id : toolName
    );
    return { toolManager, tool, schema, toolScope: createToolScope({ toolManager }) };
  };

  it('resolves model-facing tool names through the tool manager', () => {
    const { toolScope, toolManager } = setup();
    expect(toolScope.resolveToolId('platform_search')).toBe('platform.search');
    expect(toolManager.resolveToolId).toHaveBeenCalledWith('platform_search');
  });

  it('returns the schema of a tool of the run', async () => {
    const { toolScope, schema } = setup();
    expect(await toolScope.getSchema('platform.search')).toBe(schema);
  });

  it('throws on the schema of an unknown tool', async () => {
    const { toolScope } = setup();
    await expect(toolScope.getSchema('unknown')).rejects.toThrow("tool 'unknown' is not available");
  });

  it('runs a tool of the run as the agent', async () => {
    const { toolScope, tool } = setup();
    await toolScope.execute({ toolId: 'platform.search', toolParams: { query: 'q' } });
    expect(tool.execute).toHaveBeenCalledWith({
      toolParams: { query: 'q' },
      source: 'agent',
      ignoreStorageLimit: true,
    });
  });

  it('refuses to run an unknown tool', async () => {
    const { toolScope } = setup();
    await expect(toolScope.execute({ toolId: 'unknown', toolParams: {} })).rejects.toThrow(
      "tool 'unknown' is not available"
    );
  });

  it('refuses to run an internal tool', async () => {
    const { toolScope, toolManager, tool } = setup();
    toolManager.getToolMeta.mockReturnValue({
      origin: ToolOrigin.internal,
      type: ToolType.builtin,
    });
    await expect(toolScope.execute({ toolId: 'platform.search', toolParams: {} })).rejects.toThrow(
      "tool 'platform.search' can't be called via bash"
    );
    expect(tool.execute).not.toHaveBeenCalled();
  });
});
