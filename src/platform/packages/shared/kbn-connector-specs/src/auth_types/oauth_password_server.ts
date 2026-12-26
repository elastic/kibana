/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { AuthTypeSpec } from '../connector_spec';
import { configureAxiosInstanceWithSsl } from '../lib/configure_axios_instance_with_ssl';
import {
  OAuthPassword as OAuthPasswordDefinition,
  type OAuthPasswordAuthSchema,
} from './oauth_password';
import { pemCaTlsSslOverrides } from './pem_ca_tls_helpers';

export const OAuthPassword: AuthTypeSpec<OAuthPasswordAuthSchema> = {
  ...OAuthPasswordDefinition,
  configure: async (ctx, client, secrets) => {
    const {
      tokenUrl,
      username,
      password,
      clientId,
      clientSecret,
      scope,
      usernameField,
      requestBodyFormat,
      tokenType,
      caCert,
      verificationMode,
    } = secrets;
    const sslOverrides = pemCaTlsSslOverrides({ caCert, verificationMode });
    const hasSslOverrides = Object.keys(sslOverrides).length > 0;
    const token = await ctx.getToken({
      authType: 'oauth_password',
      tokenUrl,
      username,
      password,
      clientId,
      clientSecret,
      scope,
      usernameField,
      requestBodyFormat,
      tokenType,
      ...(hasSslOverrides ? { sslOverrides } : {}),
    });
    if (!token) {
      throw new Error('Unable to retrieve an OAuth password access token.');
    }
    const configured = hasSslOverrides
      ? configureAxiosInstanceWithSsl(ctx, client, sslOverrides)
      : client;
    configured.defaults.headers.common.Authorization = token;
    return configured;
  },
};
