/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { PolySwarm } from './polyswarm';

export const API = 'https://api.polyswarm.network/v3';
export const SHA256 = 'a'.repeat(64);
export const SHA1 = 'b'.repeat(40);
export const MD5 = 'c'.repeat(32);
/** A real-sized PolySwarm id: larger than Number.MAX_SAFE_INTEGER. */
export const BIG_ID = '46961337172843885';
export const UPLOAD_URL =
  'https://s3.us-east-2.amazonaws.com/bucket/key?X-Amz-Signature=secret-signature';

export const mockClient = { request: jest.fn() };

export const ctx = {
  client: mockClient,
  config: { community: 'default' },
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

export const run = async (name: string, input: Record<string, unknown> = {}) => {
  const action = PolySwarm.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

export const parse = (name: string, input: Record<string, unknown>) =>
  PolySwarm.actions[name].input.safeParse(input);

/** The first validation message of an input, or undefined when it is valid. */
export const inputError = (name: string, input: Record<string, unknown>) =>
  parse(name, input).error?.issues[0]?.message;

export const ok = (result: unknown, extra: Record<string, unknown> = {}) => ({
  data: { result, status: 'OK', ...extra },
});

export const httpError = (status: number, data: unknown = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data },
  });

/** The request configs the handler sent, in order. */
export const sent = () => mockClient.request.mock.calls.map(([config]) => config);

beforeEach(() => {
  jest.resetAllMocks();
  (ctx as { config: Record<string, unknown> }).config = { community: 'default' };
});
