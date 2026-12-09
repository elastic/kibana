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

export const ENV_ID = 'abfba8f6-49eb-49f5-a5d9-80ad5c98f9f6';
export const USER_ID = '4f1c3a2e-8d7b-4c6a-9e5f-0a1b2c3d4e5f';
export const GROUP_ID = '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d';
export const DEVICE_ID = '1d2c3b4a-5f6e-4d7c-8b9a-0f1e2d3c4b5a';
export const API = `https://api.pingone.eu/v1/environments/${ENV_ID}`;
export const USER_API = `${API}/users/${USER_ID}`;

export const mockClient = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  delete: jest.fn(),
};

export const ctx = {
  client: mockClient,
  config: { region: 'eu', environmentId: ENV_ID },
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

export const run = async (name: string, input: Record<string, unknown>) => {
  const action = PingOne.actions[name];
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
