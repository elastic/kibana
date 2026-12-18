/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import { internalTools, ToolOrigin, ToolResultType, ToolType } from '@kbn/agent-builder-common';
import { isExcludedFromFilestore, isInternalTool } from '@kbn/agent-builder-common/tools';
import type { DynamicTool } from '@kbn/agent-builder-server/runner/tool_manager';
import { createToolManagerMock, type ToolManagerMock } from '../../../../test_utils/runner';
import { createListDynamicTools } from './list_dynamic_tools';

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
  getSchema: jest.fn(() => z.object({ query: z.string() })),
  execute: jest.fn().mockResolvedValue({ results: [] }),
  ...overrides,
});

describe('list_dynamic_tools', () => {
  let toolManager: ToolManagerMock;

  beforeEach(() => {
    toolManager = createToolManagerMock();
  });

  const execute = () =>
    createListDynamicTools({ toolManager }).execute({
      toolParams: {},
      toolCallId: 'call-1',
      source: 'agent',
    });

  it('is a read-only internal tool kept out of the filestore', () => {
    const tool = createListDynamicTools({ toolManager });

    expect(tool.id).toBe(internalTools.listDynamicTools);
    expect(tool.id).toBe('list_dynamic_tools');
    expect(tool.origin).toBe(ToolOrigin.internal);
    expect(tool.readonly).toBe(true);
    expect(isInternalTool(tool.id)).toBe(true);
    expect(isExcludedFromFilestore(tool.id)).toBe(true);
  });

  it('lists the id and description of every dynamic tool, in registry order', async () => {
    toolManager.listDynamicTools.mockReturnValue([
      createDynamicTool({ id: 'platform.core.cases', description: 'Search cases' }),
      createDynamicTool({
        id: 'dashboard.add_panel',
        source: 'attachments',
        description: 'Add a panel',
      }),
    ]);

    const result = await execute();

    expect(result).toEqual({
      results: [
        {
          tool_result_id: expect.any(String),
          type: ToolResultType.other,
          data: {
            tools: [
              { tool_id: 'platform.core.cases', description: 'Search cases' },
              { tool_id: 'dashboard.add_panel', description: 'Add a panel' },
            ],
          },
        },
      ],
    });
  });

  it('lists the description the model sees, not the stored one', async () => {
    toolManager.listDynamicTools.mockReturnValue([
      createDynamicTool({
        description: 'stored description',
        getLlmDescription: ({ description }) => `${description}, as the model reads it`,
      }),
    ]);

    const result = await execute();

    expect(result).toEqual({
      results: [
        {
          tool_result_id: expect.any(String),
          type: ToolResultType.other,
          data: {
            tools: [
              {
                tool_id: 'platform.core.cases',
                description: 'stored description, as the model reads it',
              },
            ],
          },
        },
      ],
    });
  });

  it('does not resolve any schema', async () => {
    const tool = createDynamicTool();
    toolManager.listDynamicTools.mockReturnValue([tool]);

    await execute();

    expect(tool.getSchema).not.toHaveBeenCalled();
  });

  it('returns the same envelope with an empty list, and says how dynamic tools become available', async () => {
    toolManager.listDynamicTools.mockReturnValue([]);

    const result = await execute();

    expect(result).toEqual({
      results: [
        {
          tool_result_id: expect.any(String),
          type: ToolResultType.other,
          data: {
            tools: [],
            message:
              'No dynamic tools are available. Dynamic tools become available when a skill is loaded or an attachment that provides tools is added.',
          },
        },
      ],
    });
  });
});
