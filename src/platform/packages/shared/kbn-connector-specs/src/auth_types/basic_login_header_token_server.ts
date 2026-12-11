/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosError, AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import type { AuthContext, AuthTypeSpec } from '../connector_spec';
import { getHeaderValue } from '../connector_utils';
import {
  BasicLoginHeaderTokenAuth as BasicLoginHeaderTokenAuthDefinition,
  type BasicLoginHeaderTokenAuthSchema,
} from './basic_login_header_token';
import { configurePemCaTls } from './pem_ca_tls_helpers';

/** Visible ASCII without spaces: an empty or multi-line header value is not a token. */
const TOKEN_PATTERN = /^[\x21-\x7e]+$/;
const MAX_TOKEN_LENGTH = 4096;

const readHeader = (headers: unknown, headerName: string): unknown => {
  if (
    headers &&
    typeof headers === 'object' &&
    'get' in headers &&
    typeof headers.get === 'function'
  ) {
    return (headers as { get: (name: string) => unknown }).get(headerName);
  }
  return getHeaderValue({ headers, headerName });
};

const deleteAuthorizationHeader = (headers: unknown): void => {
  if (!headers || typeof headers !== 'object') {
    return;
  }
  if ('delete' in headers && typeof headers.delete === 'function') {
    (headers as { delete: (name: string) => void }).delete('Authorization');
    return;
  }
  const record = headers as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key.toLowerCase() === 'authorization') {
      delete record[key];
    }
  }
};

/**
 * How long a cached token is reused. Servers this auth type is for issue no expiry with the
 * token (Cisco FMC tokens last 30 minutes), so it is kept for a little less; a token the server
 * ends earlier is dropped on its first 401.
 */
export const BASIC_LOGIN_HEADER_TOKEN_LIFETIME_SEC = 25 * 60;

type HeaderTokenRequestConfig = InternalAxiosRequestConfig & {
  /** Set on the login request itself, so the login does not ask for a token. */
  basicLoginHeaderToken?: 'login';
};

/** The login URL: `loginPath` on the origin of the request, never on another host. */
const loginUrlFor = (loginPath: string, requestUrl: string): string => {
  let origin: string;
  try {
    ({ origin } = new URL(requestUrl));
  } catch {
    throw new Error('The login needs an absolute request URL to find the server to sign in to.');
  }
  const loginUrl = new URL(loginPath, origin);
  if (loginUrl.origin !== origin) {
    throw new Error(`The login path must stay on ${origin}.`);
  }
  return loginUrl.href;
};

const login = async (
  axiosInstance: AxiosInstance,
  secret: BasicLoginHeaderTokenAuthSchema,
  requestUrl: string
): Promise<string> => {
  const loginUrl = loginUrlFor(secret.loginPath, requestUrl);
  try {
    const { headers } = await axiosInstance.post(loginUrl, undefined, {
      auth: { username: secret.username, password: secret.password },
      // A redirect would carry the username and password to wherever it points.
      maxRedirects: 0,
      basicLoginHeaderToken: 'login',
    } as Partial<HeaderTokenRequestConfig>);
    const token = readHeader(headers, secret.tokenHeader);
    if (
      typeof token !== 'string' ||
      token.length > MAX_TOKEN_LENGTH ||
      !TOKEN_PATTERN.test(token)
    ) {
      throw new Error(`The login at ${loginUrl} returned no ${secret.tokenHeader} header.`);
    }
    return token;
  } catch (error) {
    const { config, response } = error as AxiosError;
    // The request config holds the username and password: keep them out of anything that logs it.
    if (config) {
      config.auth = undefined;
      deleteAuthorizationHeader(config.headers);
    }
    const status = response?.status;
    if (status === 401 || status === 403) {
      (error as Error).message =
        `The login at ${loginUrl} was refused (${status}): check the username and password, ` +
        'and that the user may use the REST API.';
    } else if (status !== undefined && status >= 300 && status < 400) {
      (error as Error).message =
        `The login at ${loginUrl} failed: the server answered with a redirect (${status}), ` +
        'which is not followed. Use the address the server answers on as the URL.';
    }
    throw error;
  }
};

/**
 * Username and password exchanged for a token at `loginPath` before the first request of an
 * execution, through the same axios instance (so proxy, TLS and allowed-host settings apply).
 * When `ctx.sessionCache` is present, the token is shared across executions and Kibana nodes,
 * and a 401 drops only the rejected token so the next execution signs in again.
 */
export const BasicLoginHeaderTokenAuth: AuthTypeSpec<BasicLoginHeaderTokenAuthSchema> = {
  ...BasicLoginHeaderTokenAuthDefinition,
  configure: async (
    ctx: AuthContext,
    axiosInstance: AxiosInstance,
    secret: BasicLoginHeaderTokenAuthSchema
  ): Promise<AxiosInstance> => {
    // configurePemCaTls replaces the request interceptors, so it runs before ours are added.
    configurePemCaTls(ctx, axiosInstance, secret);

    const resolveToken = async (requestUrl: string): Promise<string> => {
      const cached = await ctx.sessionCache?.get();
      if (cached) {
        return cached;
      }
      const freshToken = await login(axiosInstance, secret, requestUrl);
      await ctx.sessionCache?.set(freshToken, {
        expiresInSec: BASIC_LOGIN_HEADER_TOKEN_LIFETIME_SEC,
      });
      return freshToken;
    };

    // The token of this execution, shared by parallel requests.
    let token: Promise<string> | undefined;

    axiosInstance.interceptors.request.use(async (config: HeaderTokenRequestConfig) => {
      if (config.basicLoginHeaderToken !== 'login' && config.url) {
        token ??= resolveToken(config.url);
        config.headers.set(secret.tokenHeader, await token);
      }
      return config;
    });

    axiosInstance.interceptors.response.use(undefined, async (error: AxiosError) => {
      const config = error.config as HeaderTokenRequestConfig | undefined;
      if (error.response?.status === 401 && config?.basicLoginHeaderToken !== 'login') {
        const rejected = readHeader(config?.headers, secret.tokenHeader);
        await ctx.sessionCache?.delete(typeof rejected === 'string' ? rejected : undefined);
      }
      return Promise.reject(error);
    });

    return axiosInstance;
  },
};
