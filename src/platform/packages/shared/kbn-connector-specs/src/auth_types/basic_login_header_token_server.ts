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
 * and kept only for this instance, which the framework creates per execution, so a 401 on a
 * request is thrown as it is.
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

    // The login of this execution, shared by parallel requests.
    let token: Promise<string> | undefined;

    axiosInstance.interceptors.request.use(async (config: HeaderTokenRequestConfig) => {
      if (config.basicLoginHeaderToken !== 'login' && config.url) {
        token ??= login(axiosInstance, secret, config.url);
        config.headers.set(secret.tokenHeader, await token);
      }
      return config;
    });

    return axiosInstance;
  },
};
