/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { projectProtocolSpec } from '../protocol_sources';

export const GRAPHQL_ENDPOINT = 'https://api.example.com/graphql';
export const MCP_ENDPOINT = 'https://mcp.example.com/mcp';
export const GRAPHQL_SPEC_URL = 'https://specs.example.com/schema.graphql';
export const MCP_SPEC_URL = 'https://specs.example.com/tools.json';

export const sdl = `
directive @internal on FIELD_DEFINITION

"The queries."
type Query {
  "A board."
  board(id: ID!, filter: BoardFilter): Board @internal
  unused: Unused
}

type Mutation {
  createBoard(name: String!): Board
}

type Subscription {
  boardChanged: Board
}

input BoardFilter {
  state: State
}

enum State {
  OPEN
  CLOSED
}

interface Node {
  id: ID!
}

type Board implements Node {
  id: ID!
  owner: Owner
  state: State
}

union Owner = Person | Team

type Person {
  name: String
}

type Team {
  size: Int
}

type Card implements Node {
  id: ID!
}

type Unused {
  id: ID!
}
`;

export const tools = [
  {
    name: 'search',
    description: 'Searches',
    inputSchema: {
      type: 'object',
      description: 'The arguments',
      required: ['query'],
      properties: {
        query: { type: 'string', description: 'What to find' },
        description: { type: 'string', title: 'A property named description stays' },
        mode: { type: 'string', enum: ['fast', 'full'], default: 'fast' },
      },
    },
    outputSchema: {
      type: 'object',
      required: ['total'],
      properties: {
        total: { type: 'integer' },
        kind: { type: 'string', enum: ['file'] },
      },
    },
    annotations: { readOnlyHint: true, title: 'Search' },
  },
  { name: 'unused', inputSchema: { type: 'object' } },
];

export interface SearchToolDraft {
  inputSchema: {
    required: string[];
    properties: Record<string, Record<string, unknown>>;
  };
  outputSchema: {
    required: string[];
    properties: Record<string, Record<string, unknown>>;
  };
  annotations: { readOnlyHint: boolean };
}

export const graphQLSpec = { format: 'graphql', sdl, endpoints: [GRAPHQL_ENDPOINT] } as const;
export const mcpSpec = { format: 'mcp', tools, endpoints: [MCP_ENDPOINT] } as const;

export const project = (schema: string, names: string[]) =>
  projectProtocolSpec({ format: 'graphql', sdl: schema, endpoints: [GRAPHQL_ENDPOINT] }, names);
