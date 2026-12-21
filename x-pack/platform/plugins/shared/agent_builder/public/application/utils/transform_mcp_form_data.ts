/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ToolType, type McpToolDefinition } from '@kbn/agent-builder-common/tools';
import type { CreateToolPayload, UpdateToolPayload } from '../../../common/http_api/tools';
import type { McpToolFormData } from '../components/tools/form/types/tool_form_types';
import { toCreatePayload, toUpdatePayload } from './tool_payload';

export const transformMcpToolToFormData = (tool: McpToolDefinition): McpToolFormData => {
  return {
    toolId: tool.id,
    description: tool.description,
    connectorId: tool.configuration.connector_id,
    mcpToolName: tool.configuration.tool_name,
    includeMetadata: tool.configuration.include_metadata ?? false,
    confirmation_ask_user: tool.confirmation?.askUser ?? 'never',
    labels: tool.tags,
    type: ToolType.mcp,
  };
};

export const transformFormDataToMcpTool = (data: McpToolFormData): McpToolDefinition => {
  return {
    id: data.toolId,
    description: data.description,
    readonly: false,
    experimental: false,
    configuration: {
      connector_id: data.connectorId,
      tool_name: data.mcpToolName,
      include_metadata: data.includeMetadata,
    },
    tags: data.labels,
    type: ToolType.mcp,
    ...(data.confirmation_ask_user
      ? { confirmation: { askUser: data.confirmation_ask_user } }
      : {}),
  };
};

// Form data → Create API payload
export const transformMcpFormDataForCreate = (data: McpToolFormData): CreateToolPayload => {
  return toCreatePayload(transformFormDataToMcpTool(data));
};

// Form data → Update API payload
export const transformMcpFormDataForUpdate = (data: McpToolFormData): UpdateToolPayload => {
  return toUpdatePayload(transformFormDataToMcpTool(data));
};
