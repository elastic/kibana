/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { FetchLike } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { loggerMock } from '@kbn/logging-mocks';
import { McpClient } from './client';

const inputSchema = { type: 'object', properties: {} } as const;

// As GitHub's MCP server lists them: tools whose result can be null declare it in the root type.
const TOOLS = [
  {
    name: 'list_commits',
    inputSchema,
    outputSchema: { type: ['null', 'array'], items: { type: 'object' } },
  },
  {
    name: 'get_file_contents',
    inputSchema,
    outputSchema: { oneOf: [{ type: 'null' }, { type: 'array' }, { type: 'object' }] },
  },
  {
    name: 'get_me',
    inputSchema,
    outputSchema: { type: 'object', properties: { login: { type: 'string' } } },
  },
  {
    name: 'get_team',
    inputSchema,
    outputSchema: { type: 'object', properties: { slug: { type: 'string' } } },
  },
] as unknown as Tool[];

// Answers each request with a fresh stateless server, as a JSON response.
const serverFetch: FetchLike = async (url, init) => {
  const server = new Server(
    { name: 'github-like', version: '1.0.0' },
    { capabilities: { tools: {} } }
  );
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => ({
    content: [{ type: 'text', text: `${params.name} result` }],
    ...(params.name === 'get_me' ? { structuredContent: { login: 'octocat' } } : {}),
  }));
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(new Request(url, init));
};

describe('McpClient with tools whose outputSchema the MCP SDK rejects', () => {
  const logger = loggerMock.create();
  const client = new McpClient(
    logger,
    { name: 'test-client', version: '1.0.0', url: 'https://mcp.example.com/mcp' },
    { fetch: serverFetch }
  );

  beforeAll(async () => {
    await client.connect();
  });

  afterAll(async () => {
    await client.disconnect();
  });

  it('lists every tool', async () => {
    const { tools } = await client.listTools();

    expect(tools.map(({ name }) => name)).toEqual([
      'list_commits',
      'get_file_contents',
      'get_me',
      'get_team',
    ]);
    expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('tool list_commits '));
    expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('tool get_file_contents '));
    expect(logger.debug).not.toHaveBeenCalledWith(expect.stringContaining('tool get_me '));
  });

  it('calls a tool listed without its outputSchema, whose result has no structuredContent', async () => {
    await client.listTools();

    expect(await client.callTool({ name: 'list_commits', arguments: {} })).toEqual({
      content: [{ type: 'text', text: 'list_commits result' }],
    });
  });

  it('still validates results of tools whose outputSchema the SDK accepts', async () => {
    await client.listTools();

    await expect(client.callTool({ name: 'get_me', arguments: {} })).resolves.toEqual({
      content: [{ type: 'text', text: 'get_me result' }],
    });
    await expect(client.callTool({ name: 'get_team', arguments: {} })).rejects.toThrow(
      /structured content/
    );
  });
});
