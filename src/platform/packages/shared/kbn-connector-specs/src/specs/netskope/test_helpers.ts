/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Netskope } from './netskope';

export const TENANT = 'https://acme.goskope.com';
const TOKEN = 'test-token-value';

export const mockClient = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
};

export const ctx = {
  client: mockClient,
  config: { tenantUrl: `${TENANT}/` },
  secrets: { authType: 'api_key_header', 'Netskope-Api-Token': TOKEN },
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

export const parse = (name: string, input: Record<string, unknown>) =>
  Netskope.actions[name].input.safeParse(input);

export const run = async (name: string, input: Record<string, unknown>) => {
  const action = Netskope.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

/** An error shaped like the one the Actions HTTP client throws (status on error.response). */
export const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data, headers: {} },
  });

beforeEach(() => {
  jest.resetAllMocks();
});
