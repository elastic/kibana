/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { buildSchema, graphqlSync, getIntrospectionQuery } from 'graphql';
import { loadProtocolSpec } from './protocol_sources';
import type { PostJson, PostResponse } from './live_protocol_sources';
import { introspectGraphql, listMcpTools } from './live_protocol_sources';

const json = (value: unknown, extra: Partial<PostResponse> = {}): PostResponse => ({
  text: JSON.stringify(value),
  contentType: 'application/json',
  header: () => null,
  ...extra,
});

describe('introspectGraphql', () => {
  const schema = buildSchema('type Query { name: String }');

  it('posts an introspection query with the credential and returns something the loader reads', async () => {
    const post = jest.fn<ReturnType<PostJson>, Parameters<PostJson>>(async (_url, _headers, body) =>
      json(graphqlSync({ schema, source: (body as { query: string }).query }))
    );

    const text = await introspectGraphql(
      'https://api.example.com/graphql',
      { authorization: 'k' },
      post
    );

    expect(post.mock.calls[0][1]).toMatchObject({ authorization: 'k' });
    expect((post.mock.calls[0][2] as { query: string }).query).toBe(getIntrospectionQuery());
    const spec = await loadProtocolSpec({
      url: 'https://api.example.com/graphql',
      fetchText: async () => text,
      format: 'graphql',
      endpoints: ['https://api.example.com/graphql'],
    });
    expect(spec).toMatchObject({ format: 'graphql', sdl: expect.stringContaining('name: String') });
  });

  it('reports a GraphQL error instead of a schema', async () => {
    const post = jest.fn(async () => json({ errors: [{ message: 'Introspection is disabled' }] }));

    await expect(introspectGraphql('https://api.example.com/graphql', {}, post)).rejects.toThrow(
      /Introspection is disabled/
    );
  });
});

describe('listMcpTools', () => {
  const tool = (name: string) => ({ name, inputSchema: { type: 'object' } });

  it('starts a session, lists every page of tools and returns a tools/list result', async () => {
    const calls: Array<{ headers: Record<string, string>; body: any }> = [];
    const post: PostJson = async (_url, headers, body: any) => {
      calls.push({ headers, body });
      switch (body.method) {
        case 'initialize':
          return json(
            { jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-03-26' } },
            { header: (name) => (name === 'mcp-session-id' ? 'session-1' : null) }
          );
        case 'notifications/initialized':
          return json({}, { text: '' });
        default:
          return body.params.cursor === undefined
            ? json({
                jsonrpc: '2.0',
                id: body.id,
                result: { tools: [tool('a')], nextCursor: 'c2' },
              })
            : // The second page arrives as a server-sent event of several data lines.
              {
                text: `event: message\ndata: ${JSON.stringify(
                  { jsonrpc: '2.0', id: body.id, result: { tools: [tool('b')] } },
                  null,
                  1
                ).replaceAll('\n', '\ndata: ')}\n\n`,
                contentType: 'text/event-stream',
                header: () => null,
              };
      }
    };

    const text = await listMcpTools('https://mcp.example.com', { authorization: 'k' }, post);

    expect(JSON.parse(text)).toEqual({ result: { tools: [tool('a'), tool('b')] } });
    expect(calls.map(({ body }) => body.method)).toEqual([
      'initialize',
      'notifications/initialized',
      'tools/list',
      'tools/list',
    ]);
    expect(calls.every(({ headers }) => headers.authorization === 'k')).toBe(true);
    expect(calls[2].headers['mcp-session-id']).toBe('session-1');
    expect(calls[2].headers['mcp-protocol-version']).toBe('2025-03-26');
    const spec = await loadProtocolSpec({
      url: 'https://mcp.example.com',
      fetchText: async () => text,
      format: 'mcp',
      endpoints: ['https://mcp.example.com'],
    });
    expect(spec).toMatchObject({ format: 'mcp', tools: [tool('a'), tool('b')] });
  });

  it('reports a refused request by name', async () => {
    const post: PostJson = async (_url, _headers, body: any) =>
      json({ jsonrpc: '2.0', id: body.id, error: { code: -32600, message: 'No session' } });

    await expect(listMcpTools('https://mcp.example.com', {}, post)).rejects.toThrow(
      /refused initialize: No session/
    );
  });
});
