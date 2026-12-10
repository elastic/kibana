/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export const escapeEsqlStringLiteral = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

// Chars that cannot be safely interpolated into an ES|QL double-quoted literal
// (NUL/LF/CR/LS/PS). Reject loud rather than risk silent reinterpretation —
// IDs containing them are almost certainly malformed upstream.
const ESQL_INVALID_LITERAL_CHARS = /[\u0000\u000A\u000D\u2028\u2029]/;
export const assertEsqlInterpolatableIds = (ids: string[]): void => {
  if (ids.some((id) => ESQL_INVALID_LITERAL_CHARS.test(id))) {
    throw new Error(
      'Entity ID contains an unsupported control character (NUL/LF/CR/LS/PS) and cannot be safely interpolated into ES|QL'
    );
  }
};
