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
import { RecordedFutureConnector } from './recorded_future';

export const API = 'https://api.recordedfuture.com';

export const mockClient = {
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
};

export const ctx = {
  client: mockClient,
  config: {},
  secrets: { authType: 'api_key_header', 'X-RFToken': 'unit-test-token' },
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

/** A connector set up with the Sandbox API key, in the US Sandbox region. */
export const sandboxCtx = {
  ...ctx,
  config: { sandboxRegion: 'us' },
  secrets: { authType: 'bearer', token: 'unit-test-sandbox-key' },
} as unknown as ActionContext;

export const SANDBOX_US = 'https://us-sandbox.recordedfuture.com/api/v0';

export const parse = (name: string, input: unknown) =>
  RecordedFutureConnector.actions[name].input.safeParse(input);

export const runAs = async (
  context: ActionContext,
  name: string,
  input: Record<string, unknown>
) => {
  const action = RecordedFutureConnector.actions[name];
  return action.handler(context, action.input.parse(input));
};

export const run = (name: string, input: Record<string, unknown>) => runAs(ctx, name, input);

/** The full URL, query string included, of the first GET the handler sent. */
export const sentGetUrl = (): string => {
  const [url, config] = mockClient.get.mock.calls[0];
  return axios.getUri({ url, ...config });
};

export const ok = (data: unknown) => ({ status: 200, data, headers: {} });

export const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data, headers: {} },
  });

export interface LeanCase {
  input: unknown;
  valid: boolean;
}

/** Runs the lean schema cases of one action (the happy path and the key input errors). */
export const describeLeanCases = (action: string, cases: LeanCase[]) => {
  describe(`${action} input`, () => {
    it.each(
      cases.map((leanCase) => ({ ...leanCase, verdict: leanCase.valid ? 'accepts' : 'rejects' }))
    )('$verdict $input', ({ input, valid }) => {
      expect(parse(action, input).success).toBe(valid);
    });
  });
};

beforeEach(() => {
  jest.resetAllMocks();
});
