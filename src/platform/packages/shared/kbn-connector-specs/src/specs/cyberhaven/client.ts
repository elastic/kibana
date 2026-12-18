/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import type { Method } from 'axios';
import type { ActionContext } from '../../connector_spec';

const TOKEN_PATH = '/v2/auth/token/access';

// Cyberhaven access tokens expire 15 minutes after they are issued; one is reused for 14.
export const ACCESS_TOKEN_TTL_SEC = 14 * 60;

interface Connection {
  apiUrl: string;
  apiKey: string;
}

interface CyberhavenErrorBody {
  errors?: Array<{ message?: unknown }>;
  message?: unknown;
}

interface CyberhavenRequest {
  method: Method;
  path: string;
  data?: unknown;
  params?: Record<string, string>;
}

const getConnection = (ctx: ActionContext): Connection => {
  const apiUrl = String(ctx.config?.apiUrl).replace(/\/+$/, '');
  const apiKey = String(ctx.secrets?.token).trim();
  return { apiUrl, apiKey };
};

const statusOf = (error: unknown): number | undefined =>
  isAxiosError(error) ? error.response?.status : undefined;

/** Returns the first error message in a Cyberhaven reply body, if it has one. */
export const vendorMessage = (data: unknown): string | undefined => {
  const body = (data ?? {}) as CyberhavenErrorBody;
  const messages = [
    ...(Array.isArray(body.errors) ? body.errors.map((error) => error?.message) : []),
    body.message,
  ];
  return messages.find((text): text is string => typeof text === 'string' && text.trim() !== '');
};

/** Rethrows a failed request as `[status] action: Cyberhaven's message`, keeping the HTTP status on the error. */
const rethrowWithStatus = (error: unknown, action: string): never => {
  if (isAxiosError(error) && error.response) {
    const message = vendorMessage(error.response.data) ?? error.message;
    error.message = `[${error.response.status}] ${action}: ${message}`;
  }
  throw error;
};

/**
 * Exchanges the API key for a new access token and stores it in the connector's session cache,
 * which the framework keeps encrypted, per connector, for all executions and Kibana nodes. The
 * framework drops the stored token when the connector is edited, so a new URL or key takes effect
 * at once. Without a session cache (a connector that is not saved yet), nothing is stored.
 */
const exchange = async (
  ctx: ActionContext,
  action: string,
  { apiUrl, apiKey }: Connection
): Promise<string> => {
  let data: ({ access_token?: unknown } & CyberhavenErrorBody) | undefined;
  try {
    ({ data } = await ctx.client.request({
      method: 'POST',
      url: `${apiUrl}${TOKEN_PATH}`,
      data: { refresh_token: apiKey },
      // The exchange needs no authentication: the API key goes in the body. `Authorization: false`
      // sends no Authorization header; without it, the bearer auth type would add the API key as one.
      headers: {
        Authorization: false,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
    }));
  } catch (error) {
    return rethrowWithStatus(error, action);
  }
  const token = data?.access_token;
  if (typeof token !== 'string' || token === '') {
    const detail = vendorMessage(data);
    throw new Error(`${action}: Cyberhaven returned no access token${detail ? `: ${detail}` : ''}`);
  }
  await ctx.sessionCache?.set(token, { expiresInSec: ACCESS_TOKEN_TTL_SEC });
  return token;
};

/** Exchanges the API key (Cyberhaven calls it a refresh token) for a new access token, and stores it. */
export const exchangeApiKey = async (ctx: ActionContext, action: string): Promise<string> =>
  exchange(ctx, action, getConnection(ctx));

/**
 * Sends one request below the API URL with the stored access token, or a newly exchanged one. A
 * failed request is thrown once, without a retry; a 401 or 403 also drops the stored token, unless
 * another execution has replaced it by then.
 */
export const cyberhavenRequest = async <T>(
  ctx: ActionContext,
  action: string,
  { method, path, data, params }: CyberhavenRequest
): Promise<T> => {
  const connection = getConnection(ctx);
  const token = (await ctx.sessionCache?.get()) ?? (await exchange(ctx, action, connection));
  try {
    const response = await ctx.client.request<T>({
      method,
      url: `${connection.apiUrl}${path}`,
      data,
      params,
      headers: { Authorization: `Bearer ${token}` },
    });
    return response.data;
  } catch (error) {
    const status = statusOf(error);
    if (status === 401 || status === 403) {
      await ctx.sessionCache?.delete(token);
    }
    return rethrowWithStatus(error, action);
  }
};
