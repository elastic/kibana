/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import axios, { AxiosError, AxiosHeaders } from 'axios';
import type { AxiosRequestConfig, AxiosResponse } from 'axios';
import type { ActionContext } from '../../connector_spec';

export const ORIGIN = 'https://ev.example.com';
export const API = `${ORIGIN}/api/v1/50004`;
export const CONFIG = { url: ORIGIN, accountId: '50004' };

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
}

type Responder = (request: Recorded) => unknown;

/**
 * A ctx whose client records each call in `calls` and answers it with `status` and `respond`, or
 * rejects it when `respond` throws.
 */
export const makeCtx = (
  respond: Responder = () => ({}),
  config: Record<string, unknown> = CONFIG,
  status = 200
) => {
  const calls: Recorded[] = [];
  const request = jest.fn(async (requestConfig: AxiosRequestConfig) => {
    const recorded: Recorded = {
      method: String(requestConfig.method),
      url: String(requestConfig.url),
      params: requestConfig.params,
      data: requestConfig.data,
    };
    calls.push(recorded);
    return { status, data: respond(recorded) };
  });
  const ctx = {
    client: { request },
    config,
    secrets: { authType: 'bearer_with_tls', token: 'token' },
    log: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, calls, request };
};

/** The address axios sends for a recorded call, parameters included. */
export const sentUrl = (call: Recorded): URL =>
  new URL(axios.getUri({ url: call.url, params: call.params }));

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
