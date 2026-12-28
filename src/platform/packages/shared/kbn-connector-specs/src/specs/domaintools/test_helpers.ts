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
import { DomainToolsConnector } from './domaintools';

export const API = 'https://api.domaintools.com';

export const mockClient = {
  get: jest.fn(),
  post: jest.fn(),
  patch: jest.fn(),
};

export const ctx = {
  client: mockClient,
  config: {},
  secrets: { authType: 'api_key_header', 'X-Api-Key': 'unit-test-key' },
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

export const parse = (name: string, input: unknown) =>
  DomainToolsConnector.actions[name].input.safeParse(input);

export const run = async (name: string, input: Record<string, unknown>) => {
  const action = DomainToolsConnector.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

/** The full URL, query string included, of the first GET the handler sent. */
export const sentGetUrl = (): string => {
  const [url, config] = mockClient.get.mock.calls[0];
  return axios.getUri({ url, ...config });
};

export const ok = (data: unknown, status = 200) => ({ status, data, headers: {} });

export const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data, headers: {} },
  });

/** A valid domain name of the given length (196 to 259 characters). */
export const domainOfLength = (length: number) =>
  `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(length - 196)}.com`;

beforeEach(() => {
  jest.resetAllMocks();
});
