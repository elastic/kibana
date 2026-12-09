/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { Zscaler } from './zscaler';

export const API = 'https://api.zsapi.net/zia/api/v1';

export const mockClient = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
};

export const ctx = {
  client: mockClient,
  config: { region: 'production' },
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

export const run = async (name: string, input: Record<string, unknown>) => {
  const action = Zscaler.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

export const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });

beforeEach(() => {
  jest.resetAllMocks();
});
