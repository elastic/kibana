/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import type { ApiClientFixture } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';
import { getStateAndNonce } from '@kbn/security-api-integration-helpers/oidc/oidc_tools';

/**
 * Scout restricts internal APIs. Unlike `INTERNAL_API_HEADERS`, this does not send `kbn-xsrf`,
 * which also marks a request as AJAX.
 */
export const INTERNAL_ORIGIN_HEADER = { 'x-elastic-internal-origin': 'kibana' } as const;

/** Headers for `internal/*` routes. The XSRF header also marks a request as AJAX. */
export const INTERNAL_API_HEADERS = { 'kbn-xsrf': 'scout', ...INTERNAL_ORIGIN_HEADER } as const;

export const HANDSHAKE_URL = '/abc/xyz/handshake?one=two three';
// The hint names no provider (SAML is called `cloud-saml-kibana`), so the handshake picks the first OIDC provider.
export const HANDSHAKE_URL_WITH_HINT = `${HANDSHAKE_URL}&auth_provider_hint=saml&auth_url_hash=%23%2Fworkpad`;

export const OP_ISSUER = 'https://test-op.elastic.co';
export const OP_2_ISSUER = 'https://test-op-2.elastic.co';

/** Starts a handshake and returns its cookie plus the `state` and `nonce` of the authorize redirect. */
export async function startHandshake(
  apiClient: ApiClientFixture,
  url: string = HANDSHAKE_URL_WITH_HINT
) {
  const response = await apiClient.get(url);
  expect(response).toHaveStatusCode(302);

  return {
    response,
    cookie: findSessionCookie(response.headers['set-cookie']),
    ...getStateAndNonce(response.headers.location as string),
  };
}

/** Sets the nonce in the mock OpenID Connect provider so that it can generate the ID tokens. */
export async function setupMockProvider(apiClient: ApiClientFixture, nonce: string) {
  const response = await apiClient.post('/api/oidc_provider/setup', {
    headers: INTERNAL_API_HEADERS,
    body: { nonce },
  });
  expect(response).toHaveStatusCode(200);
}

export function getCallback(
  apiClient: ApiClientFixture,
  options: { code: string; state: string; cookie?: Cookie; responseType?: 'json' | 'text' }
) {
  return apiClient.get(`/api/security/oidc/callback?code=${options.code}&state=${options.state}`, {
    headers: options.cookie ? { Cookie: options.cookie.cookieString() } : {},
    responseType: options.responseType,
  });
}

/** Logs in through the authorization code flow as `user<N>` for `code<N>` and returns the session cookie. */
export async function loginWithCode(apiClient: ApiClientFixture, code = 'code1') {
  const { cookie: handshakeCookie, state, nonce } = await startHandshake(apiClient);
  await setupMockProvider(apiClient, nonce);

  const response = await getCallback(apiClient, { code, state, cookie: handshakeCookie });
  expect(response).toHaveStatusCode(302);

  return { response, cookie: findSessionCookie(response.headers['set-cookie']) };
}

/** Logs in through a handshake that carries `urlHash` and returns the URL the user is redirected to. */
export async function loginWithURLHash(apiClient: ApiClientFixture, urlHash: string) {
  const { cookie, state, nonce } = await startHandshake(
    apiClient,
    `${HANDSHAKE_URL}&auth_url_hash=${encodeURIComponent(urlHash)}`
  );
  await setupMockProvider(apiClient, nonce);

  const response = await getCallback(apiClient, { code: 'code1', state, cookie });
  expect(response).toHaveStatusCode(302);

  return response.headers.location;
}

export function getCurrentUser(apiClient: ApiClientFixture, cookie: Cookie) {
  return apiClient.get('/internal/security/me', {
    headers: { ...INTERNAL_API_HEADERS, Cookie: cookie.cookieString() },
    responseType: 'json',
  });
}

/** Asserts that `location` redirects to the authorize endpoint of `issuer` with every required parameter. */
export function assertAuthorizeRedirect(location: string | string[] | undefined, issuer: string) {
  const redirectURL = new URL(location as string);
  expect(redirectURL.href.startsWith(`${issuer}/oauth2/v1/authorize`)).toBe(true);
  for (const parameter of [
    'scope',
    'response_type',
    'client_id',
    'redirect_uri',
    'state',
    'nonce',
  ]) {
    expect(redirectURL.searchParams.get(parameter)?.length ?? 0).toBeGreaterThan(0);
  }
}

/** Asserts that `cookie` is a live `sid` cookie. */
export function assertSessionCookie(cookie: Cookie) {
  expect(cookie.key).toBe('sid');
  expect(cookie.value).not.toBe('');
  expect(cookie.path).toBe('/');
  expect(cookie.httpOnly).toBe(true);
}

const CURRENT_USER_KEYS = [
  'username',
  'full_name',
  'email',
  'roles',
  'metadata',
  'enabled',
  'authentication_realm',
  'lookup_realm',
  'authentication_provider',
  'authentication_type',
  'elastic_cloud_user',
];

/** Asserts that `cookie` authenticates `username` through `provider` and `realm`. */
export async function assertOidcSession(
  apiClient: ApiClientFixture,
  cookie: Cookie,
  expected: { username: string; realm: string; provider: string }
) {
  assertSessionCookie(cookie);

  const response = await getCurrentUser(apiClient, cookie);
  expect(response).toHaveStatusCode(200);
  expect(Object.keys(response.body)).toStrictEqual(expect.arrayContaining(CURRENT_USER_KEYS));
  expect(response.body.username).toBe(expected.username);
  expect(response.body.authentication_realm).toStrictEqual({ name: expected.realm, type: 'oidc' });
  expect(response.body.authentication_provider).toStrictEqual({
    type: 'oidc',
    name: expected.provider,
  });
  expect(response.body.authentication_type).toBe('token');
}
