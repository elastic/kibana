/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractOperation, LocatedSchema } from './operation';

/** Formats an operation as `METHOD /path`: the key fixtures and recordings match on, and how messages name it. */
export const toOperationKey = ({
  method,
  path,
}: {
  readonly method: string;
  readonly path: string;
}): string => `${method.toUpperCase()} ${path}`;

/** Lists the parameter, body and response schemas of an operation. */
export const getOperationSchemas = ({
  parameters,
  requestBody,
  responses,
}: ContractOperation): LocatedSchema[] => [
  ...parameters.flatMap(({ in: location, name, schema }) =>
    schema ? [{ kind: 'parameter' as const, location: `${location}.${name}`, schema }] : []
  ),
  ...(requestBody?.contents ?? []).flatMap(({ mediaType, schema }) =>
    schema ? [{ kind: 'request' as const, location: `request body ${mediaType}`, schema }] : []
  ),
  ...responses.flatMap(({ code, contents, headers }) => [
    ...contents.flatMap(({ mediaType, schema }) =>
      schema
        ? [{ kind: 'response' as const, location: `response ${code} ${mediaType}`, schema }]
        : []
    ),
    ...headers.flatMap(({ name, schema }) =>
      schema
        ? [{ kind: 'response' as const, location: `response ${code} header ${name}`, schema }]
        : []
    ),
  ]),
];
