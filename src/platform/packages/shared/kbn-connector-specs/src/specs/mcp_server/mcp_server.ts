/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * Generic MCP server connector (v2 prototype).
 *
 * Talks to any remote MCP server over Streamable HTTP through the pooled `ctx.getClient('mcp')`
 * client, so connections are reused across actions instead of connecting per call.
 */

import { i18n } from '@kbn/i18n';
import { z, lazySchema } from '@kbn/zod/v4';
import { UISchemas, type ConnectorSpec } from '../../connector_spec';
import { parseJsonTextFromContentParts } from '../../lib/mcp';

// Kibana caches the listing per connector and user; `refresh` asks the server again.
const ListToolsInputSchema = lazySchema(() =>
  z.object({
    refresh: z
      .boolean()
      .optional()
      .describe('Ask the server again instead of using a listing from the last few minutes.'),
  })
);

export const McpServer: ConnectorSpec = {
  metadata: {
    id: '.mcp_server',
    displayName: 'MCP Server',
    description: i18n.translate('connectorSpecs.mcpServer.metadata.description', {
      defaultMessage: 'Discover and call tools on a remote MCP server',
    }),
    minimumLicense: 'enterprise',
    isTechnicalPreview: true,
    supportedFeatureIds: ['workflows', 'agentBuilder'],
  },

  auth: {
    types: [
      'none',
      'bearer',
      'basic',
      'api_key_header',
      'oauth_client_credentials',
      {
        type: 'oauth_authorization_code',
        // Many servers expect the client credentials in the request body, not a Basic header.
        defaults: { useBasicAuth: false },
        overrides: {
          meta: {
            authorizationUrl: { placeholder: 'https://auth.example.com/oauth/authorize' },
            tokenUrl: { placeholder: 'https://auth.example.com/oauth/token' },
          },
        },
      },
      'custom_headers',
    ],
  },

  schema: lazySchema(() =>
    z.object({
      serverUrl: UISchemas.url()
        .describe('MCP server URL')
        .meta({
          widget: 'text',
          placeholder: 'https://example.com/mcp',
          label: i18n.translate('connectorSpecs.mcpServer.config.serverUrl.label', {
            defaultMessage: 'MCP server URL',
          }),
        }),
    })
  ),

  validateUrls: {
    fields: ['serverUrl'],
  },

  actions: {
    listTools: {
      // Kibana lists the tools itself and hands the selected ones to agents and workflows.
      isTool: false,
      scope: 'read',
      description:
        'List the tools exposed by the MCP server, with their descriptions and input schemas. ' +
        'Use this to discover the available tool names and their arguments.',
      input: ListToolsInputSchema,
      handler: async (ctx) => {
        const mcp = await ctx.getClient('mcp');
        const { tools } = await mcp.listTools();
        return tools;
      },
    },
  },

  // Tool names are discovered from the server and stored in `config.selectedActions`; any
  // selected name is run as an MCP tool call.
  dynamicActions: {
    discoveryAction: 'listTools',
    handler: async (ctx, actionName, input) => {
      const mcp = await ctx.getClient('mcp');
      const result = await mcp.callTool({
        name: actionName,
        arguments: (input ?? {}) as Record<string, unknown>,
      });
      return parseJsonTextFromContentParts(result.content);
    },
  },

  test: {
    description: i18n.translate('connectorSpecs.mcpServer.test.description', {
      defaultMessage: 'Verifies connection to the MCP server by listing its tools.',
    }),
    handler: async (ctx) => {
      const mcp = await ctx.getClient('mcp');
      await mcp.listTools();
      return {};
    },
    enabled: true,
  },
};
