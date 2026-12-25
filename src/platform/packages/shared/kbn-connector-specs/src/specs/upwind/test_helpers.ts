/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Upwind } from './upwind';

export const ORIGIN = 'https://api.eu.upwind.io';
export const ORG = 'org_unit01';
export const V1 = `${ORIGIN}/v1/organizations/${ORG}`;
export const V2 = `${ORIGIN}/v2/organizations/${ORG}`;
export const SHA1_A = 'da39a3ee5e6b4b0d3255bfef95601890afd80709';
export const SHA1_B = '2fd4e1c67a2d28fced849ee1bb76e7391b93eb12';

export const request = jest.fn();
export const ctx = {
  client: { request },
  config: { organizationId: ORG },
  secrets: { authType: 'oauth_client_credentials', audience: ORIGIN },
  log: { debug: jest.fn(), error: jest.fn(), warn: jest.fn() },
} as unknown as ActionContext;

export const ctxWithConfig = (config: Record<string, unknown>): ActionContext =>
  ({ ...ctx, config }) as unknown as ActionContext;

export const run = (name: string, input: Record<string, unknown>, context = ctx) => {
  const action = Upwind.actions[name];
  return action.handler(context, action.input.parse(input));
};

export const parseInput = (name: string, input: unknown) =>
  Upwind.actions[name].input.safeParse(input);

export const ok = (data: unknown, headers: Record<string, string> = {}, status = 200) => ({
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
    config: { headers: { Authorization: 'Bearer unit-test-token' } },
    response: { status, statusText: '', data, headers },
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

/** The request config of one call to the client. */
export const sent = (call = 0) => request.mock.calls[call][0];
