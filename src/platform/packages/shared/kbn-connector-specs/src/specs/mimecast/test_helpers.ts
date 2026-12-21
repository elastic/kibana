/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Mimecast } from './mimecast';

export const API = 'https://api.services.mimecast.com';

export const mockClient = { request: jest.fn() };

export const TOKEN_URL = `${API}/oauth/token`;

export const ctx = {
  client: mockClient,
  config: {},
  secrets: { authType: 'oauth_client_credentials', tokenUrl: TOKEN_URL },
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

export const run = async (name: string, input: Record<string, unknown>) => {
  const action = Mimecast.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

/** The input schema of an action, for the input rule tests. */
export const inputOf = (name: string) => Mimecast.actions[name].input;

/** Resolves the next request with this body. */
export const answer = (data: unknown) => mockClient.request.mockResolvedValueOnce({ data });

/** The request the action sent. */
export const sent = (call = 0) => mockClient.request.mock.calls[call][0];

export const httpError = (
  status: number,
  data: unknown = {},
  headers: Record<string, string> = {}
) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data, headers },
  });

/** A Gateway answer that failed at function level: HTTP 200 with fail[]. */
export const gatewayFail = (code: string, message: string) => ({
  meta: { status: 200 },
  data: [],
  fail: [{ errors: [{ code, message, retryable: false }] }],
});

beforeEach(() => {
  jest.resetAllMocks();
});
