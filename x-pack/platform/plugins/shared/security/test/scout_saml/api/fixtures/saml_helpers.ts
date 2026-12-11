/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import type { ApiClientFixture, ScoutTestConfig } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';
import {
  getLogoutRequest,
  getSAMLRequestId,
  getSAMLResponse,
} from '@kbn/security-api-integration-helpers/saml/saml_tools';

/**
 * Scout restricts internal APIs, which includes the routes the `test_endpoints` plugin registers.
 * Unlike `INTERNAL_API_HEADERS`, it does not mark the request as AJAX.
 */
export const INTERNAL_ORIGIN_HEADER = { 'x-elastic-internal-origin': 'kibana' } as const;

/** Headers for `internal/*` routes. The XSRF header also marks a request as AJAX. */
export const INTERNAL_API_HEADERS = {
  'kbn-xsrf': 'scout',
  ...INTERNAL_ORIGIN_HEADER,
} as const;

/** The principal that `getSAMLResponse` asserts by default. */
export const SAML_USERNAME = 'a@b.c';

export const HANDSHAKE_URL = '/abc/xyz/handshake?one=two three';
export const HANDSHAKE_URL_WITH_HINT = `${HANDSHAKE_URL}&auth_provider_hint=saml&auth_url_hash=%23%2Fworkpad`;

type SAMLResponseOptions = NonNullable<Parameters<typeof getSAMLResponse>[0]>;

export function createSAMLResponse(config: ScoutTestConfig, options: SAMLResponseOptions = {}) {
  return getSAMLResponse({
    destination: new URL('/api/security/saml/callback', config.hosts.kibana).href,
    sessionIndex: String(Math.floor(Math.random() * 1000000)),
    ...options,
  });
}

export function createLogoutRequest(config: ScoutTestConfig, options: { sessionIndex: string }) {
  return getLogoutRequest({
    destination: new URL('/logout', config.hosts.kibana).href,
    ...options,
  });
}

/** Starts a SAML handshake with the `saml` provider and returns its cookie and SAML request id. */
export async function startHandshake(
  apiClient: ApiClientFixture,
  url: string = HANDSHAKE_URL_WITH_HINT
) {
  const response = await apiClient.get(url);
  expect(response).toHaveStatusCode(302);

  return {
    response,
    cookie: findSessionCookie(response.headers['set-cookie']),
    samlRequestId: await getSAMLRequestId(response.headers.location as string),
  };
}

/** Posts a signed SAML response to the callback. Omit `cookie` and `inResponseTo` to imitate IdP initiated login. */
export async function postSAMLCallback(
  apiClient: ApiClientFixture,
  config: ScoutTestConfig,
  {
    cookie,
    responseType,
    ...samlResponseOptions
  }: SAMLResponseOptions & { cookie?: Cookie; responseType?: 'json' | 'text' } = {}
) {
  return apiClient.post('/api/security/saml/callback', {
    headers: cookie ? { Cookie: cookie.cookieString() } : {},
    body: { SAMLResponse: await createSAMLResponse(config, samlResponseOptions) },
    responseType,
  });
}

/** Imitates IdP initiated login and returns the new session cookie. */
export async function loginIdPInitiated(
  apiClient: ApiClientFixture,
  config: ScoutTestConfig,
  options: SAMLResponseOptions = {}
) {
  const response = await postSAMLCallback(apiClient, config, options);
  expect(response).toHaveStatusCode(302);

  return { response, cookie: findSessionCookie(response.headers['set-cookie']) };
}

/** Completes a handshake started with `startHandshake`, so the session is SP initiated. */
export async function loginSPInitiated(
  apiClient: ApiClientFixture,
  config: ScoutTestConfig,
  options: Pick<SAMLResponseOptions, 'sessionIndex' | 'username'> = {}
) {
  const { cookie: handshakeCookie, samlRequestId } = await startHandshake(apiClient);
  const response = await postSAMLCallback(apiClient, config, {
    cookie: handshakeCookie,
    inResponseTo: samlRequestId,
    ...options,
  });
  expect(response).toHaveStatusCode(302);

  return { response, cookie: findSessionCookie(response.headers['set-cookie']) };
}

