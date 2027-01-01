/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { CapeSandbox } from './cape_sandbox';

export const API = 'https://cape.example.com/apiv2';
export const MD5 = 'd41d8cd98f00b204e9800998ecf8427e';
export const SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

export const mockClient = {
  get: jest.fn(),
  post: jest.fn(),
};

export const ctx = {
  client: mockClient,
  config: { url: 'https://cape.example.com/' },
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

export const run = async (name: string, input: Record<string, unknown>) => {
  const action = CapeSandbox.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

export const parse = (name: string, input: Record<string, unknown>) =>
  CapeSandbox.actions[name].input.safeParse(input);

/** A JSON answer of a CAPE route. */
export const json = (data: unknown, status = 200) => ({
  status,
  data,
  headers: { 'content-type': 'application/json' },
});

/** A file download answer (responseType arraybuffer). */
export const file = (body: Buffer | string, headers: Record<string, string>, status = 200) => ({
  status,
  data: Buffer.from(body),
  headers: { 'content-length': String(Buffer.from(body).byteLength), ...headers },
});

export const htmlPage = (status = 200) => ({
  status,
  data: '<html><body>Error</body></html>',
  headers: { 'content-type': 'text/html; charset=utf-8' },
});

export const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data, headers: {} },
  });

beforeEach(() => {
  jest.resetAllMocks();
});
