/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AxiosError } from 'axios';
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { ThreatConnect } from './threatconnect';

export const API = 'https://tc.example.com/api/v3';
export const IND_ID = 2251799875076274;
export const CASE_ID = 2251799813685300;
export const REPEAT = { paramsSerializer: { indexes: null } };

export const mockClient = { request: jest.fn() };

export const ctx = {
  client: mockClient,
  config: { url: 'https://tc.example.com/some/path' },
  log: { debug: jest.fn(), error: jest.fn() },
} as unknown as ActionContext;

export const run = async (name: string, input: Record<string, unknown>) => {
  const action = ThreatConnect.actions[name];
  return action.handler(ctx, action.input.parse(input));
};

export const parse = (name: string, input: Record<string, unknown>) =>
  ThreatConnect.actions[name].input.safeParse(input);

/** The single request the last action sent. */
export const sent = () => {
  expect(mockClient.request).toHaveBeenCalledTimes(1);
  return mockClient.request.mock.calls[0][0];
};

export const ok = (data: unknown) => mockClient.request.mockResolvedValueOnce({ data });

export const httpError = (status: number, data: unknown) =>
  new AxiosError(
    `Request failed with status code ${status}`,
    'ERR_BAD_REQUEST',
    undefined,
    undefined,
    { status, data, headers: {}, config: {} as InternalAxiosRequestConfig } as AxiosResponse
  );

beforeEach(() => {
  jest.resetAllMocks();
});
