/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { F5BigIp } from './f5_big_ip';

export const ORIGIN = 'https://bigip.example.com';
export const TOKEN = 'TOKEN123';
export const HEADERS = { headers: { 'X-F5-Auth-Token': TOKEN } };

export const mockClient = {
  get: jest.fn(),
  post: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn(),
};

export const ctx = {
  client: mockClient,
  config: { url: `${ORIGIN}:443` },
  secrets: { authType: 'basic_with_tls', username: 'soc-user', password: 'secret' },
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

export const run = async (name: string, input: Record<string, unknown>) => {
  const action = F5BigIp.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

export const parses = (name: string, input: Record<string, unknown>) =>
  F5BigIp.actions[name].input.safeParse(input).success;

export const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });

/** The first POST of every action run is the sign-in. */
export const signIn = () =>
  mockClient.post.mockResolvedValueOnce({ data: { token: { token: TOKEN } } });

beforeEach(() => {
  jest.resetAllMocks();
  mockClient.delete.mockResolvedValue({ status: 200 });
});