/** Logs in through a handshake that carries `urlHash`, and returns the URL the user is redirected to. */
export async function loginWithURLHash(
  apiClient: ApiClientFixture,
  config: ScoutTestConfig,
  urlHash: string
) {
  const { cookie, samlRequestId } = await startHandshake(
    apiClient,
    `${HANDSHAKE_URL}&auth_url_hash=${encodeURIComponent(urlHash)}`
  );
  const response = await postSAMLCallback(apiClient, config, {
    cookie,
    inResponseTo: samlRequestId,
  });
  expect(response).toHaveStatusCode(302);

  return response.headers.location;
}

export function getCurrentUser(apiClient: ApiClientFixture, cookie: Cookie) {
  return apiClient.get('/internal/security/me', {
    headers: { ...INTERNAL_API_HEADERS, Cookie: cookie.cookieString() },
    responseType: 'json',
  });
}

/**
 * The protocol that the spec titles name. `scout_saml` runs the specs over TLS with HTTP/2. `scout_saml_http`
 * runs the same files over plain HTTP and sets `SCOUT_SAML_PROTOCOL` in its configs before the specs load.
 * Scout builds a test ID from the file path and the title, so the label keeps the two runs apart.
 */
export const SAML_PROTOCOL = process.env.SCOUT_SAML_PROTOCOL === 'http' ? 'HTTP' : 'HTTP/2';

/**
 * The specs run over TLS with HTTP/2 (`scout_saml`) and over plain HTTP (`scout_saml_http`). The cookie
 * attributes follow the protocol, so the assertions below read it from the Kibana URL the tests call.
 */
function isHttps({ hosts }: ScoutTestConfig) {
  return new URL(hosts.kibana).protocol === 'https:';
}

/** Asserts that Kibana runs over the protocol that the spec titles name, so the label cannot drift. */
export function assertRunsOverTitledProtocol(config: ScoutTestConfig) {
  expect(isHttps(config)).toBe(SAML_PROTOCOL === 'HTTP/2');
}

/** A session cookie is `Secure` over HTTPS only, and it never sets `SameSite`. */
export function assertStandardSessionCookieProps(cookie: Cookie, config: ScoutTestConfig) {
  expect(cookie.sameSite).toBeUndefined();
  expect(cookie.secure).toBe(isHttps(config));
}

/**
 * Over HTTPS the SAML provider overrides the cookie attributes of the handshake cookie so the IdP
 * redirect can set it cross-site (`SameSite=None; Secure`). Over plain HTTP it keeps the defaults,
 * because browsers drop a `Secure` cookie there.
 */
export function assertIntermediateSessionCookieProps(cookie: Cookie, config: ScoutTestConfig) {
  if (isHttps(config)) {
    expect(cookie.sameSite).toBe('none');
  } else {
    expect(cookie.sameSite).toBeUndefined();
  }
  expect(cookie.secure).toBe(isHttps(config));
}

/** Asserts that `cookie` is a new, live `sid` cookie that differs from `originalCookie`. */
export function assertNewSessionCookie(cookie: Cookie, originalCookie: Cookie) {
  expect(cookie.key).toBe('sid');
  expect(cookie.value).not.toBe('');
  expect(cookie.path).toBe('/');
  expect(cookie.httpOnly).toBe(true);
  expect(cookie.value).not.toBe(originalCookie.value);
}

/** Asserts that `cookie` is a removal cookie (the response to a logout). */
export function assertSessionCookieRemoved(cookie: Cookie, config: ScoutTestConfig) {
  expect(cookie.key).toBe('sid');
  expect(cookie.value).toBe('');
  expect(cookie.path).toBe('/');
  expect(cookie.httpOnly).toBe(true);
  expect(cookie.maxAge).toBe(0);
  assertStandardSessionCookieProps(cookie, config);
}

