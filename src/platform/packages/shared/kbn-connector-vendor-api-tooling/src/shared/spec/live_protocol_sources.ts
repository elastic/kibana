/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getIntrospectionQuery } from 'graphql';
import { isRecord } from '../../emulator/schema/schema_walk';

/** What a POST answered; the transport throws an `HttpStatusError` for an error status. */
export interface PostResponse {
  readonly text: string;
  readonly contentType: string | null;
  /** A response header, such as the `Mcp-Session-Id` a server starts a session with. */
  readonly header: (name: string) => string | null;
}

export type PostJson = (
  url: string,
  headers: Record<string, string>,
  body: unknown
) => Promise<PostResponse>;

/** Posts a form, as an OAuth token endpoint expects; an error status throws `HttpStatusError`. */
export type PostForm = (
  url: string,
  headers: Record<string, string>,
  form: Record<string, string>
) => Promise<PostResponse>;

// A server that pages `tools/list` this far is not one a connector can sensibly call.
const MAX_TOOL_PAGES = 50;
const MCP_PROTOCOL_VERSION = '2025-06-18';
const MCP_HEADERS = { accept: 'application/json, text/event-stream' };

/**
 * Asks a GraphQL server for its schema, with the credential in `headers`, and returns the
 * introspection result as JSON text, which `loadProtocolSpec` reads like a published one.
 */
export const introspectGraphql = async (
  url: string,
  headers: Record<string, string>,
  post: PostJson
): Promise<string> => {
  const { text } = await post(
    url,
    { ...headers, accept: 'application/json' },
    {
      query: getIntrospectionQuery(),
    }
  );
  const body: unknown = JSON.parse(text);
  if (!isRecord(body) || !isRecord(body.data) || !isRecord(body.data.__schema)) {
    const errors = isRecord(body) && Array.isArray(body.errors) ? body.errors : [];
    const [first] = errors;
    const message = isRecord(first) && typeof first.message === 'string' ? first.message : '';
    throw new Error(
      `${url} didn't answer an introspection query with a schema${message && `: ${message}`}`
    );
  }
  return text;
};

// A JSON-RPC message from a body that is JSON, or a server-sent event stream carrying it.
const messageOf = (response: PostResponse, id: number): Record<string, unknown> => {
  const candidates = response.contentType?.includes('text/event-stream')
    ? response.text
        // Events end at a blank line, and one's data may be split over several `data:` lines.
        .split(/(?:\r\n|\r|\n){2}/)
        .map((event) =>
          event
            .split(/\r\n|\r|\n/)
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice('data:'.length))
            .join('\n')
        )
    : [response.text];
  for (const candidate of candidates) {
    try {
      const message: unknown = JSON.parse(candidate);
      if (isRecord(message) && message.id === id) {
        return message;
      }
    } catch {
      // Not a message; keep looking.
    }
  }
  throw new Error(`The MCP server didn't answer request ${id}`);
};

const resultOf = (message: Record<string, unknown>, method: string): Record<string, unknown> => {
  if (isRecord(message.error)) {
    const { message: reason } = message.error;
    throw new Error(
      `The MCP server refused ${method}: ${typeof reason === 'string' ? reason : ''}`
    );
  }
  if (!isRecord(message.result)) {
    throw new Error(`The MCP server answered ${method} without a result`);
  }
  return message.result;
};

/**
 * Starts a session with an MCP server over streamable HTTP, with the credential in `headers`, lists
 * its tools page by page, and returns them as a `tools/list` result in JSON text. The server's
 * tool definitions are taken as they come, as `listTools` of the SDK refuses some real ones.
 */
export const listMcpTools = async (
  url: string,
  headers: Record<string, string>,
  post: PostJson
): Promise<string> => {
  const base = { ...headers, ...MCP_HEADERS };
  let id = 0;
  const initialize = await post(url, base, {
    jsonrpc: '2.0',
    id: ++id,
    method: 'initialize',
    params: {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'kibana-connector-vendor-api', version: '1.0.0' },
    },
  });
  // The server may agree to another version than the one asked for, and refuse requests without it.
  const { protocolVersion } = resultOf(messageOf(initialize, id), 'initialize');
  const sessionId = initialize.header('mcp-session-id');
  const session = {
    ...base,
    'mcp-protocol-version':
      typeof protocolVersion === 'string' ? protocolVersion : MCP_PROTOCOL_VERSION,
    ...(sessionId === null ? {} : { 'mcp-session-id': sessionId }),
  };
  await post(url, session, { jsonrpc: '2.0', method: 'notifications/initialized' });

  const tools: unknown[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_TOOL_PAGES; page++) {
    const response = await post(url, session, {
      jsonrpc: '2.0',
      id: ++id,
      method: 'tools/list',
      params: cursor === undefined ? {} : { cursor },
    });
    const result = resultOf(messageOf(response, id), 'tools/list');
    if (!Array.isArray(result.tools)) {
      throw new Error('The MCP server answered tools/list without a tools array');
    }
    tools.push(...result.tools);
    if (typeof result.nextCursor !== 'string' || result.nextCursor === '') {
      return JSON.stringify({ result: { tools } });
    }
    cursor = result.nextCursor;
  }
  throw new Error(`The MCP server still had tools to list after ${MAX_TOOL_PAGES} pages`);
};
