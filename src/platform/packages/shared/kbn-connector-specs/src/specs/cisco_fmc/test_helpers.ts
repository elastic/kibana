/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { CiscoFmc } from './cisco_fmc';

export const ORIGIN = 'https://fmc.example.com';
export const DOMAIN = 'e276abec-e0f2-11e3-8169-6d9ed49b625f';
export const OTHER_DOMAIN = '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d';
export const API = `${ORIGIN}/api/fmc_config/v1/domain/${DOMAIN}`;
export const GROUP_ID = '005056B9-1A2B-0ed3-0000-004294967346';
export const OBJECT_ID = '005056B9-1A2B-0ed3-0000-004294967999';
export const DEVICE_ID = '1d2c3b4a-5f6e-4d7c-8b9a-0f1e2d3c4b5a';
export const POLICY_ID = '005056B9-1A2B-0ed3-0000-004294967111';

export const mockClient = {
  get: jest.fn(),
  request: jest.fn(),
};

export const ctx = {
  client: mockClient,
  config: { url: ORIGIN },
  secrets: {
    authType: 'basic_login_header_token',
    username: 'api-user',
    password: 'api-password',
  },
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

/** The /info/domain answer: the domains of the FMC user. */
export const domainsResponse = (
  items: Array<{ uuid: string; name: string }> = [
    { uuid: DOMAIN, name: 'Global' },
    { uuid: OTHER_DOMAIN, name: 'Global/Branch' },
  ]
) => ({
  status: 200,
  data: { items: items.map((item) => ({ ...item, type: 'Domain' })) },
  headers: {},
});

export const ok = (data: unknown) => ({ status: 200, data, headers: {} });

export const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });

/** The config of the n-th API request (the domain lookup goes through get, not request). */
export const sent = (index = 0) => mockClient.request.mock.calls[index][0];

export const run = async (name: string, input: Record<string, unknown>) => {
  const action = CiscoFmc.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

export const parse = (name: string, input: Record<string, unknown>) =>
  CiscoFmc.actions[name].input.safeParse(input);

beforeEach(() => {
  jest.resetAllMocks();
  mockClient.get.mockResolvedValue(domainsResponse());
});
