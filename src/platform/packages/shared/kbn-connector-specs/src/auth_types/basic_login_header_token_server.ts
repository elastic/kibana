/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosInstance } from 'axios';
import type { SSLSettings } from '@kbn/actions-utils';
import type { AuthContext, AuthTypeSpec } from '../connector_spec';
import {
  BasicLoginHeaderTokenAuth as BasicLoginHeaderTokenAuthDefinition,
  type BasicLoginHeaderTokenAuthSchema,
} from './basic_login_header_token';
import { configurePemCaTls } from './pem_ca_tls_helpers';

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

/**
 * Username and password exchanged for a token at `loginPath` on the origin of the first request of
 * an execution. The framework signs in (with the same proxy, TLS and allowed-host settings) and
 * keeps the token in the connector token store, so all executions of the connector share one
 * session instead of ending each other's. The token is sent in the `tokenHeader` header on every
 * request; a 401 is thrown as it is, and the framework then drops the stored token so the next
 * execution signs in again.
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

    // The same TLS settings for the framework sign-in as for the API requests.
    const sslOverrides: SSLSettings = {
      ...(secret.verificationMode ? { verificationMode: secret.verificationMode } : {}),
      ...(secret.caCert ? { ca: Buffer.from(secret.caCert, 'utf8') } : {}),
    };

    const getToken = async (requestUrl: string): Promise<string> => {
      const loginUrl = loginUrlFor(secret.loginPath, requestUrl);
      const token = await ctx.getToken({
        authType: 'basic_login_header_token',
        loginUrl,
        username: secret.username,
        password: secret.password,
        tokenHeader: secret.tokenHeader,
        ...(Object.keys(sslOverrides).length > 0 ? { sslOverrides } : {}),
      });
      if (!token) {
        throw new Error(`The login at ${loginUrl} returned no ${secret.tokenHeader} header.`);
      }
      return token;
    };

    // The token of this execution, shared by parallel requests.
    let token: Promise<string> | undefined;

    axiosInstance.interceptors.request.use(async (config) => {
      if (config.url) {
        token ??= getToken(config.url);
        config.headers.set(secret.tokenHeader, await token);
      }
      return config;
    });

    return axiosInstance;
  },
};
