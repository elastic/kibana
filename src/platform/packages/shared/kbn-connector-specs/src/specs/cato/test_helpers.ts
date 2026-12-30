/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Cato } from './cato';
import { DEFAULT_API_URL } from './client';

export const ACCOUNT_ID = '1001';

export const post = jest.fn();
export const ctx = {
  client: { post },
  config: { apiUrl: DEFAULT_API_URL, accountId: ACCOUNT_ID },
  secrets: { authType: 'api_key_header', 'x-api-key': 'unit-test-key' },
  log: { debug: jest.fn(), error: jest.fn(), warn: jest.fn() },
} as unknown as ActionContext;

/** Parses the input like the executor (defaults applied), then runs the handler. */
export const run = (name: string, input: Record<string, unknown>) => {
  const action = Cato.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

/** An HTTP 200 GraphQL answer with data. */
export const ok = (data: unknown) => ({ status: 200, data: { data } });

/** An HTTP 200 GraphQL answer with errors[], as Cato reports auth and validation failures. */
export const gqlError = (message: string, code?: string, data: unknown = null) => ({
  status: 200,
  data: { errors: [{ message, ...(code ? { extensions: { code } } : {}) }], data },
});

/** The GraphQL document and variables of the n-th request. */
export const sent = (index: number) => {
  const [url, body] = post.mock.calls[index];
  return { url, query: body.query as string, variables: body.variables };
};

export const httpError = (status: number) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, statusText: '', data: {}, headers: { 'retry-after': '30' } },
  });

export const resetMocksAroundEachTest = () => {
  beforeEach(() => {
    post.mockReset();
  });
};
