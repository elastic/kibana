/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AxiosInstance } from 'axios';
import type { AuthContext, AuthTypeSpec, OAuthGetTokenOpts } from '../connector_spec';
import { OAuth as OAuthDefinition, type OAuthAuthSchema } from './oauth';

const buildGetTokenOpts = (secret: OAuthAuthSchema): OAuthGetTokenOpts => ({
  authType: 'oauth',
  tokenUrl: secret.tokenUrl,
  scope: secret.scope,
  clientId: secret.clientId,
  clientSecret: secret.clientSecret,
  tokenEndpointAuthMethod: secret.tokenEndpointAuthMethod ?? 'client_secret_post',
  tokenType: secret.tokenType,
  ...(secret.audience ? { additionalFields: { audience: secret.audience } } : {}),
});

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

    return axiosInstance;
  },
  getAuthHeaders: async (
    ctx: AuthContext,
    secret: OAuthAuthSchema
  ): Promise<Record<string, string>> => ({
    Authorization: await resolveAccessToken(ctx, secret),
  }),
};
