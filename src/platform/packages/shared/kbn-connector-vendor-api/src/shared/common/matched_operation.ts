/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractCall } from '../../emulator/fetch/emulator_types';
import { toOperationKey } from '../../emulator/contract/operation_schemas';

/** An operation as the vendor API manifest records it. */
export interface MatchedOperation {
  readonly source?: string;
  /** Lowercase: an HTTP method, or for GraphQL the operation type (`query`, `mutation`). */
  readonly method: string;
  /** The path template, or for GraphQL the root field. */
  readonly path: string;
}

/** `v1 GET /items/{id}`: an operation as messages name it, with its source when it has one. */
export const operationLabel = ({ source, method, path }: MatchedOperation): string =>
  `${source === undefined ? '' : `${source} `}${toOperationKey({ method, path })}`;

/** The operation an `operationLabel` names, its method lowercase; `undefined` for other text. */
export const operationOfLabel = (label: string): MatchedOperation | undefined => {
  const parts = label.split(' ');
  if (parts.length < 2 || parts.length > 3) {
    return undefined;
  }
  const [method, path] = parts.slice(-2);
  return {
    ...(parts.length === 3 ? { source: parts[0] } : {}),
    method: method.toLowerCase(),
    path,
  };
};

/**
 * Whether two operations are the same, by method in any case and path template. A side without a
 * source matches the operation in every source.
 */
export const sameOperation = (a: MatchedOperation, b: MatchedOperation): boolean =>
  a.method.toLowerCase() === b.method.toLowerCase() &&
  a.path === b.path &&
  (a.source === undefined || b.source === undefined || a.source === b.source);

// The emulator names a GraphQL call by the operation type and root field it selects.
const GRAPHQL_OPERATION = /^(query|mutation) (\S+)$/;

/** Whether an operation is a GraphQL root field rather than an HTTP operation. */
export const isGraphQLOperation = ({ method }: Pick<MatchedOperation, 'method'>): boolean =>
  method === 'query' || method === 'mutation';

/**
 * The root field a named GraphQL operation calls (`query boards`), whose operation type stands in
 * for the method and whose root field for the path. Other named operations (MCP tools) have none.
 */
export const graphQLRootFieldOf = (name: string): Omit<MatchedOperation, 'source'> | undefined => {
  const [, type, field] = name.match(GRAPHQL_OPERATION) ?? [];
  return type && field ? { method: type, path: field } : undefined;
};

/**
 * The operation a call matched: an OpenAPI operation, or a GraphQL root field, whose operation
 * type stands in for the method and whose name for the path. Other named operations (MCP tools)
 * have none.
 */
export const matchedOperationOf = (
  matched: ContractCall['matched']
): MatchedOperation | undefined => {
  if (matched === undefined) {
    return undefined;
  }
  if ('method' in matched) {
    return { source: matched.source, method: matched.method, path: matched.path };
  }
  const rootField = graphQLRootFieldOf(matched.name);
  return rootField ? { source: matched.source, ...rootField } : undefined;
};
