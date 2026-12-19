/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** JSON-RPC method of the MCP request a span describes, as named by the OTel MCP conventions. */
export const MCP_METHOD_NAME_ATTR = 'mcp.method.name';

/** The MCP method that runs a tool. */
export const MCP_TOOL_CALL_METHOD = 'tools/call';

/** `User-Agent` header of the client that made the request. */
export const USER_AGENT_ORIGINAL_ATTR = 'user_agent.original';

/** ID of the API key the caller authenticated with. */
export const API_KEY_ID_ATTR = 'elastic.api_key.id';

/** Name of the API key the caller authenticated with. */
export const API_KEY_NAME_ATTR = 'elastic.api_key.name';

/** Where a tool call came from: an agent, a user, or the MCP server. */
export const TOOL_CALL_SOURCE_ATTR = 'elastic.tool.call.source';

/** Effective tool execution timeout, in milliseconds, when one applies. */
export const TOOL_TIMEOUT_MS_ATTR = 'elastic.tool.timeout_ms';
