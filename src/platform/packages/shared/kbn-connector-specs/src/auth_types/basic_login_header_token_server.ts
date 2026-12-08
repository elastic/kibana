/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { AxiosHeaders } from 'axios';
import type { AxiosError, AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import type { AuthContext, AuthTypeSpec } from '../connector_spec';
import {
  BasicLoginHeaderTokenAuth as BasicLoginHeaderTokenAuthDefinition,
  type BasicLoginHeaderTokenAuthSchema,
} from './basic_login_header_token';
import { configurePemCaTls } from './pem_ca_tls_helpers';

/** Visible ASCII without spaces: an empty or multi-line header value is not a token. */
const TOKEN_PATTERN = /^[\x21-\x7e]+$/;
const MAX_TOKEN_LENGTH = 4096;

type HeaderTokenRequestConfig = InternalAxiosRequestConfig & {
  /** Set on the login request itself, and on the one repeat after a rejected token. */
  basicLoginHeaderToken?: 'login' | 'repeat';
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
    const token = AxiosHeaders.from(headers as AxiosHeaders).get(secret.tokenHeader);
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
    if (config) config.auth = undefined;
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
 * The token is read from the `tokenHeader` response header, sent in that header on every request,
 * and kept only for this instance, which the framework creates per execution. A 401 on a later
 * request, for example because another sign-in of the same user ended the session, signs in once
 * more (one login for all requests rejected with the same token) and repeats that request once.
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

    // The current token, or the login in flight that replaces it.
    let token: Promise<string> | undefined;
    // The value of `token` once its login succeeded; undefined while a login is in flight.
    let signedIn: string | undefined;
    const signIn = (requestUrl: string): Promise<string> => {
      const pending = login(axiosInstance, secret, requestUrl);
      token = pending;
      signedIn = undefined;
      pending.then(
        (value) => {
          if (token === pending) signedIn = value;
        },
        () => {
          // A failed login is not reused by the next request.
          if (token === pending) token = undefined;
        }
      );
      return pending;
    };

    axiosInstance.interceptors.request.use(async (config: HeaderTokenRequestConfig) => {
      if (config.basicLoginHeaderToken !== 'login' && config.url) {
        config.headers.set(secret.tokenHeader, await (token ?? signIn(config.url)));
      }
      return config;
    });

    axiosInstance.interceptors.response.use(undefined, async (error: AxiosError) => {
      const config = error.config as HeaderTokenRequestConfig | undefined;
      if (error.response?.status !== 401 || !config?.url || config.basicLoginHeaderToken) {
        throw error;
      }
      // Parallel requests rejected with the same token share one new login; a request whose
      // token was already replaced, or is being replaced, repeats with the newer one.
      const rejected = config.headers.get(secret.tokenHeader);
      const fresh = await (token && signedIn !== rejected ? token : signIn(config.url));
      return axiosInstance.request({
        ...config,
        headers: config.headers.set(secret.tokenHeader, fresh),
        basicLoginHeaderToken: 'repeat',
      } as HeaderTokenRequestConfig);
    });

    return axiosInstance;
  },
};
