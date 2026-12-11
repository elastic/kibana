/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { CiscoSecureAccess } from './cisco_secure_access';

export const API = 'https://api.au.sse.cisco.com';
export const LISTS_API = `${API}/policies/v2/destinationlists`;

export const mockClient = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  delete: jest.fn(),
};

export const ctx = {
  client: mockClient,
  config: { region: 'australia' },
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

export const run = async (name: string, input: Record<string, unknown>) => {
  const action = CiscoSecureAccess.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

export const parse = (name: string, input: Record<string, unknown>) =>
  CiscoSecureAccess.actions[name].input.safeParse(input);

export const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });

/** A destination list API page: `data`, `meta.total`. */
export const page = (data: unknown[], total: number) => ({
  data: { status: { code: 200, text: 'OK' }, meta: { page: 1, limit: 100, total }, data },
});

beforeEach(() => {
  jest.resetAllMocks();
});
