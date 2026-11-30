/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { PingOne } from './pingone';

export const ORIGIN = 'https://api.pingone.eu';
export const ENV_ID = 'abfba8f6-49eb-49f5-a5d9-80ad5c98f9f6';
export const USER_ID = '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f';
export const OTHER_USER_ID = '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b';
export const GROUP_ID = '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d';
export const DEVICE_ID = '1d2c3b4a-5f6e-4d7c-8b9a-0f1e2d3c4b5a';
export const API = `${ORIGIN}/v1/environments/${ENV_ID}`;
export const USER_API = `${API}/users/${USER_ID}`;

export const request = jest.fn();
export const ctx = {
  client: { request, defaults: {} },
  config: { apiUrl: ORIGIN, environmentId: ENV_ID },
  secrets: {
    authType: 'oauth_client_credentials',
    tokenUrl: `https://auth.pingone.eu/${ENV_ID}/as/token`,
    clientId: 'unit-test-client',
    clientSecret: 'unit-test-secret',
  },
  log: { debug: jest.fn(), error: jest.fn(), warn: jest.fn() },
} as unknown as ActionContext;

/** A context whose client carries the configured {{kib}} response timeout (`xpack.actions.responseTimeout`). */
export const ctxWithConfiguredTimeout = (timeoutMs: number): ActionContext =>
  ({ ...ctx, client: { request, defaults: { timeout: timeoutMs } } } as unknown as ActionContext);

export const ctxWithConfig = (config: Record<string, unknown>): ActionContext =>
  ({ ...ctx, config: { ...(ctx.config ?? {}), ...config } } as unknown as ActionContext);

export const run = (name: string, input: Record<string, unknown>, context = ctx) => {
  const action = PingOne.actions[name];
  return action.handler(context, action.input.parse(input));
};

export const parseInput = (name: string, input: Record<string, unknown>) =>
  PingOne.actions[name].input.safeParse(input);

export const ok = (data: unknown, status = 200, headers: Record<string, string> = {}) => ({
  status,
  data,
  headers,
});

export const httpError = (
  status: number,
  data: unknown = {},
  headers: Record<string, string> = {}
) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, statusText: '', data, headers },
  });

/** PingOne's error envelope. */
export const vendorError = (code: string, message: string, detailCode?: string) => ({
  id: 'b0a1c2d3-0000-4000-8000-000000000000',
  code,
  message,
  ...(detailCode ? { details: [{ code: detailCode, message: `${detailCode} detail` }] } : {}),
});

/** Resets the request mock before each test. */
export const resetMocksAroundEachTest = () => {
  beforeEach(() => {
    request.mockReset();
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });
};

/** The config of the request sent at position `call`. */
export const sent = (call = 0) => request.mock.calls[call][0];

/** A copy of a PingOne object without its HAL `_links`, as the actions return it. */
export const dropLinks = (item: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(item).filter(([key]) => key !== '_links'));
