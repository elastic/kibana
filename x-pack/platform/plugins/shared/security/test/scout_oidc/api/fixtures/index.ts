/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Cookie } from 'tough-cookie';

import type { ApiClientFixture, ApiClientResponse } from '@kbn/scout';
import { apiTest as baseApiTest } from '@kbn/scout';
import { expect } from '@kbn/scout/api';
import { findSessionCookie } from '@kbn/security-api-integration-helpers';
import { getStateAndNonce } from '@kbn/security-api-integration-helpers/oidc/oidc_tools';

import {
  assertRunsOverTitledProtocol,
  assertSessionCookie,
  HANDSHAKE_URL,
  HANDSHAKE_URL_WITH_HINT,
  INTERNAL_API_HEADERS,
} from './oidc_helpers';

export * from './oidc_helpers';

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

/** The OpenID Connect calls that the specs of this module share. */
export interface OidcApi {
  /** Starts a handshake and returns its cookie plus the `state` and `nonce` of the authorize redirect. */
  startHandshake(url?: string): Promise<{
    response: ApiClientResponse;
    cookie: Cookie;
    state: string;
    nonce: string;
  }>;
  /** Sets the nonce in the mock OpenID Connect provider so that it can generate the ID tokens. */
  setupMockProvider(nonce: string): Promise<void>;
  callback(options: {
    code: string;
    state: string;
    cookie?: Cookie;
    responseType?: 'json' | 'text';
  }): Promise<ApiClientResponse>;
  /** Logs in through the authorization code flow as `user<N>` for `code<N>` and returns the session cookie. */
  loginWithCode(code?: string): Promise<{ response: ApiClientResponse; cookie: Cookie }>;
  /** Logs in through a handshake that carries `urlHash` and returns the URL the user is redirected to. */
  loginWithURLHash(urlHash: string): Promise<string | string[] | undefined>;
  getCurrentUser(cookie: Cookie): Promise<ApiClientResponse>;
  /** Asserts that `cookie` authenticates `username` through `provider` and `realm`. */
  expectSession(
    cookie: Cookie,
    expected: { username: string; realm: string; provider: string }
  ): Promise<void>;
}

const createOidcApi = (apiClient: ApiClientFixture): OidcApi => {
  const startHandshake: OidcApi['startHandshake'] = async (url = HANDSHAKE_URL_WITH_HINT) => {
    const response = await apiClient.get(url);
    expect(response).toHaveStatusCode(302);

    return {
      response,
      cookie: findSessionCookie(response.headers['set-cookie']),
      ...getStateAndNonce(response.headers.location as string),
    };
  };

  const setupMockProvider: OidcApi['setupMockProvider'] = async (nonce) => {
    const response = await apiClient.post('/api/oidc_provider/setup', {
      headers: INTERNAL_API_HEADERS,
      body: { nonce },
    });
    expect(response).toHaveStatusCode(200);
  };

  const callback: OidcApi['callback'] = ({ code, state, cookie, responseType }) =>
    apiClient.get(`/api/security/oidc/callback?code=${code}&state=${state}`, {
      headers: cookie ? { Cookie: cookie.cookieString() } : {},
      responseType,
    });

  const getCurrentUser: OidcApi['getCurrentUser'] = (cookie) =>
    apiClient.get('/internal/security/me', {
      headers: { ...INTERNAL_API_HEADERS, Cookie: cookie.cookieString() },
      responseType: 'json',
    });

  return {
    startHandshake,
    setupMockProvider,
    callback,
    getCurrentUser,

    async loginWithCode(code = 'code1') {
      const { cookie: handshakeCookie, state, nonce } = await startHandshake();
      await setupMockProvider(nonce);

      const response = await callback({ code, state, cookie: handshakeCookie });
      expect(response).toHaveStatusCode(302);

      return { response, cookie: findSessionCookie(response.headers['set-cookie']) };
    },

    async loginWithURLHash(urlHash) {
      const { cookie, state, nonce } = await startHandshake(
        `${HANDSHAKE_URL}&auth_url_hash=${encodeURIComponent(urlHash)}`
      );
      await setupMockProvider(nonce);

      const response = await callback({ code: 'code1', state, cookie });
      expect(response).toHaveStatusCode(302);

      return response.headers.location;
    },

    async expectSession(cookie, expected) {
      assertSessionCookie(cookie);

      const response = await getCurrentUser(cookie);
      expect(response).toHaveStatusCode(200);
      expect(Object.keys(response.body)).toStrictEqual(expect.arrayContaining(CURRENT_USER_KEYS));
      expect(response.body.username).toBe(expected.username);
      expect(response.body.authentication_realm).toStrictEqual({
        name: expected.realm,
        type: 'oidc',
      });
      expect(response.body.authentication_provider).toStrictEqual({
        type: 'oidc',
        name: expected.provider,
      });
      expect(response.body.authentication_type).toBe('token');
    },
  };
};

/**
 * `apiTest` with the `oidc` fixture, so a spec calls `oidc.loginWithCode()` and the like without
 * passing the API client around. Every spec of this module imports it from here.
 */
export const apiTest = baseApiTest.extend<{}, { oidc: OidcApi }>({
  oidc: [
    async ({ apiClient, config, log }, use) => {
      // Once per worker, so the spec titles keep naming the protocol that the server runs.
      assertRunsOverTitledProtocol(config);
      log.serviceLoaded('oidc');
      await use(createOidcApi(apiClient));
    },
    { scope: 'worker' },
  ],
});
