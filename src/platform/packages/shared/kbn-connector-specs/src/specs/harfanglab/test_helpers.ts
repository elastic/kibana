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

export const ORIGIN = 'https://edr.example.com:8443';
export const API = `${ORIGIN}/api/data`;
export const AGENT_ID = '11111111-1111-4111-8111-111111111111';
export const GROUP_ID = '22222222-2222-4222-8222-222222222222';
export const JOB_ID = '33333333-3333-4333-8333-333333333333';
/** Has the length of an MD5. */
export const MD5 = '0123456789abcdef'.repeat(2);

/** An axios-shaped error with the status and body on error.response, as the executor sees it. */
export const httpError = (status: number, data?: unknown): AxiosError => {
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
  maxRedirects?: number;
}

type Responder = (request: Recorded) => unknown;

/**
 * A ctx whose client records each call in `calls` and answers it with `respond`, or rejects it when
 * `respond` throws.
 */
export const makeCtx = (
  respond: Responder = () => ({}),
  { url = ORIGIN, apiKey = 'secret' }: { url?: string; apiKey?: string } = {}
) => {
  const calls: Recorded[] = [];
  const request = jest.fn(async (config: AxiosRequestConfig) => {
    const recorded: Recorded = {
      method: String(config.method),
      url: String(config.url),
      params: config.params,
      data: config.data,
      headers: config.headers as Record<string, unknown>,
      maxRedirects: config.maxRedirects,
    };
    calls.push(recorded);
    return { data: respond(recorded) };
  });
  const ctx = {
    client: { request },
    config: { url },
    secrets: { authType: 'api_key_header_with_tls', apiKey },
    log: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  } as unknown as ActionContext;
  return { ctx, calls };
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
