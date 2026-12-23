/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AxiosInstance } from 'axios';
import type { GetTokenOpts } from '@kbn/connector-specs';
import { getOAuthJwtAccessToken } from '../get_oauth_jwt_access_token';
import { getDeleteTokenAxiosInterceptor } from '../delete_token_axios_interceptor';
import type { AxiosAuthStrategy, AuthStrategyDeps } from './types';

export class OAuthJwtBearerStrategy implements AxiosAuthStrategy {
  installResponseInterceptor(client: AxiosInstance, deps: AuthStrategyDeps): void {
    const { connectorId, connectorTokenClient } = deps;
    if (!connectorTokenClient) {
      throw new Error('Failed to delete invalid tokens: missing required ConnectorTokenClient.');
    }
    const { onFulfilled, onRejected } = getDeleteTokenAxiosInterceptor({
      connectorId,
      connectorTokenClient,
    });
    client.interceptors.response.use(onFulfilled, onRejected);
  }

  async getToken(opts: GetTokenOpts, deps: AuthStrategyDeps): Promise<string | null> {
    if (opts.authType !== 'oauth_jwt_bearer') {
      throw new Error('OAuthJwtBearerStrategy received non-oauth_jwt_bearer token opts');
    }
    const { connectorId, connectorTokenClient, logger, configurationUtilities } = deps;
    return getOAuthJwtAccessToken({
      connectorId,
      connectorTokenClient,
      logger,
      configurationUtilities,
      tokenUrl: opts.tokenUrl,
      credentials: {
        config: {
          clientId: opts.clientId,
          jwtKeyId: opts.keyId,
          userIdentifierValue: opts.subject,
        },
        secrets: {
          clientSecret: opts.clientSecret,
          privateKey: opts.privateKey,
          privateKeyPassword: opts.passphrase || null,
        },
      },
    });
  }
}
