/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { GraphQLSpec } from '../protocols/graphql/graphql_protocol';
import { isGraphQLSpec } from '../protocols/graphql/graphql_protocol';
import type { McpSpec } from '../protocols/mcp/mcp_protocol';
import { isMcpSpec } from '../protocols/mcp/mcp_protocol';
import type { JsonRpcSpec } from '../protocols/jsonrpc/openrpc';
import { isJsonRpcSpec } from '../protocols/jsonrpc/openrpc';

/** A spec of a protocol whose operations go by name: GraphQL, MCP or JSON-RPC. */
export type ProtocolSpec = GraphQLSpec | McpSpec | JsonRpcSpec;

export const isProtocolSpec = (spec: unknown): spec is ProtocolSpec =>
  isGraphQLSpec(spec) || isMcpSpec(spec) || isJsonRpcSpec(spec);
