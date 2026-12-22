/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { ActionContext } from '../../connector_spec';
import { TenableVm } from './tenable_vm';

export const API = 'https://cloud.tenable.com';
export const ASSET_ID = 'c712813b-ce97-4d48-b9f2-b51bfa636dd7';
export const TAG_ID = '173c3f3c-cb25-4f35-97e8-26b83f50c38d';
export const EXPORT_UUID = 'fb9d8fe1-3f4b-4f3e-9b8a-2a3c4d5e6f70';

export const mockClient = { request: jest.fn() };

export const ctx = {
  client: mockClient,
  config: {},
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

export const run = async (name: string, input: Record<string, unknown>) => {
  const action = TenableVm.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

export const parses = (name: string, input: unknown): boolean =>
  TenableVm.actions[name].input.safeParse(input).success;

/** The request config of the n-th call to the client. */
export const sent = (call = 0) => mockClient.request.mock.calls[call][0];

export const httpError = (status: number, data: unknown = {}, headers = {}) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    isAxiosError: true,
    response: { status, data, headers },
  });

beforeEach(() => {
  jest.resetAllMocks();
});
