/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ZodObject } from '@kbn/zod/v4';
import type { DynamicToolDefinition } from '@kbn/agent-builder-common';
import { sanitizeToolId } from '@kbn/agent-builder-genai-utils/langchain';
import type { ToolManager } from '@kbn/agent-builder-server/runner';
import { createExecuteDynamicTool } from '../../tools/execute_dynamic_tool';
import { createListDynamicTools } from '../../tools/list_dynamic_tools';
import { createGetDynamicToolSchema } from '../../tools/get_dynamic_tool_schema';
import { formatDynamicToolsNotice, getDynamicToolsInstructions } from './dynamic_tools';

describe('dynamic tools prompt', () => {
  const definitions: DynamicToolDefinition[] = [
    {
      tool_id: 'platform.core.cases',
      description: 'Search cases',
      parameters: { type: 'object', properties: { query: { type: 'string' } } },
    },
    { tool_id: 'inline-1', description: 'Inline tool', parameters: { type: 'object' } },
  ];

  it('formats the notice as one JSON definition per line inside a <dynamic_tools> block', () => {
    const lines = formatDynamicToolsNotice(definitions).split('\n');

    expect(lines[0]).toContain('execute_dynamic_tool');
    expect(lines[1]).toBe('<dynamic_tools>');
    expect(JSON.parse(lines[2])).toEqual(definitions[0]);
    expect(JSON.parse(lines[3])).toEqual(definitions[1]);
    expect(lines[4]).toBe('</dynamic_tools>');
  });

  it('names in the instructions the tag the notice wraps the definitions in', () => {
    const [openingTag] = formatDynamicToolsNotice(definitions).match(/^<\w+>$/m) ?? [];

    expect(openingTag).toBe('<dynamic_tools>');
    expect(getDynamicToolsInstructions()).toContain(openingTag);
  });

  it('names in the instructions the tool to call and each argument of its schema', async () => {
    const executeDynamicTool = createExecuteDynamicTool({ toolManager: {} as ToolManager });
    const schema = (await executeDynamicTool.getSchema()) as ZodObject;
    const argumentNames = Object.keys(schema.shape);
    const instructions = getDynamicToolsInstructions();

    expect(argumentNames).toEqual(['tool_id', 'params']);
    expect(instructions).toContain(`call ${sanitizeToolId(executeDynamicTool.id)} with:`);
    argumentNames.forEach((argumentName) => {
      expect(instructions).toContain(`- ${argumentName}: `);
    });
  });

  it('names in the instructions the tools that list the dynamic tools and get a schema', () => {
    const toolManager = {} as ToolManager;
    const instructions = getDynamicToolsInstructions();

    expect(instructions).toContain(sanitizeToolId(createListDynamicTools({ toolManager }).id));
    expect(instructions).toContain(sanitizeToolId(createGetDynamicToolSchema({ toolManager }).id));
  });
});
