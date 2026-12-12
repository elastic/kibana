/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import type { ApiClientFixture, EsClient } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';

/**
 * Scout restricts internal APIs. Unlike `INTERNAL_API_HEADERS`, this does not send `kbn-xsrf`,
 * which also marks a request as AJAX.
 */
export const INTERNAL_ORIGIN_HEADER = { 'x-elastic-internal-origin': 'kibana' } as const;

/** Headers for `internal/*` routes. The XSRF header also marks a request as AJAX. */
export const INTERNAL_API_HEADERS = { 'kbn-xsrf': 'scout', ...INTERNAL_ORIGIN_HEADER } as const;

export const ANONYMOUS_USERNAME = 'anonymous_user';
// The password the `anonymous_credentials` server config set gives the anonymous provider.
const ANONYMOUS_PASSWORD = 'changeme';

/** Creates the native user that the anonymous provider signs in as. */
export async function createAnonymousUser(esClient: EsClient, roles: string[] = []) {
  await esClient.security.putUser({
    username: ANONYMOUS_USERNAME,
    password: ANONYMOUS_PASSWORD,
    roles,
    full_name: 'Guest',
  });
}

export async function deleteAnonymousUser(esClient: EsClient) {
  await esClient.security.deleteUser({ username: ANONYMOUS_USERNAME }, { ignore: [404] });
}

export function assertCookieIsSet(cookie: Cookie) {
  expect(cookie.value).not.toBe('');
  expect(cookie.key).toBe('sid');
  expect(cookie.path).toBe('/');
  expect(cookie.httpOnly).toBe(true);
  expect(cookie.maxAge).toBeNull();
}

export function assertCookieIsCleared(cookie: Cookie) {
  expect(cookie.value).toBe('');
  expect(cookie.key).toBe('sid');
  expect(cookie.path).toBe('/');
  expect(cookie.httpOnly).toBe(true);
  expect(cookie.maxAge).toBe(0);
}

/** Opens a page without credentials, which signs in anonymously, and returns the session cookie. */
export async function startAnonymousSession(apiClient: ApiClientFixture) {
  const response = await apiClient.get('/security/account');
  expect(response).toHaveStatusCode(200);

  const cookie = findSessionCookie(response.headers['set-cookie']);
  assertCookieIsSet(cookie);
  return cookie;
}

export function getCurrentUser(apiClient: ApiClientFixture, cookie: Cookie) {
  return apiClient.get('/internal/security/me', {
    headers: { ...INTERNAL_API_HEADERS, Cookie: cookie.cookieString() },
    responseType: 'json',
  });
}
