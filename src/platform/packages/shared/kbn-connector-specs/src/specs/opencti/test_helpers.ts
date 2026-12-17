/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Opencti } from './opencti';

export const BASE_URL = 'https://opencti.example.com';
export const GRAPHQL_URL = `${BASE_URL}/graphql`;

export const INDICATOR_ID = '33e85bd2-14e5-4441-8156-a2b13a617b6e';
export const OBSERVABLE_ID = 'ad94a95d-a582-4ba2-b8c5-fc108f5a120b';
export const LABEL_ID = 'e2fb54f4-b94f-4108-8910-5c83d0f82c4f';
export const MARKING_ID = 'd7747e20-d449-417c-bcb6-648cff8841ce';
export const SHA256 = '5708078044029788ac128a0da604860eb498087f4a1289101159805fc996393f';

export const post = jest.fn();

export const ctxFor = (url: string = BASE_URL) =>
  ({
    client: { post },
    config: { url },
    secrets: { authType: 'bearer_with_tls', token: 'unit-test-token' },
    log: { debug: jest.fn(), error: jest.fn(), warn: jest.fn() },
  }) as unknown as ActionContext;

export const ctx = ctxFor();

/** Parses the input like the executor (defaults applied), then runs the handler. */
export const run = (name: string, input: Record<string, unknown>) => {
  const action = Opencti.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

/** An HTTP 200 GraphQL answer with data. */
export const ok = (data: unknown) => ({ status: 200, data: { data } });

/** An HTTP 200 GraphQL answer with errors[], as OpenCTI reports auth and validation failures. */
export const gqlError = (message: string, code?: string) => ({
  status: 200,
  data: { errors: [{ message, ...(code ? { extensions: { code } } : {}) }], data: null },
});

/** A connection page as OpenCTI returns it. */
export const connection = (
  nodes: unknown[],
  pageInfo: { hasNextPage: boolean; endCursor: string; globalCount: number }
) => ({ pageInfo, edges: nodes.map((node) => ({ node })) });

/** The URL, GraphQL document and variables of the n-th request. */
export const sent = (index: number) => {
  const [url, body] = post.mock.calls[index];
  return { url, query: body.query as string, variables: body.variables };
};

export const httpError = (status: number) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, statusText: '', data: {} as unknown, headers: { 'retry-after': '30' } },
  });

export const resetMocksAroundEachTest = () => {
  beforeEach(() => {
    post.mockReset();
  });
};
