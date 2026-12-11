/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { CheckPointFirewall } from './check_point_firewall';

export const API = 'https://mgmt.example.com:4434/web_api';
export const SID = 'sid-0001';
export const API_KEY = 'test-api-key';

export const mockClient = { post: jest.fn() };

export const ctx = {
  client: mockClient,
  config: { url: 'https://mgmt.example.com:4434' },
  secrets: { authType: 'api_key_header_with_tls', apiKey: API_KEY },
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

export const run = async (name: string, input: Record<string, unknown>) => {
  const action = CheckPointFirewall.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

export const parse = (name: string, input: Record<string, unknown>) =>
  CheckPointFirewall.actions[name].input.safeParse(input);

/** Queues a successful login followed by the given command replies. */
export const replies = (...data: unknown[]) => {
  mockClient.post.mockResolvedValueOnce({ data: { sid: SID, 'api-server-version': '2.2.1' } });
  for (const item of data) mockClient.post.mockResolvedValueOnce({ data: item });
};

/** The command calls after the login: [url, body] of each. */
export const commandCalls = () =>
  mockClient.post.mock.calls.slice(1).map(([url, body]) => [url, body]);

export const SESSION_HEADERS = { headers: { Authorization: null, 'X-chkp-sid': SID } };

export const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data, headers: {} },
  });

beforeEach(() => {
  jest.resetAllMocks();
});
