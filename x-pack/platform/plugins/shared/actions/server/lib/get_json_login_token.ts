/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import axios from 'axios';
import type { AxiosError } from 'axios';
import type { Logger } from '@kbn/core/server';
import type { JsonLoginTokenGetTokenOpts } from '@kbn/connector-specs';
import type { ActionsConfigurationUtilities } from '../actions_config';
import type { ConnectorTokenClientContract } from '../types';
import { request } from './axios_utils';
import { getStoredLoginToken } from './get_stored_login_token';

/** Visible ASCII without spaces: an empty or multi-line value is not a token. */
const TOKEN_PATTERN = /^[\x21-\x7e]+$/;
const MAX_TOKEN_LENGTH = 4096;

/**
 * How long a stored token is reused. F5 BIG-IP tokens expire 1200 seconds (20 minutes) after the
 * sign-in by default, so the token is kept for a little less; a token the server ends earlier is
 * dropped on its first 401.
 */
export const JSON_LOGIN_TOKEN_LIFETIME_SEC = 15 * 60;

interface GetJsonLoginTokenOpts {
  opts: JsonLoginTokenGetTokenOpts;
  connectorId?: string;
  connectorTokenClient?: ConnectorTokenClientContract;
  logger: Logger;
  configurationUtilities: ActionsConfigurationUtilities;
}

/** The token of the login answer: `{ token: { token: '...' } }`. */
const tokenOf = (data: unknown): unknown =>
  (data as { token?: { token?: unknown } } | undefined)?.token?.token;

const requestJsonLoginToken = async (
  { loginUrl, username, password, loginProviderName, sslOverrides }: JsonLoginTokenGetTokenOpts,
  logger: Logger,
  configurationUtilities: ActionsConfigurationUtilities
): Promise<string> => {
  try {
    const { data } = await request({
      axios: axios.create(),
      url: loginUrl,
      method: 'post',
      logger,
      configurationUtilities,
      data: { username, password, ...(loginProviderName ? { loginProviderName } : {}) },
      headers: { 'Content-Type': 'application/json' },
      sslOverrides,
      // A redirect would carry the username and password to wherever it points.
      maxRedirects: 0,
    });
    const token = tokenOf(data);
    if (
      typeof token !== 'string' ||
      token.length > MAX_TOKEN_LENGTH ||
      !TOKEN_PATTERN.test(token)
    ) {
      throw new Error(`The login at ${loginUrl} returned no token.`);
    }
    return token;
  } catch (error) {
    const { config, response } = error as AxiosError;
    // The request body holds the username and password: keep it out of anything that logs the error.
    if (config) config.data = undefined;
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
 * The token for a `json_login_token` connector: the stored one while it is valid, otherwise a new
 * sign-in, which is stored for the next executions of the connector.
 */
export const getJsonLoginToken = async ({
  opts,
  connectorId,
  connectorTokenClient,
  logger,
  configurationUtilities,
}: GetJsonLoginTokenOpts): Promise<string> =>
  getStoredLoginToken({
    connectorId,
    connectorTokenClient,
    logger,
    lifetimeSec: JSON_LOGIN_TOKEN_LIFETIME_SEC,
    signIn: () => requestJsonLoginToken(opts, logger, configurationUtilities),
  });
