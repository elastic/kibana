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
import type { AuthContext, AuthTypeSpec, OAuthGetTokenOpts } from '../connector_spec';
import { configureAxiosInstanceWithSsl } from '../lib/configure_axios_instance_with_ssl';
import { OAuth as OAuthDefinition, type OAuthAuthSchema } from './oauth';
import { pemCaTlsSslOverrides } from './pem_ca_tls_helpers';

// Undefined when neither field is set, so the requests keep the TLS settings of the actions plugin.
const getSslOverrides = (secret: OAuthAuthSchema): SSLSettings | undefined => {
  const sslOverrides = pemCaTlsSslOverrides(secret);
  return Object.keys(sslOverrides).length > 0 ? sslOverrides : undefined;
};

const buildGetTokenOpts = (secret: OAuthAuthSchema): OAuthGetTokenOpts => {
  const sslOverrides = getSslOverrides(secret);
  return {
    authType: 'oauth',
    tokenUrl: secret.tokenUrl,
    scope: secret.scope,
    clientId: secret.clientId,
    clientSecret: secret.clientSecret,
    tokenEndpointAuthMethod: secret.tokenEndpointAuthMethod ?? 'client_secret_post',
    tokenType: secret.tokenType,
    ...(secret.audience ? { additionalFields: { audience: secret.audience } } : {}),
    ...(sslOverrides ? { sslOverrides } : {}),
  };
};

const resolveAccessToken = async (ctx: AuthContext, secret: OAuthAuthSchema): Promise<string> => {
  let token;
  try {
    token = await ctx.getToken(buildGetTokenOpts(secret));
  } catch (error) {
    throw new Error(`Unable to retrieve/refresh the access token: ${error.message}`);
  }

  if (!token) {
    throw new Error(`Unable to retrieve new access token`);
  }

  return token;
};

export const OAuth: AuthTypeSpec<OAuthAuthSchema> = {
  ...OAuthDefinition,
  configure: async (
    ctx: AuthContext,
    axiosInstance: AxiosInstance,
    secret: OAuthAuthSchema
  ): Promise<AxiosInstance> => {
    // set global defaults
    axiosInstance.defaults.headers.common.Authorization = await resolveAccessToken(ctx, secret);

    const sslOverrides = getSslOverrides(secret);
    return sslOverrides
      ? configureAxiosInstanceWithSsl(ctx, axiosInstance, sslOverrides)
      : axiosInstance;
  },
  getAuthHeaders: async (
    ctx: AuthContext,
    secret: OAuthAuthSchema
  ): Promise<Record<string, string>> => ({
    Authorization: await resolveAccessToken(ctx, secret),
  }),
};
