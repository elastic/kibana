/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { AxiosHeaders } from 'axios';
import type { AxiosError, AxiosInstance } from 'axios';
import type { GetTokenOpts } from '@kbn/connector-specs';
import { getBasicLoginHeaderToken } from '../get_basic_login_header_token';
import type { AxiosAuthStrategy, AuthStrategyDeps } from './types';

/**
 * `basic_login_header_token`: one stored token per connector, shared by all its executions, for
 * servers that end the earlier session when the same user signs in again (Cisco FMC).
 */
export class BasicLoginHeaderTokenStrategy implements AxiosAuthStrategy {
  /**
   * Only a 401 drops the stored token: other 4xx answers (a missing object, a bad request) leave
   * the session in place, since a new sign-in would end it for the executions still using it.
   * The stored token is dropped only if it is the one that was rejected, so a token another
   * execution has already replaced is kept.
   */
  installResponseInterceptor(axiosInstance: AxiosInstance, deps: AuthStrategyDeps): void {
    const { connectorId, connectorTokenClient, secrets, logger } = deps;
    if (!connectorTokenClient) {
      throw new Error('Failed to delete invalid tokens: missing required ConnectorTokenClient.');
    }
    const tokenHeader = typeof secrets.tokenHeader === 'string' ? secrets.tokenHeader : undefined;

    axiosInstance.interceptors.response.use(undefined, async (error: AxiosError) => {
      if (error.response?.status === 401) {
        try {
          const rejected =
            tokenHeader && error.config?.headers
              ? AxiosHeaders.from(error.config.headers).get(tokenHeader)
              : undefined;
          const { connectorToken } = await connectorTokenClient.get({ connectorId });
          if (connectorToken && (!rejected || connectorToken.token === rejected)) {
            await connectorTokenClient.deleteConnectorTokens({ connectorId });
          }
        } catch (err) {
          logger.warn(
            `Not able to delete the connector token for connectorId: ${connectorId} due to error: ${err.message}`
          );
        }
      }
      return Promise.reject(error);
    });
  }

  async getToken(opts: GetTokenOpts, deps: AuthStrategyDeps): Promise<string | null> {
    if (opts.authType !== 'basic_login_header_token') {
      throw new Error('BasicLoginHeaderTokenStrategy received non-basic_login_header_token opts');
    }
    const { connectorId, connectorTokenClient, logger, configurationUtilities } = deps;
    return getBasicLoginHeaderToken({
      opts,
      connectorId,
      connectorTokenClient,
      logger,
      configurationUtilities,
    });
  }
}
