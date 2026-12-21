/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { internalTools, ToolOrigin, ToolResultType, ToolType } from '@kbn/agent-builder-common';
import { isExcludedFromFilestore, isInternalTool } from '@kbn/agent-builder-common/tools';
import { renderDynamicToolDefinition } from '@kbn/agent-builder-genai-utils/langchain';
import type {
  DynamicTool,
  ExecutableToolWithOrigin,
} from '@kbn/agent-builder-server/runner/tool_manager';
import { createToolManagerMock, type ToolManagerMock } from '../../../../test_utils/runner';
import { createGetDynamicToolSchema } from './get_dynamic_tool_schema';

const createDynamicTool = (overrides: Partial<DynamicTool> = {}): DynamicTool => ({
  id: 'platform.core.cases',
  type: ToolType.builtin,
  origin: ToolOrigin.registry,
  source: 'skills',
  description: 'Search cases',
  tags: [],
  configuration: {},
  readonly: true,
  experimental: false,
  getSchema: () => z.object({ query: z.string(), limit: z.number().optional() }),
  execute: jest.fn().mockResolvedValue({ results: [] }),
  ...overrides,
});

const errorMessages = (result: { results?: Array<{ type: string; data: unknown }> }) =>
  (result.results ?? [])
    .filter((r) => r.type === ToolResultType.error)
    .map((r) => (r.data as { message: string }).message);

describe('get_dynamic_tool_schema', () => {
  let toolManager: ToolManagerMock;
  let dynamicTool: DynamicTool;

  beforeEach(() => {
    toolManager = createToolManagerMock();
    dynamicTool = createDynamicTool();
    toolManager.getDynamicTool.mockImplementation((id) =>
      id === dynamicTool.id ? dynamicTool : undefined
    );
    toolManager.getExecutable.mockImplementation((id) =>
      id === dynamicTool.id ? dynamicTool : undefined
    );
    toolManager.listDynamicTools.mockReturnValue([dynamicTool]);
    toolManager.getToolMeta.mockReturnValue({ origin: undefined, type: undefined });
  });

  const execute = (toolParams: Record<string, unknown>) =>
    createGetDynamicToolSchema({ toolManager }).execute({
      toolParams,
      toolCallId: 'call-1',
      source: 'agent',
    });

  it('is a read-only internal tool kept out of the filestore', () => {
    const tool = createGetDynamicToolSchema({ toolManager });

    expect(tool.id).toBe(internalTools.getDynamicToolSchema);
    expect(tool.id).toBe('get_dynamic_tool_schema');
    expect(tool.origin).toBe(ToolOrigin.internal);
    expect(tool.readonly).toBe(true);
    expect(isInternalTool(tool.id)).toBe(true);
    expect(isExcludedFromFilestore(tool.id)).toBe(true);
  });

  it('requires tool_id', () => {
    const schema = createGetDynamicToolSchema({ toolManager }).getSchema() as z.ZodObject<any>;

    expect(schema.safeParse({ tool_id: 'a' }).success).toBe(true);
    expect(schema.safeParse({}).success).toBe(false);
  });

  it('returns the definition the dynamic tools notice renders for the tool', async () => {
    const result = await execute({ tool_id: dynamicTool.id });

    expect(result).toEqual({
      results: [
        {
          tool_result_id: expect.any(String),
          type: ToolResultType.other,
          data: await renderDynamicToolDefinition(dynamicTool),
        },
      ],
    });
  });

  it('returns an error listing the available dynamic tools for an unknown id', async () => {
    const result = await execute({ tool_id: 'nope' });

    expect(errorMessages(result)).toEqual([
      "Dynamic tool 'nope' is not available. Available dynamic tools: platform.core.cases. If it belongs to a skill, load that skill to make it available.",
    ]);
  });

  it('points a natively bound tool back to the tool list instead of returning its schema', async () => {
    const native: ExecutableToolWithOrigin = createDynamicTool({ id: 'platform.core.search' });
    toolManager.getDynamicTool.mockReturnValue(undefined);
    toolManager.getExecutable.mockImplementation((id) => (id === native.id ? native : undefined));

    const result = await execute({ tool_id: native.id });

    expect(errorMessages(result)).toEqual([
      "Tool 'platform.core.search' is in your tool list: its schema is in your tool definitions, call it directly.",
    ]);
  });

  it('returns a tool error when the schema cannot be rendered', async () => {
    dynamicTool = createDynamicTool({
      getSchema: () => {
        throw new Error('schema source is gone');
      },
    });

    const result = await execute({ tool_id: dynamicTool.id });

    expect(errorMessages(result)).toEqual([
      "Could not read the schema of dynamic tool 'platform.core.cases': schema source is gone",
    ]);
  });
});
