/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ProtocolExchange } from '../protocols/types';
import type { ContractCall } from './emulator_types';

/**
 * The calls a GraphQL, MCP or JSON-RPC exchange records: one per operation it called and per
 * protocol
 * message, or one for the request when it called neither.
 */
export const toProtocolCalls = (
  description: string,
  {
    response,
    operations: called,
    messages = [],
    skipped,
    requestViolations,
    responseViolations = [],
  }: ProtocolExchange
): ContractCall[] => {
  const base = {
    request: description,
    status: response.statusCode,
    requestViolations,
    responseViolations,
  };
  if (called.length === 0 && messages.length === 0) {
    return [
      {
        ...base,
        ...(skipped === undefined
          ? {}
          : {
              ...(skipped.source === undefined ? {} : { source: skipped.source }),
              readOnly: skipped.readOnly,
              ...(skipped.namedTypes === undefined ? {} : { namedTypes: skipped.namedTypes }),
              ...(skipped.namedRootFields === undefined
                ? {}
                : { namedRootFields: skipped.namedRootFields }),
            }),
      },
    ];
  }
  return [
    ...messages.map((message): ContractCall => ({
      ...base,
      operation: message,
      protocolMessage: true,
    })),
    ...called.map(({ name, source, readOnly, namedTypes, namedRootFields }): ContractCall => ({
      ...base,
      operation: name,
      matched: { name, ...(source === undefined ? {} : { source }) },
      readOnly,
      ...(namedTypes === undefined ? {} : { namedTypes }),
      ...(namedRootFields === undefined ? {} : { namedRootFields }),
    })),
  ];
};
