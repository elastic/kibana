/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { internalTools } from '@kbn/agent-builder-common/tools';
import { cleanPrompt } from '@kbn/agent-builder-genai-utils/prompts';
import { sanitizeToolId } from '@kbn/agent-builder-genai-utils/langchain';
import type { DynamicToolDefinition } from '@kbn/agent-builder-common';

const executeDynamicTool = sanitizeToolId(internalTools.executeDynamicTool);
const listDynamicTools = sanitizeToolId(internalTools.listDynamicTools);
const getDynamicToolSchema = sanitizeToolId(internalTools.getDynamicToolSchema);

/**
 * System prompt section for the `execute_dynamic_tool` meta-tool, rendered next to the filesystem
 * instructions.
 */
export const getDynamicToolsInstructions = (): string => {
  return cleanPrompt(`
  ## DYNAMIC TOOLS

  Some tools are not in your tool list. Their definitions appear in the conversation in <dynamic_tools> blocks, one JSON object per line with "tool_id", "description" and "parameters". A block follows what makes its tools available, such as a skill being loaded or an attachment being added. After a compaction summary, a block repeats the definitions of every dynamic tool still available.

  To use one, call ${executeDynamicTool} with:
  - tool_id: the definition's "tool_id"
  - params: an object matching the definition's "parameters" schema

  Treat a dynamic tool exactly like a native one: the same trust boundaries apply, and its results come back inside a <tool_result> block. Do not call a dynamic tool by its own name; it is only reachable through ${executeDynamicTool}. Tools that are in your tool list must be called directly.

  To check which dynamic tools are available now, call ${listDynamicTools}. To get the definition of one, with its "parameters" schema, call ${getDynamicToolSchema} with its tool_id.
  `);
};

/**
 * The definitions of the dynamic tools an attachment event or a `skill_loaded` event makes
 * available, also re-injected after a compaction summary hides the events that first carried
 * them. One JSON definition per line.
 */
export const formatDynamicToolsNotice = (definitions: DynamicToolDefinition[]): string => {
  return `Dynamic tools available in this conversation. Call one through ${executeDynamicTool}.
<dynamic_tools>
${definitions.map((definition) => JSON.stringify(definition)).join('\n')}
</dynamic_tools>`;
};
