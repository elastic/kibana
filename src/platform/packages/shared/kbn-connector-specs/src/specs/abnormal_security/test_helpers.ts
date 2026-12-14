/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { AbnormalSecurity } from './abnormal_security';

export const THREAT_ID = '184712ab-6d8b-47b3-89d3-a314efef79e2';
export const ACTION_ID = 'a33a212a-89ff-461f-be34-ea52aff44a67';
export const CAMPAIGN_ID = 'fff51768-c446-34e1-97a8-9802c29c3ebd';
export const API = 'https://api.abnormalplatform.com/v1';
export const REPEAT = { paramsSerializer: { indexes: null } };

export const mockClient = {
  get: jest.fn(),
  post: jest.fn(),
};

export const ctx = {
  client: mockClient,
  config: { region: 'us' },
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

export const run = async (name: string, input: Record<string, unknown>) => {
  const action = AbnormalSecurity.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

export const parse = (name: string, input: Record<string, unknown>) =>
  AbnormalSecurity.actions[name].input.safeParse(input);

export const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });

beforeEach(() => {
  jest.resetAllMocks();
});
