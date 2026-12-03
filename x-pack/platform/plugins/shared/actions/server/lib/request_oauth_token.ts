/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import qs from 'query-string';
import axios from 'axios';
import stringify from 'json-stable-stringify';
import type { Logger } from '@kbn/core/server';
import { request } from './axios_utils';
import type { ActionsConfigurationUtilities } from '../actions_config';
import type { AsApiContract } from '../../common';

export interface OAuthTokenResponse {
  tokenType: string;
  accessToken: string;
  expiresIn: number;
}

// Token URLs can carry credentials in the userinfo or query string; keep only the origin and path.
const getUrlWithoutCredentials = (url: string): string => {
  try {
    const { origin, pathname } = new URL(url);
    return `${origin}${pathname}`;
  } catch {
    return '[unparsable URL]';
  }
};

export async function requestOAuthToken<T>(
  tokenUrl: string,
  grantType: string,
  configurationUtilities: ActionsConfigurationUtilities,
  logger: Logger,
  bodyRequest: AsApiContract<T>
): Promise<OAuthTokenResponse> {
  const axiosInstance = axios.create();

  const res = await request({
    axios: axiosInstance,
    url: tokenUrl,
    method: 'post',
    logger,
    data: qs.stringify({
      ...bodyRequest,
      grant_type: grantType,
    }),
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    },
    configurationUtilities,
    // Token requests carry client secrets, codes or refresh tokens in the body, which a 307/308
    // redirect would resend to the new host, so token endpoints are never followed.
    maxRedirects: 0,
    validateStatus: () => true,
  });

  if (res.status >= 300 && res.status < 400) {
    const message = `OAuth token endpoint returned a redirect (HTTP ${res.status}). Token requests do not follow redirects, so the configured URL must reach the token endpoint without one.`;
    logger.warn(`${message} Token URL: ${getUrlWithoutCredentials(tokenUrl)}`);
    throw new Error(message);
  }

  if (res.status === 200) {
    return {
      tokenType: res.data.token_type,
      accessToken: res.data.access_token,
      expiresIn: res.data.expires_in,
    };
  } else {
    const errString = stringify(res.data);
    logger.warn(`error thrown getting the access token from ${tokenUrl}: ${errString}`);
    throw new Error(errString);
  }
}
