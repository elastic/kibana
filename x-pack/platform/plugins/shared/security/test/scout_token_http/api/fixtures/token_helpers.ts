/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { errors } from '@elastic/elasticsearch';
import type { Cookie } from 'tough-cookie';
import { parse as parseCookie } from 'tough-cookie';

import type { ApiClientFixture, EsClient, ScoutTestConfig } from '@kbn/scout';
import { expect } from '@kbn/scout/api';

import {
  INTERNAL_API_HEADERS,
  INTERNAL_ORIGIN_HEADER,
} from '../../../scout/api/fixtures/security_api_service';

export { INTERNAL_API_HEADERS, INTERNAL_ORIGIN_HEADER };

/** Returns the parsed `sid` cookie of a response, or `undefined` if the response does not set one. */
export function findSessionCookie(setCookie: string | string[] | undefined): Cookie | undefined {
  const headers = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const sid = headers.find((header) => header.startsWith('sid='));
  return sid ? parseCookie(sid) : undefined;
}

export function tokenLoginBody(username: string, password: string) {
  return {
    providerType: 'token',
    providerName: 'token',
    currentURL: '/',
    params: { username, password },
  };
}

/** Logs in with the `token` provider. Pass no `body` to send a request without credentials. */
export function postTokenLogin(
  apiClient: ApiClientFixture,
  options: { headers?: Record<string, string>; body?: object } = {}
) {
  return apiClient.post('/internal/security/login', {
    headers: options.headers ?? INTERNAL_API_HEADERS,
    body: options.body,
    responseType: 'json',
  });
}

/** Logs in as the Scout `elastic` user and returns the session cookie. */
export async function createSessionCookie(
  apiClient: ApiClientFixture,
  config: ScoutTestConfig
): Promise<Cookie> {
  const response = await postTokenLogin(apiClient, {
    body: tokenLoginBody(config.auth.username, config.auth.password),
  });
  expect(response).toHaveStatusCode(200);

  const cookie = findSessionCookie(response.headers['set-cookie']);
  if (!cookie) {
    throw new Error('No session cookie set after login');
  }
  return cookie;
}

/** Like `findSessionCookie`, but throws when the response does not set a `sid` cookie. */
export function requireSessionCookie(setCookie: string | string[] | undefined): Cookie {
  const cookie = findSessionCookie(setCookie);
  if (!cookie) {
    throw new Error('No session cookie set');
  }
  return cookie;
}

/** Calls the Elasticsearch authenticate API with a bearer token and returns the status and error body. */
export async function authenticateWithBearer(
  esClient: EsClient,
  token: string
): Promise<{ statusCode: number; body?: any }> {
  try {
    await esClient.security.authenticate(undefined, {
      headers: { authorization: `Bearer ${token}` },
    });
    return { statusCode: 200 };
  } catch (err) {
    const error = err as errors.ResponseError;
    if (error.statusCode === undefined) {
      throw err;
    }
    return { statusCode: error.statusCode, body: error.body };
  }
}
