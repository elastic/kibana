/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Wiz } from './wiz';

export const API_URL = 'https://api.us1.app.wiz.io/graphql';

export const post = jest.fn();
export const ctx = {
  client: { post },
  config: { apiUrl: API_URL },
  secrets: { authType: 'oauth_client_credentials' },
  log: { debug: jest.fn(), error: jest.fn(), warn: jest.fn() },
} as unknown as ActionContext;

/** Parses the input like the executor (defaults applied), then runs the handler. */
export const run = (name: string, input: Record<string, unknown>) => {
  const action = Wiz.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

export const accepts = (name: string, input: Record<string, unknown>): boolean =>
  Wiz.actions[name].input.safeParse(input).success;

/** An HTTP 200 reply with data. */
export const ok = (data: unknown) => ({ status: 200, data: { data } });

/** An HTTP 200 reply with errors[], as Wiz reports permission and input value failures. */
export const gqlErrors = (messages: string[], data: unknown = null) => ({
  status: 200,
  data: { errors: messages.map((message) => ({ message })), data },
});

/** The only request sent: its document on one line, and its variables as JSON puts them on the wire. */
export const sent = () => {
  expect(post).toHaveBeenCalledTimes(1);
  const [url, body] = post.mock.calls[0];
  const { query, variables } = JSON.parse(JSON.stringify(body));
  return { url, query: query.replace(/\s+/g, ' ').trim() as string, variables };
};

export const page = (nodes: unknown[]) => ({
  nodes,
  pageInfo: { hasNextPage: true, endCursor: 'cursor-2' },
  totalCount: 60,
});