/** Asserts that `cookie` is a live session cookie and that it authenticates `username` through `saml`. */
export async function assertSAMLSession(
  apiClient: ApiClientFixture,
  cookie: Cookie,
  username: string = SAML_USERNAME
) {
  expect(cookie.key).toBe('sid');
  expect(cookie.value).not.toBe('');
  expect(cookie.path).toBe('/');
  expect(cookie.httpOnly).toBe(true);

  const response = await getCurrentUser(apiClient, cookie);
  expect(response).toHaveStatusCode(200);
  expect(Object.keys(response.body)).toStrictEqual(
    expect.arrayContaining([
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
    ])
  );
  expect(response.body.username).toBe(username);
  expect(response.body.authentication_realm).toStrictEqual({ name: 'saml1', type: 'saml' });
  expect(response.body.authentication_provider).toStrictEqual({ type: 'saml', name: 'saml' });
  expect(response.body.authentication_type).toBe('token');
}

/**
 * Asserts that an IdP initiated login for the user of `existingSessionCookie` renews the session: it
 * redirects home and returns a new live cookie, and the existing cookie stays valid.
 */
export async function assertIdPInitiatedLoginRenewsSession(
  apiClient: ApiClientFixture,
  config: ScoutTestConfig,
  existingSessionCookie: Cookie
) {
  const response = await postSAMLCallback(apiClient, config, {
    cookie: existingSessionCookie,
    username: SAML_USERNAME,
  });

  expect(response).toHaveStatusCode(302);
  expect(response.headers.location).toBe('/');

  const newSessionCookie = findSessionCookie(response.headers['set-cookie']);
  expect(newSessionCookie.value).not.toBe('');
  expect(newSessionCookie.value).not.toBe(existingSessionCookie.value);

  // Same user, same provider - session ID hasn't changed and cookie should still be valid.
  expect(await getCurrentUser(apiClient, existingSessionCookie)).toHaveStatusCode(200);

  // New session cookie is also valid.
  await assertSAMLSession(apiClient, newSessionCookie);
}

/**
 * Asserts that an IdP initiated login for another user than the one of `existingSessionCookie` replaces
 * the session: it redirects to the `overwritten_session` page, and only the new cookie stays valid.
 */
export async function assertIdPInitiatedLoginOverwritesSession(
  apiClient: ApiClientFixture,
  config: ScoutTestConfig,
  existingSessionCookie: Cookie
) {
  const newUsername = 'c@d.e';
  const response = await postSAMLCallback(apiClient, config, {
    cookie: existingSessionCookie,
    username: newUsername,
  });

  expect(response).toHaveStatusCode(302);
  expect(response.headers.location).toBe('/security/overwritten_session?next=%2F');

  const newSessionCookie = findSessionCookie(response.headers['set-cookie']);
  expect(newSessionCookie.value).not.toBe('');
  expect(newSessionCookie.value).not.toBe(existingSessionCookie.value);

  // New username - old session is invalidated and session ID in the cookie no longer valid.
  expect(await getCurrentUser(apiClient, existingSessionCookie)).toHaveStatusCode(401);

  // Only tokens from new session are valid.
  await assertSAMLSession(apiClient, newSessionCookie, newUsername);
}

/** Parses an IdP redirect and asserts that it targets `idpUrl` and carries `parameter`. */
export function assertIdPRedirect(
  location: string | string[] | undefined,
  idpUrl: string,
  parameter: 'SAMLRequest' | 'SAMLResponse'
) {
  const redirectURL = new URL(location as string);
  expect(redirectURL.href.startsWith(idpUrl)).toBe(true);
  expect(redirectURL.searchParams.get(parameter)?.length ?? 0).toBeGreaterThan(0);
}
