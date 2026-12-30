/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { PaloAltoScm } from './palo_alto_scm';

export const API = 'https://api.strata.paloaltonetworks.com';
export const OBJECTS = `${API}/config/objects/v1`;
export const SECURITY = `${API}/config/security/v1`;
export const OPERATIONS = `${API}/config/operations/v1`;
export const OBJECT_ID = '0b6b3e5e-8c1e-4b8e-9f3a-2f5d6c7b8a91';
export const GROUP_ID = '7f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f';

export const mockClient = {
  request: jest.fn(),
};

export const ctx = {
  client: mockClient,
  config: {},
  secrets: { authType: 'oauth_client_credentials' },
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

export const ok = (data: unknown) => ({ status: 200, data, headers: {} });

export const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });

/** The axios config of the n-th request. */
export const sent = (index = 0) => mockClient.request.mock.calls[index][0];

export const run = async (name: string, input: Record<string, unknown>) => {
  const action = PaloAltoScm.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

export const parse = (name: string, input: Record<string, unknown>) =>
  PaloAltoScm.actions[name].input.safeParse(input);

/** The first validation message of a refused input. */
export const refusal = (name: string, input: Record<string, unknown>) =>
  parse(name, input).error?.issues[0]?.message;

beforeEach(() => {
  jest.resetAllMocks();
});
