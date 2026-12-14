/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import axios, { AxiosHeaders } from 'axios';
import type { AxiosError } from 'axios';
import type { Logger } from '@kbn/core/server';
import type { BasicLoginHeaderTokenGetTokenOpts } from '@kbn/connector-specs';
import type { ActionsConfigurationUtilities } from '../actions_config';
import type { ConnectorToken, ConnectorTokenClientContract } from '../types';
import { request } from './axios_utils';

/** Visible ASCII without spaces: an empty or multi-line header value is not a token. */
const TOKEN_PATTERN = /^[\x21-\x7e]+$/;
const MAX_TOKEN_LENGTH = 4096;

/**
 * How long a stored token is reused. The servers this auth type is for issue no expiry with the
 * token (Cisco FMC tokens last 30 minutes), so it is kept for a little less; a token the server
 * ends earlier is dropped on its first 401.
 */
export const BASIC_LOGIN_HEADER_TOKEN_LIFETIME_SEC = 25 * 60;

interface GetBasicLoginHeaderTokenOpts {
  opts: BasicLoginHeaderTokenGetTokenOpts;
  connectorId?: string;
  connectorTokenClient?: ConnectorTokenClientContract;
  logger: Logger;
  configurationUtilities: ActionsConfigurationUtilities;
}

const requestBasicLoginHeaderToken = async (
  { loginUrl, username, password, tokenHeader, sslOverrides }: BasicLoginHeaderTokenGetTokenOpts,
  logger: Logger,
  configurationUtilities: ActionsConfigurationUtilities
): Promise<string> => {
  try {
    const { headers } = await request({
      axios: axios.create(),
      url: loginUrl,
      method: 'post',
      logger,
      configurationUtilities,
      auth: { username, password },
      sslOverrides,
      // A redirect would carry the username and password to wherever it points.
      maxRedirects: 0,
      secretHeaderNames: ['Authorization'],
    });
    const token = AxiosHeaders.from(headers as AxiosHeaders).get(tokenHeader);
    if (
      typeof token !== 'string' ||
      token.length > MAX_TOKEN_LENGTH ||
      !TOKEN_PATTERN.test(token)
    ) {
      throw new Error(`The login at ${loginUrl} returned no ${tokenHeader} header.`);
    }
    return token;
  } catch (error) {
    const { config, response } = error as AxiosError;
    // The request config holds the username and password: keep them out of anything that logs it.
    if (config) {
      config.auth = undefined;
      if (config.headers instanceof AxiosHeaders) {
        config.headers.delete('Authorization');
      } else if (config.headers) {
        delete (config.headers as Record<string, unknown>).Authorization;
      }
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
 * The token for a `basic_login_header_token` connector: the stored one while it is valid,
 * otherwise a new sign-in, which is stored for the next executions of the connector.
 */
export const getBasicLoginHeaderToken = async ({
  opts,
  connectorId,
  connectorTokenClient,
  logger,
  configurationUtilities,
}: GetBasicLoginHeaderTokenOpts): Promise<string> => {
  let connectorToken: ConnectorToken | null = null;
  let hasErrors = false;

  if (connectorId && connectorTokenClient) {
    ({ connectorToken, hasErrors } = await connectorTokenClient.get({ connectorId }));
    if (
      connectorToken &&
      (!connectorToken.expiresAt || Date.parse(connectorToken.expiresAt) > Date.now())
    ) {
      return connectorToken.token;
    }
  }

  const tokenRequestDate = Date.now();
  const token = await requestBasicLoginHeaderToken(opts, logger, configurationUtilities);

  if (connectorId && connectorTokenClient) {
    try {
      await connectorTokenClient.updateOrReplace({
        connectorId,
        token: connectorToken,
        newToken: token,
        tokenRequestDate,
        expiresInSec: BASIC_LOGIN_HEADER_TOKEN_LIFETIME_SEC,
        deleteExisting: hasErrors,
      });
    } catch (err) {
      logger.warn(
        `Not able to update connector token for connectorId: ${connectorId} due to error: ${err.message}`
      );
    }
  }
  return token;
};
