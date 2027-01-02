/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type { Logger } from '@kbn/core/server';
import type { SSLSettings } from '@kbn/actions-utils';
import type { ActionsConfigurationUtilities } from '../actions_config';
import type { OAuthTokenResponse } from './request_oauth_token';
import { requestOAuthToken } from './request_oauth_token';
import type { RewriteResponseCase } from '../../common';

export const OAUTH_CLIENT_CREDENTIALS_GRANT_TYPE = 'client_credentials';

export interface ClientCredentialsOAuthRequestParams {
  scope?: string;
  clientId?: string;
  clientSecret?: string;
  // Additional fields
  [key: string]: unknown;
}

const rewriteBodyRequest: RewriteResponseCase<ClientCredentialsOAuthRequestParams> = ({
  clientId,
  clientSecret,
  ...res
}) => ({
  ...res,
  client_id: clientId,
  ...(clientSecret ? { client_secret: clientSecret } : {}),
});

export async function requestOAuthClientCredentialsToken(
  tokenUrl: string,
  logger: Logger,
  params: ClientCredentialsOAuthRequestParams,
  configurationUtilities: ActionsConfigurationUtilities,
  tokenEndpointAuthMethod?: 'client_secret_post' | 'client_secret_basic',
  tokenType?: string,
  sslOverrides?: SSLSettings
): Promise<OAuthTokenResponse> {
  if (tokenEndpointAuthMethod === 'client_secret_basic') {
    return await requestOAuthToken<
      Omit<ClientCredentialsOAuthRequestParams, 'clientId' | 'clientSecret'>
    >(
      tokenUrl,
      OAUTH_CLIENT_CREDENTIALS_GRANT_TYPE,
      configurationUtilities,
      logger,
      rewriteBodyRequest(params),
      true,
      { tokenType, sslOverrides }
    );
  }

  return await requestOAuthToken<ClientCredentialsOAuthRequestParams>(
    tokenUrl,
    OAUTH_CLIENT_CREDENTIALS_GRANT_TYPE,
    configurationUtilities,
    logger,
    rewriteBodyRequest(params),
    false,
    { tokenType, sslOverrides }
  );
}
