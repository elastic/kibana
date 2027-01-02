/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ContractResponse } from '../contract/types';
import type { Violation } from '../schema/types';
import { JSON_HEADERS } from '../contract/json_headers';

/** A token URL's response, with the OAuth error of a rejected request as a violation. */
export interface TokenExchange {
  readonly response: ContractResponse;
  readonly violations: readonly Violation[];
  /** Where the response has the access token, when the grant moved it from `access_token`. */
  readonly accessTokenPath?: string;
}

export const oauthError = (
  statusCode: number,
  error: string,
  description: string,
  path: readonly string[]
): TokenExchange => ({
  response: {
    statusCode,
    headers: JSON_HEADERS,
    body: { error, error_description: description },
  },
  violations: [{ path, code: error, message: description }],
});

export const issued = (body: Record<string, unknown>): TokenExchange => ({
  response: {
    statusCode: 200,
    headers: { ...JSON_HEADERS, 'cache-control': 'no-store' },
    body,
  },
  violations: [],
});
