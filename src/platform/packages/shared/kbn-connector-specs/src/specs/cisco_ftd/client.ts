/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { isAxiosError } from 'axios';
import type { ActionContext } from '../../connector_spec';

/** Device Manager REST API version the connector is written against. */
export const API_PREFIX = '/api/fdm/v6';

/** Renew a token this long before the device says it expires. */
const RENEW_MARGIN_MS = 60_000;

interface TokenPair {
  accessToken: string;
  refreshToken?: string;
  accessExpiresAt: number;
  refreshExpiresAt: number;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in: number;
  refresh_expires_in: number;
}

/** Signed-in sessions per device address and account; tokens only, never the password. */
const tokenCache = new Map<string, TokenPair>();

/** Clears every cached token (tests). */
export const clearTokenCache = (): void => tokenCache.clear();

export const clock = { now: () => Date.now() };

/** The device origin from the connector config; the connector adds the API path. */
export const getOrigin = (ctx: ActionContext): string => {
  const { url } = ctx.config as { url: string };
  return new URL(url).origin;
};

const credentials = (ctx: ActionContext): { username: string; password: string } => {
  const { username, password } = (ctx.secrets ?? {}) as Record<string, unknown>;
  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    throw new Error('The Cisco FTD connector needs a Device Manager username and password.');
  }
  return { username, password };
};

const cacheKey = async (origin: string, username: string, password: string): Promise<string> => {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${origin}\n${username}\n${password}`)
  );
  return Buffer.from(digest).toString('hex');
};

const requestToken = async (
  ctx: ActionContext,
  origin: string,
  body: Record<string, string>
): Promise<TokenPair> => {
  const now = clock.now();
  const { data } = await ctx.client.post<TokenResponse>(`${origin}${API_PREFIX}/fdm/token`, body, {
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  });
  if (!data?.access_token) {
    throw new Error('The Cisco FTD device answered the sign-in without an access token.');
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    accessExpiresAt: now + data.expires_in * 1000,
    refreshExpiresAt: now + data.refresh_expires_in * 1000,
  };
};

/**
 * Adds the device's own error text to a failed request, keeping its status and response: the
 * messages[].description values of a wrapped error body, else the body as the device sent it.
 */
const withDeviceMessage = (error: unknown): unknown => {
  const data: unknown = isAxiosError(error) ? error.response?.data : undefined;
  if (!(error instanceof Error) || data === undefined || data === null || data === '') {
    return error;
  }
  const messages =
    typeof data === 'object'
      ? (data as { error?: { messages?: Array<{ description?: unknown }> } }).error?.messages
      : undefined;
  const text = Array.isArray(messages)
    ? messages
        .map((message) => message?.description)
        .filter((description) => typeof description === 'string' && description)
        .join('; ')
    : typeof data === 'string'
      ? data
      : JSON.stringify(data);
  if (text && text !== '{}') {
    error.message = `${error.message}: ${text.slice(0, 500)}`;
  }
  return error;
};

const signIn = async (ctx: ActionContext, origin: string, key: string): Promise<TokenPair> => {
  const { username, password } = credentials(ctx);
  const cached = tokenCache.get(key);
  const now = clock.now();
  if (cached && cached.accessExpiresAt - RENEW_MARGIN_MS > now) {
    return cached;
  }
  tokenCache.delete(key);
  if (cached?.refreshToken && cached.refreshExpiresAt - RENEW_MARGIN_MS > now) {
    try {
      const renewed = await requestToken(ctx, origin, {
        grant_type: 'refresh_token',
        refresh_token: cached.refreshToken,
      });
      tokenCache.set(key, renewed);
      return renewed;
    } catch {
      // A refused refresh token falls back to the password grant below.
    }
  }
  try {
    const pair = await requestToken(ctx, origin, { grant_type: 'password', username, password });
    tokenCache.set(key, pair);
    return pair;
  } catch (error) {
    throw withDeviceMessage(error);
  }
};

export interface FtdRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  params?: Record<string, string | number | boolean | undefined>;
  data?: unknown;
}

/**
 * Sends one Device Manager API request with a bearer token. The stored username and password
 * are used only to sign in; a 401 renews the token once and re-sends the request once.
 */
export const ftdRequest = async <T = unknown>(
  ctx: ActionContext,
  request: FtdRequest
): Promise<T> => {
  const origin = getOrigin(ctx);
  const { username, password } = credentials(ctx);
  const key = await cacheKey(origin, username, password);
  // The token, not Basic auth, authenticates API calls.
  delete ctx.client.defaults.auth;

  const send = async (accessToken: string) => {
    try {
      const response = await ctx.client.request<T>({
        method: request.method,
        url: `${origin}${API_PREFIX}${request.path}`,
        params: request.params,
        data: request.data,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${accessToken}`,
          ...(request.data !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
      });
      return response.data;
    } catch (error) {
      throw withDeviceMessage(error);
    }
  };

  const { accessToken } = await signIn(ctx, origin, key);
  try {
    return await send(accessToken);
  } catch (error) {
    if (!isAxiosError(error) || error.response?.status !== 401) {
      throw error;
    }
    tokenCache.delete(key);
    const renewed = await signIn(ctx, origin, key);
    try {
      return await send(renewed.accessToken);
    } catch (retryError) {
      if (isAxiosError(retryError) && retryError.response?.status === 401) {
        tokenCache.delete(key);
      }
      throw retryError;
    }
  }
};

/** Adds what a composite action already changed to the error, keeping its status and response. */
export const withContext = (error: unknown, context: string): never => {
  if (error instanceof Error) {
    error.message = `${context} ${error.message}`;
  }
  throw error;
};

/** Device list response: one page of items and the device's paging object. */
export interface FtdPage<T = Record<string, unknown>> {
  items?: T[];
  paging?: { next?: string[]; prev?: string[]; limit?: number; offset?: number; count?: number };
}

/** Query parameters of a list call; unset values are left out. */
export const listParams = (input: {
  offset?: number;
  limit?: number;
  filter?: string;
}): Record<string, string | number | undefined> => ({
  offset: input.offset,
  limit: input.limit,
  filter: input.filter,
});
