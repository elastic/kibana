/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AxiosError, AxiosHeaders } from 'axios';
import type { AxiosRequestConfig, AxiosResponse } from 'axios';
import type { ActionContext } from '../../connector_spec';
import { clearTokenCache } from './client';

export const ORIGIN = 'https://ftd.example.com';
export const API = `${ORIGIN}/api/fdm/v6`;
export const POLICY_ID = 'c78e66bc-cb57-43fe-bcbf-96b79b3475b3';
export const RULE_ID = '0a1b2c3d-1111-4222-8333-444455556666';
export const OBJECT_ID = '9f8e7d6c-aaaa-4bbb-8ccc-ddddeeeeffff';
export const GROUP_ID = '12345678-90ab-4cde-8f01-23456789abcd';

/** An axios-shaped error with the status and body on error.response, as the executor sees it. */
export const httpError = (status: number, data: unknown = {}): AxiosError => {
  const config = { headers: new AxiosHeaders() } as AxiosRequestConfig;
  const response = {
    status,
    statusText: String(status),
    data,
    headers: {},
    config,
  } as AxiosResponse;
  return new AxiosError(
    `Request failed with status code ${status}`,
    String(status),
    config as never,
    {},
    response
  );
};

export interface Recorded {
  method: string;
  url: string;
  params?: Record<string, unknown>;
  data?: unknown;
  headers?: Record<string, unknown>;
}

type Responder = (request: Recorded) => unknown;

/**
 * A ctx whose client answers the token route with a token and every API call with `respond`.
 * Throwing from `respond` rejects the call. `calls` lists the API calls (not the sign-in).
 */
export const makeCtx = (respond: Responder = () => ({})) => {
  clearTokenCache();
  const calls: Recorded[] = [];
  const tokenCalls: Array<Record<string, unknown>> = [];
  const post = jest.fn(async (url: string, body: Record<string, unknown>) => {
    tokenCalls.push({ url, ...body });
    return {
      data: {
        access_token: `token-${tokenCalls.length}`,
        refresh_token: `refresh-${tokenCalls.length}`,
        expires_in: 1800,
        refresh_expires_in: 2400,
        token_type: 'Bearer',
      },
    };
  });
  const request = jest.fn(async (config: AxiosRequestConfig) => {
    const recorded: Recorded = {
      method: String(config.method),
      url: String(config.url),
      params: config.params,
      data: config.data,
      headers: config.headers as Record<string, unknown>,
    };
    calls.push(recorded);
    return { data: respond(recorded) };
  });
  const ctx = {
    client: { defaults: { auth: { username: 'admin', password: 'pw' } }, post, request },
    config: { url: ORIGIN },
    secrets: { authType: 'basic_with_tls', username: 'admin', password: 'pw' },
    log: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, calls, tokenCalls, post, request };
};

/** Calls an action's handler after parsing its input the way the executor does. */
export const run = async (
  actions: Record<string, { input: unknown; handler: unknown }>,
  name: string,
  ctx: ActionContext,
  input: Record<string, unknown>
) => {
  const action = actions[name] as {
    input: { parse: (value: unknown) => unknown };
    handler: (context: ActionContext, value: unknown) => Promise<Record<string, unknown>>;
  };
  return action.handler(ctx, action.input.parse(input));
};
