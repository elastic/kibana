/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios from 'axios';
import type { ActionContext } from '../../connector_spec';
import { ProofpointTap } from './proofpoint_tap';

export const API = 'https://tap-api-v2.proofpoint.com';

export const mockClient = {
  get: jest.fn(),
  post: jest.fn(),
};

export const ctx = {
  client: mockClient,
  config: {},
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

export const parse = (name: string, input: Record<string, unknown>) =>
  ProofpointTap.actions[name].input.safeParse(input);

export const run = async (name: string, input: Record<string, unknown>) => {
  const action = ProofpointTap.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

/** The exact URL axios sends for the first GET, query string included. */
export const sentGetUrl = (): string => {
  const [url, config] = mockClient.get.mock.calls[0];
  return axios.getUri({ url, ...config });
};

/** The validation messages of a rejected input. */
export const issues = (name: string, input: Record<string, unknown>): string[] => {
  const result = parse(name, input);
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

export const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data, headers: {} },
  });

beforeEach(() => {
  jest.resetAllMocks();
});
